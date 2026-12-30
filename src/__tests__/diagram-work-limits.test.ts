import { normalizeMermaidSource } from '../mermaid-source.ts'
import { describe, expect, spyOn, test } from 'bun:test'
import type { ElkNode } from 'elkjs'
import { parseMermaid } from '../parser.ts'
import { renderMermaidSVG, renderMermaidASCII, parseSequenceDiagram as parseTypedSequenceDiagram } from '../index.ts'
import { layoutMermaidWithReceipt, verifyMermaid } from '../agent/index.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import * as elkAdapter from '../elk-instance.ts'
import * as terminalGrid from '../ascii/grid.ts'
import * as terminalConverter from '../ascii/converter.ts'
import * as preparedText from '../shared/prepared-text.ts'
import * as cellText from '../ascii/prepared-text.ts'
import { assertMermaidGraphWork, DIAGRAM_WORK_LIMITS, DiagramWorkLimitError } from '../shared/diagram-limits.ts'
import { assertLayoutGraphWork } from '../shared/family-work-limits.ts'
import { parseErDiagram } from '../er/parser.ts'
import { ClassLayoutWorkLimitError } from '../class/errors.ts'
import { layoutEr } from './helpers/er-layout.ts'
import { parseArchitectureDiagram, architectureToMermaidGraph } from '../architecture/parser.ts'
import { parseBlockDiagram, readBlockDiagram } from '../block/parser.ts'
import { layoutBlockOnBasalt } from '../basalt/families/block/positioned.ts'
import { readRequirementDiagram } from '../requirement/parser.ts'
import { layoutRequirementDiagram } from '../requirement/layout.ts'
import { parseTreemapDiagram } from '../treemap/parser.ts'
import { layoutTreemapDiagram } from '../treemap/layout.ts'
import { parseIshikawaDiagram } from '../ishikawa/parser.ts'
import { layoutIshikawaDiagram } from '../ishikawa/layout.ts'
import { withPerformanceObserver, type PerformanceWorkOwner } from '../performance-observations.ts'
import { withRenderStageObserver } from '../render-stages.ts'

function cartesian(sources: number, targets: number): string {
  const from = Array.from({ length: sources }, (_, i) => `a${i}`).join(' & ')
  const to = Array.from({ length: targets }, (_, i) => `b${i}`).join(' & ')
  return `flowchart TD\n${from} --> ${to}`
}

describe('graph work admission', () => {
  test('rejects Cartesian expansion before allocating an oversized edge set', () => {
    expect(() => { parseMermaid(cartesian(100, 100)) }).toThrow(/DIAGRAM_WORK_LIMIT.*edges/)
  })

  test('admits exactly 5000 expanded edges and counts cumulative statements', () => {
    const source = cartesian(100, 50)
    expect(parseMermaid(source).edges).toHaveLength(5000)
    expect(() => { parseMermaid(`${source}\na0 --> b0`) }).toThrow(/DIAGRAM_WORK_LIMIT.*edges/)
  })

  test('rejects excessive declarations while reading the source', () => {
    const source = `flowchart TD\n${Array.from({ length: 5001 }, (_, i) => `n${i}`).join('\n')}`
    expect(() => { parseMermaid(source) }).toThrow(/DIAGRAM_WORK_LIMIT.*nodes/)
  })

  test('rejects excessive graph nesting before recursive projection', () => {
    const source = `flowchart TD\n${Array.from({ length: 65 }, (_, i) => `subgraph g${i}`).join('\n')}\nA\n${'end\n'.repeat(65)}`
    expect(() => { parseMermaid(source) }).toThrow(/DIAGRAM_WORK_LIMIT.*nesting/)
  })

  test('bounds state transitions and generated concurrency containers', () => {
    const transitions = `stateDiagram-v2\n${'A --> B\n'.repeat(5001)}`
    expect(() => { parseMermaid(transitions) }).toThrow(/DIAGRAM_WORK_LIMIT.*edges/)
    const regions = `stateDiagram-v2\nstate C {\nA\n${'--\n'.repeat(5000)}}`
    expect(() => { parseMermaid(regions) }).toThrow(/DIAGRAM_WORK_LIMIT.*nodes/)
    // Forward references can establish deep ownership even when each block
    // is written at root level. Admit the resolved tree before projection.
    const chain = (count: number) => `stateDiagram-v2\n${Array.from({ length: count }, (_, i) => `state C${i} { C${i + 1} }`).join('\n')}`
    expect(() => parseMermaid(chain(64))).not.toThrow()
    expect(() => parseMermaid(chain(65))).toThrow(/DIAGRAM_WORK_LIMIT.*nesting 65/)
  })

  test('source configuration cannot raise the work budget for SVG or terminal output', () => {
    const source = `---\nconfig:\n  maxEdges: 20000\n---\n${cartesian(100, 100)}`
    // Keep a missing admission check from performing the oversized layout in
    // the regression probe, including when CI runs it against base production.
    const elk = spyOn(elkAdapter, 'elkLayoutSync').mockImplementation(() => { throw new Error('ELK started before work admission') })
    const grid = spyOn(terminalGrid, 'createMapping').mockImplementation(() => { throw new Error('terminal layout started before work admission') })
    try {
      for (const render of [renderMermaidSVG, renderMermaidASCII]) {
        expect(() => render(source)).toThrow(/DIAGRAM_WORK_LIMIT.*edges/)
      }
      expect(elk).not.toHaveBeenCalled()
      expect(grid).not.toHaveBeenCalled()
    } finally {
      elk.mockRestore()
      grid.mockRestore()
    }
  })

  test('a source too long for the render request receipt is a work limit, not malformed request data', () => {
    // The receipt digests the authored and the normalized source together, so
    // a long leading comment alone can exceed its budget.
    const source = `%% ${'x'.repeat(DIAGRAM_WORK_LIMITS.sourceCharacters)}\nflowchart LR\n  A --> B`
    expect(() => renderMermaidSVG(source)).toThrow(DiagramWorkLimitError)
    expect(() => renderMermaidSVG(source)).toThrow(/DIAGRAM_WORK_LIMIT: authored plus normalized source/)
    // It also digests the parsed configuration, so a source that fits the
    // character check alone can still exceed it: the same work limit.
    const configured = `---\ntitle: T\nconfig:\n  themeVariables:\n    primaryColor: "#ffffff"\n---\nflowchart LR\n  A["${'y'.repeat(998_000)}"] --> B`
    expect(configured.length + normalizeMermaidSource(configured).text.length).toBeLessThanOrEqual(DIAGRAM_WORK_LIMITS.sourceCharacters)
    expect(() => renderMermaidSVG(configured)).toThrow(DiagramWorkLimitError)
    expect(() => renderMermaidSVG(configured)).toThrow(/, with its configuration, exceeds/)
  })

  // Output options are the last field of the request receipt, so their
  // containers share its node budget with the receipt's internal fields, and
  // crossing it names the node limit, not the source.
  test.each([
    [99_925, /JSON\/config admission: \$\.outputOptions\.regions\[24\]\[3924\] exceeds the aggregate 100000-node limit/],
    [100_500, /could not be snapshotted: data exceeds the 100000-node aggregate limit at \$\.outputOptions\.regions/],
  ])('layout output options of %i empty objects cross the receipt node limit', (count, error) => {
    const regions = Array.from({ length: Math.ceil(count / 4000) }, (_, chunk) => Array.from({ length: Math.min(4000, count - chunk * 4000) }, () => ({})))
    expect(() => layoutMermaidWithReceipt('flowchart TD\nA-->B', { regions } as never)).toThrow(error)
  })

  test('metadata YAML expansion shares the source budget and retains its resource error', () => {
    const alphabet = Array.from({ length: 0x1900 }, (_, index) => String.fromCharCode(0xe000 + index)).join('')
    const value = alphabet.repeat(20) + '#x;'.repeat(40_000)
    for (const source of [`flowchart LR\n A@{ marker: "${value}" }`, `kanban\nTodo\n card[Work]@{ marker: "${value}" }`, `sequenceDiagram\n participant A@{ alias: "${value}" }`]) {
      expect(source.length + normalizeMermaidSource(source).text.length).toBeLessThan(DIAGRAM_WORK_LIMITS.sourceCharacters)
      expect(() => renderMermaidSVG(source)).toThrow(DiagramWorkLimitError)
      expect(() => renderMermaidASCII(source)).toThrow(DiagramWorkLimitError)
      if (source.startsWith('sequenceDiagram')) expect(() => parseTypedSequenceDiagram(source)).toThrow(DiagramWorkLimitError)
      const verified = verifyMermaid(source)
      expect(verified.ok).toBe(false)
      expect(verified.checks?.renderability).toBe('failed')
      expect(verified.warnings).toContainEqual({ code: 'RENDER_FAILED', origin: 'source', reason: expect.stringContaining('DIAGRAM_WORK_LIMIT') })
    }
  })

  test('counts existing containers when later source statements add nodes', () => {
    for (const [header, group] of [['flowchart TD', 'subgraph G\nend'], ['stateDiagram-v2', 'state G {\n}']]) {
      const source = `${header}\n${group}\n${Array.from({ length: 5000 }, (_, i) => `n${i}`).join('\n')}`
      expect(() => parseMermaid(source)).toThrow(/DIAGRAM_WORK_LIMIT.*nodes 5001/)
    }
  })

  test('admits exactly 5000 combined objects and replaces a referenced State with one container', () => {
    const nodes = Array.from({ length: 4999 }, (_, i) => `n${i}`).join('\n')
    const flow = parseMermaid(`flowchart TD\nsubgraph G\nend\n${nodes}`)
    expect(flow.nodes.size + flow.subgraphs.length).toBe(5000)
    const state = parseMermaid(`stateDiagram-v2\nS\n${nodes}\nstate S {\n}`)
    expect(state.nodes.size + state.subgraphs.length).toBe(5000)
    expect(state.nodes.has('S')).toBe(false)
    expect(state.subgraphs[0]?.id).toBe('S')
  })

  test('terminal conversion admits programmatic aggregate counts before allocating output', () => {
    const graph = parseMermaid('flowchart TD\nA')
    graph.subgraphs = Array.from({ length: 5000 }, (_, i) => ({ id: `g${i}`, label: `g${i}`, nodeIds: [], children: [] }))
    expect(() => terminalConverter.convertToAsciiGraph(graph, {} as never)).toThrow(/DIAGRAM_WORK_LIMIT.*nodes 5001/)
  })

  test('Class, ER and Architecture authored work is refused before measurement in public and programmatic paths', () => {
    const cases = [
      `architecture-beta\n${Array.from({ length: 5001 }, (_, i) => `service S${i}[Service]`).join('\n')}`,
      `classDiagram\n${Array.from({ length: 5001 }, (_, i) => `class C${i}`).join('\n')}`,
      `erDiagram\n${Array.from({ length: 5001 }, (_, i) => `subgraph G${i}\nend`).join('\n')}`,
      `erDiagram\n${Array.from({ length: 65 }, (_, i) => `subgraph G${i}`).join('\n')}\n${'end\n'.repeat(65)}`,
      `classDiagram\n${Array.from({ length: 65 }, (_, i) => `namespace N${i} {`).join('\n')}\nclass C\n${'}\n'.repeat(65)}`,
    ]
    const measurement = spyOn(preparedText, 'preparePixelText').mockImplementation(() => { throw new Error('measurement before admission') })
    try {
      for (const source of cases) {
        for (const render of [renderMermaidSVG, renderMermaidASCII]) expect(() => render(source)).toThrow(/DIAGRAM_WORK_LIMIT/)
      }
      const er = parseErDiagram(['erDiagram', 'A'])
      er.groups = Array.from({ length: 5000 }, (_, i) => ({ id: `G${i}`, label: `G${i}`, entityIds: [] }))
      expect(() => layoutEr(er)).toThrow(/DIAGRAM_WORK_LIMIT.*nodes/)
      const architecture = parseArchitectureDiagram(['architecture-beta', 'service S[Service]'])
      architecture.services = Array.from({ length: 5001 }, (_, i) => ({ id: `S${i}`, label: 'Service' }))
      expect(() => architectureToMermaidGraph(architecture)).toThrow(/DIAGRAM_WORK_LIMIT.*nodes/)
      expect(measurement).not.toHaveBeenCalled()
    } finally { measurement.mockRestore() }
  })

  test('a Class table too dense for final route admission is refused before ELK places it', () => {
    // ELK spent 15-80 s placing these before the admission ledger refused
    // them. Straight routes join at most 2(3V - 6) class pairs; 400 more pairs
    // must be drawn bent.
    const table = (sources: number, targets: number, header = 'classDiagram'): string =>
      [header, ...Array.from({ length: sources }, (_, a) => Array.from({ length: targets }, (_, b) => `  A${a} --> B${b}`)).flat()].join('\n')
    const complete = (size: number): string =>
      ['classDiagram', ...Array.from({ length: size }, (_, i) => Array.from({ length: size - 1 - i }, (_, k) => `  K${i} <|-- K${i + k + 1}`)).flat()].join('\n')
    // Whether ELK placed the cards, observed at the public 'elk' render stage.
    const elkStages = (run: () => unknown): { stages: number; error?: unknown } => {
      let stages = 0
      try { withRenderStageObserver(sample => { if (sample.stage === 'elk') stages++ }, run) } catch (error) { return { stages, error } }
      return { stages }
    }
    for (const [source, options] of [[table(30, 30), {}], [table(40, 40, 'classDiagram\ndirection LR'), {}], [complete(40), {}],
      [table(30, 30), { graphLayout: {} }]] as const) {
      const run = elkStages(() => renderMermaidSVG(source, options))
      expect(run.error).toBeInstanceOf(ClassLayoutWorkLimitError)
      expect(run.stages).toBe(0)
    }
    // Rounded routes skip that admission; 19 x 19 (145 bent pairs) passes it.
    for (const [source, options] of [[table(30, 30), { style: { roles: { edge: { bendRadius: 6 } } } }], [table(19, 19), {}]] as const) {
      const run = elkStages(() => renderMermaidSVG(source, options))
      expect(run.error).not.toBeInstanceOf(ClassLayoutWorkLimitError)
      expect(run.stages).toBeGreaterThan(0)
    }
  })

  test('graph and ELK admission count exactly 64 containers without counting the leaf as nesting', () => {
    const source = `flowchart TD\n${Array.from({ length: 64 }, (_, i) => `subgraph g${i}`).join('\n')}\nA\n${'end\n'.repeat(64)}`
    const graph = parseMermaid(source)
    expect(() => assertMermaidGraphWork(graph)).not.toThrow()
    const root: ElkNode = { id: 'root', children: [] }
    let parent = root
    for (let i = 0; i < 64; i++) {
      const group: ElkNode = { id: `g${i}`, children: [] }
      parent.children!.push(group)
      parent = group
    }
    parent.children!.push({ id: 'A' })
    expect(() => assertLayoutGraphWork(root)).not.toThrow()
    parent.children!.push({ id: 'too-deep', children: [] })
    expect(() => assertLayoutGraphWork(root)).toThrow(/DIAGRAM_WORK_LIMIT.*nesting 65/)
  })

  test('direct ELK adapters reject oversized input before selecting an algorithm', () => {
    const graph: ElkNode = {
      id: 'root',
      layoutOptions: { 'elk.algorithm': 'not-an-algorithm' },
      children: Array.from({ length: 5001 }, (_, i) => ({ id: `n${i}`, width: 20, height: 20 })),
    }
    expect(() => elkLayoutSync(graph)).toThrow(/DIAGRAM_WORK_LIMIT.*nodes/)
  })

  test('built-in families refuse expanded nodes, relations and nesting before SVG or terminal measurement', () => {
    const cases = [
      `packet\n${'+1: "x"\n'.repeat(5001)}`,
      `packet\ntitle Guarded before measurement\n0-160000: "spanning"`,
      `kanban\n  todo[Todo]\n${Array.from({ length: 5000 }, (_, i) => `    t${i}[Task]`).join('\n')}`,
      `requirementDiagram\n${Array.from({ length: 5001 }, (_, i) => `requirement r${i} {\n}`).join('\n')}`,
      `requirementDiagram\nrequirement A {\n}\n${'A - traces -> A\n'.repeat(5001)}`,
      'block\nspace:5001',
      `block\nA B\n${'A --> B\n'.repeat(5001)}`,
      `block\n${'block\n'.repeat(65)}A\n${'end\n'.repeat(65)}`,
      `treemap\n${'"Leaf": 1\n'.repeat(5001)}`,
      `treemap\n${Array.from({ length: 65 }, (_, i) => `${' '.repeat(i)}"Group"`).join('\n')}`,
      `ishikawa\nEffect\n${'Cause\n'.repeat(5000)}`,
      `ishikawa\nEffect\n${Array.from({ length: 65 }, (_, i) => `${' '.repeat(i)}Cause`).join('\n')}`,
    ]
    const measurement = spyOn(preparedText, 'preparePixelText').mockImplementation(() => { throw new Error('measurement before admission') })
    const terminalMeasurement = spyOn(cellText, 'prepareCellText').mockImplementation(() => { throw new Error('terminal measurement before admission') })
    try {
      for (const source of cases) for (const render of [renderMermaidSVG, renderMermaidASCII]) expect(() => render(source)).toThrow(/DIAGRAM_WORK_LIMIT/)
      expect(measurement).not.toHaveBeenCalled()
      expect(terminalMeasurement).not.toHaveBeenCalled()
    } finally { measurement.mockRestore(); terminalMeasurement.mockRestore() }
  })

  // A work limit is the host's refusal whichever call reaches it: the layout
  // call reports it as the SVG call does, never inside the family hook's
  // wrapper (review R82-2).
  const nested = (depth: number, open: (i: number) => string, leaf: string, close: string) => `${Array.from({ length: depth }, (_, i) => open(i)).join('\n')}\n${leaf}\n${`${close}\n`.repeat(depth)}`
  const indented = (depth: number, line: (i: number) => string) => Array.from({ length: depth }, (_, i) => `${' '.repeat(i)}${line(i)}`).join('\n')
  test.each([
    ['Flowchart nodes', `flowchart TD\n${Array.from({ length: 5001 }, (_, i) => `n${i}`).join('\n')}`],
    ['Flowchart nesting', `flowchart TD\n${nested(65, i => `subgraph g${i}`, 'A', 'end')}`],
    ['State edges', `stateDiagram-v2\n${'A --> B\n'.repeat(5001)}`],
    ['Kanban nodes', `kanban\n  todo[Todo]\n${Array.from({ length: 5000 }, (_, i) => `    t${i}[Task]`).join('\n')}`],
    ['Class nesting', `classDiagram\n${nested(65, i => `namespace N${i} {`, 'class C', '}')}`],
    ['ER nesting', `erDiagram\n${nested(65, i => `subgraph G${i}`, 'A', 'end')}`],
    ['Block nesting', `block\n${nested(65, () => 'block', 'A', 'end')}`],
    ['Requirement relations', `requirementDiagram\nrequirement A {\n}\n${'A - traces -> A\n'.repeat(5001)}`],
    ['Architecture nodes', `architecture-beta\n${Array.from({ length: 5001 }, (_, i) => `service S${i}[Service]`).join('\n')}`],
    ['Treemap nesting', `treemap\n${indented(65, () => '"Group"')}`],
    ['Treeview nesting', `treeView-beta\n${indented(65, i => `n${i}`)}`],
    ['Packet nodes', `packet\n${'+1: "x"\n'.repeat(5001)}`],
    ['Ishikawa nesting', `ishikawa\nEffect\n${indented(65, () => 'Cause')}`],
  ])('the layout call reports a %s limit as the SVG call does', (_name, source) => {
    const failure = (run: () => unknown) => { try { run() } catch (error) { return { name: (error as Error).name, message: (error as Error).message } } return 'drawn' }
    const svg = failure(() => renderMermaidSVG(source))
    expect(svg).toMatchObject({ name: 'DiagramWorkLimitError', message: expect.stringMatching(/^DIAGRAM_WORK_LIMIT: /) })
    expect(failure(() => layoutMermaidWithReceipt(source))).toEqual(svg)
  })

  // Verify reports the work limit with the SVG call's message, not as a
  // fault of the family's layout hook (review R84-3).
  test('verify reports an ER work limit with the SVG call\'s message', () => {
    const source = `erDiagram\n${nested(65, i => `subgraph G${i}`, 'A', 'end')}`
    let message = ''
    try { renderMermaidSVG(source) } catch (error) { message = (error as Error).message }
    expect(message).toStartWith('DIAGRAM_WORK_LIMIT: ')
    expect(verifyMermaid(source).warnings).toContainEqual(expect.objectContaining({ code: 'RENDER_FAILED', origin: 'source', reason: message }))
  })

  test('built-in programmatic bodies are admitted before preparing text and count container depth without the leaf', () => {
    const block = readBlockDiagram('block\nA'), requirement = readRequirementDiagram('requirementDiagram\nrequirement A {\n}'),
      treemap = parseTreemapDiagram('treemap\n"A": 1'), ishikawa = parseIshikawaDiagram('ishikawa\nEffect')
    block.body.root.children = Array.from({ length: 5001 }, (_, i) => ({ id: `b${i}`, type: 'square' }))
    requirement.body.relations = Array.from({ length: 5001 }, (_, i) => ({ id: `r${i}`, src: 'A', dst: 'A', type: 'traces' }))
    treemap.nodes = Array.from({ length: 5001 }, (_, i) => ({ id: `t${i}`, label: 'Leaf', value: 1 }))
    ishikawa.nodes = Array.from({ length: 5001 }, (_, i) => ({ id: `i${i}`, label: 'Cause' }))
    const measurement = spyOn(preparedText, 'preparePixelText').mockImplementation(() => { throw new Error('measurement before admission') })
    try {
      for (const layout of [() => layoutBlockOnBasalt(block), () => layoutRequirementDiagram(requirement), () => layoutTreemapDiagram(treemap), () => layoutIshikawaDiagram(ishikawa)]) expect(layout).toThrow(/DIAGRAM_WORK_LIMIT/)
      expect(measurement).not.toHaveBeenCalled()
    } finally { measurement.mockRestore() }
    const nested = `block\n${'block\n'.repeat(64)}A\n${'end\n'.repeat(64)}`
    expect(() => parseBlockDiagram(nested)).not.toThrow()
    expect(parseTreemapDiagram(`treemap\n${Array.from({ length: 64 }, (_, i) => `${' '.repeat(i)}"Group"`).join('\n')}\n${' '.repeat(64)}"Leaf": 1`).nodes).toHaveLength(65)
    expect(parseIshikawaDiagram(`ishikawa\nEffect\n${Array.from({ length: 64 }, (_, i) => `${' '.repeat(i)}Cause`).join('\n')}`).nodes).toHaveLength(65)
  })
})

// Scale probes count deterministic work units (performance-observations.ts),
// never wall-clock time. Doubling a diagram whose output grows linearly must
// not much more than double the work: a quadratic hot loop quadruples it.
describe('work grows with the diagram, not with its square', () => {
  const work = (owner: PerformanceWorkOwner, render: () => unknown): number => {
    let units = 0
    withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === owner) units += event.units }, render)
    return units
  }
  // A random recursive tree: each class inherits from an earlier one.
  const classTree = (size: number, seed = 7): string => {
    let state = seed
    const next = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648
    return `classDiagram\n${Array.from({ length: size - 1 }, (_, i) => `  C${Math.floor(next() * (i + 1))} <|-- C${i + 1}`).join('\n')}`
  }

  test('gitGraph terminal rails import each branch owner once, not once per column', () => {
    const commits = (count: number) => `gitGraph\n${'  commit\n'.repeat(count)}`
    const single = work('terminal-owner-import', () => renderMermaidASCII(commits(200))), double = work('terminal-owner-import', () => renderMermaidASCII(commits(400)))
    expect(single).toBeGreaterThan(0)
    expect(double / single).toBeLessThan(2.5)
  })

  test('flowchart terminal route search grows with the routes, not with the rectangles between their ends', () => {
    // A square grid plus corner-to-corner edges draws linearly more ink as
    // nodes double, but first-in first-out A* flooded each long edge's whole
    // bounding rectangle: about 2.9x the search work per doubling.
    const grid = (size: number): string => {
      const side = Math.round(Math.sqrt(size)), lines = ['flowchart TD']
      for (let i = 0; i < size; i++) {
        if (i % side + 1 < side && i + 1 < size) lines.push(`  g${i} --> g${i + 1}`)
        if (i + side < size) lines.push(`  g${i} --> g${i + side}`)
      }
      for (let i = 0; i < side; i++) lines.push(`  g${i} --> g${size - 1 - i}`)
      return lines.join('\n')
    }
    const single = work('terminal-route-search', () => renderMermaidASCII(grid(75))), double = work('terminal-route-search', () => renderMermaidASCII(grid(150)))
    expect(single).toBeGreaterThan(0)
    expect(double / single).toBeLessThan(2.5)
  })

  test('flowchart terminal layout keeps a layered DAG as wide as its layers, not drifting sideways per layer', () => {
    // Four nodes per layer, each wired to the layer above by the same cross
    // edges. Fan-in alignment started each layer under its rightmost parent
    // and stacked the rest after it, so every layer sat further right and
    // canvas cells grew about 4.3x per doubling.
    const parents = [[2, 3], [0, 3], [0], [0, 1]]
    const id = (index: number) => `n${String(index).padStart(3, '0')}`
    const layered = (size: number): string => ['flowchart TD', ...Array.from({ length: size - 4 }, (_, i) => i + 4)
      .flatMap(child => parents[child % 4]!.map(parent => `  ${id(child - 4 - child % 4 + parent)} --> ${id(child)}`))].join('\n')
    const runs = [38, 75, 150, 300].map(size => {
      let cells = 0
      const routeSearch = work('terminal-route-search', () => {
        const rows = renderMermaidASCII(layered(size)).split('\n')
        cells = rows.length * Math.max(...rows.map(row => row.length))
      })
      return { cells, routeSearch }
    })
    expect(runs[0]!.routeSearch).toBeGreaterThan(0)
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]!.cells / runs[i - 1]!.cells).toBeLessThan(2.5)
      expect(runs[i]!.routeSearch / runs[i - 1]!.routeSearch).toBeLessThan(2.5)
    }
  })

  test('C4 terminal styling visits the cells each card and route owns, not the whole document per item', () => {
    const systems = (count: number) => `C4Context\n${Array.from({ length: count }, (_, i) => `  System(s${i}, "System ${i}")`).join('\n')}\n${Array.from({ length: count - 1 }, (_, i) => `  Rel(s${i}, s${i + 1}, "Calls")`).join('\n')}`
    const single = work('terminal-c4-style', () => renderMermaidASCII(systems(100))), double = work('terminal-c4-style', () => renderMermaidASCII(systems(200)))
    expect(single).toBeGreaterThan(0)
    expect(double / single).toBeLessThan(2.5)
  })

  test('Class layout admission work grows linearly with an inheritance tree of hundreds of cards', () => {
    // 280 cards spent the whole budget while the final contact check charged
    // every pair of route segments.
    const single = work('class-layout-admission', () => renderMermaidSVG(classTree(140))), double = work('class-layout-admission', () => renderMermaidSVG(classTree(280)))
    expect(single).toBeGreaterThan(0)
    expect(double / single).toBeLessThan(2.5)
  })

  test('a Class tree past the admission budget reports the work limit, never an internal error', () => {
    const source = classTree(700)
    let refusal: unknown
    try { renderMermaidSVG(source) } catch (error) { refusal = error }
    expect(refusal).toMatchObject({ name: 'ClassLayoutWorkLimitError', code: 'CLASS_LAYOUT_WORK_LIMIT' })
    const verified = verifyMermaid(source)
    expect(verified.warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR'))
      .toEqual([{ code: 'RENDER_FAILED', origin: 'source', reason: expect.stringContaining('CLASS_LAYOUT_WORK_LIMIT') }])
  })
})
