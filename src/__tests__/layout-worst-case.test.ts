import { describe, expect, test } from 'bun:test'
import { renderMermaidASCII, renderMermaidSVG, renderMermaidSVGWithReceipt } from '../index.ts'
import { verifyMermaid } from '../agent/index.ts'
import { projectRenderErrorDiagnostic } from '../render-error-diagnostic.ts'
import { SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'

// Bounded cost at the render boundary: small sources that once drove ELK or
// our own all-pairs passes for 10-110 s each. Every case must render or throw
// its typed size limit within a loose wall-clock bound, never an internal
// error; measured on a 4-core development container they take 0.1-6 s. The
// bound only catches a return to superlinear work, so it is generous for CI
// shards. Terminal cases draw ASCII, whose cell routing has its own costs.
const BOUND_MS = 15_000

const names = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
const edgewise = (header: string, n: number, line: (a: string, b: string) => string): string =>
  [header, ...names('a', n).flatMap(a => names('b', n).map(b => line(a, b)))].join('\n')
/** A chain plus `n` pseudo-random long forward links (fixed LCG seed). */
function chainWithLongLinks(n: number): string {
  const lines = ['flowchart TD', ...Array.from({ length: n - 1 }, (_, i) => `n${i} --> n${i + 1}`)]
  let seed = 12345
  const next = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff)
  for (let i = 0; i < n; i++) {
    const x = next() % n, y = next() % n
    if (x !== y) lines.push(`n${Math.min(x, y)} --> n${Math.max(x, y)}`)
  }
  return lines.join('\n')
}

const c4Systems = (n: number): string => ['C4Context', ...names('s', n).map(id => `  System(${id}, "System ${id}")`),
  ...completeDag(n).split('\n').slice(1).map(line => `  Rel(${line.replace(' --> ', ', ').replaceAll('k', 's')}, "Uses")`)].join('\n')
const fan = (n: number, label = '', id = ''): string => `flowchart TD\n${names(`a${id}`, n).join(' & ')} -->${label} ${names(`b${id}`, n).join(' & ')}`
const completeDag = (n: number): string => ['flowchart TD', ...Array.from({ length: n }, (_, i) => Array.from({ length: n - 1 - i }, (_, k) => `k${i} --> k${i + k + 1}`)).flat()].join('\n')

const CASES: Array<{ name: string; source: string; limit?: string; terminal?: true }> = [
  { name: 'all-to-all fan 30 x 30 (`&` chains)', source: fan(30) },
  { name: 'complete DAG 30', source: completeDag(30) },
  { name: 'chain 150 with long links', source: chainWithLongLinks(150) },
  { name: 'state transition table 30 x 30', source: edgewise('stateDiagram-v2', 30, (a, b) => `${a} --> ${b}`) },
  // Admission pays extra to re-spell each long-decimal coordinate; on the
  // layout grid coordinates are short exact decimals, and this table fits
  // the 400000-operation ledger (it was refused at the limit before).
  { name: 'class relationships 20 x 20', source: edgewise('classDiagram', 20, (a, b) => `${a} --> ${b}`) },
  // Refused from its relationship counts before ELK spends ~15 s placing it.
  { name: 'class relationships 30 x 30', source: edgewise('classDiagram', 30, (a, b) => `${a} --> ${b}`), limit: 'CLASS_LAYOUT_WORK_LIMIT' },
  { name: 'ER relationships 20 x 20', source: edgewise('erDiagram', 20, (a, b) => `${a.toUpperCase()} ||--o{ ${b.toUpperCase()} : r`), limit: 'ER_LABEL_WORK_LIMIT' },
  // Every relationship label collides with many others; seat search once
  // re-proved fixed clearances per conflict and sweep (~40 s). C4 layout now
  // refuses more than 150 relationships before any layout work.
  { name: 'C4 relationships between all pairs of 29 systems (406)', source: c4Systems(29), limit: 'C4_ROUTE_WORK_LIMIT' },
  { name: 'edges past the host limit', source: ['flowchart TD', ...Array.from({ length: 5001 }, () => 'A --> B')].join('\n'), limit: 'DIAGRAM_WORK_LIMIT' },
  // Overlapping routes share cells, and every shared cell's owner set grows
  // with each route through it; dense fans refuse once composing them passes
  // its ceiling. The complete DAG stays below it and renders.
  { name: 'terminal: all-to-all fan 30 x 30', source: fan(30), limit: 'TERMINAL_WORK_LIMIT', terminal: true },
  { name: 'terminal: all-to-all fan 50 x 50', source: fan(50), limit: 'TERMINAL_WORK_LIMIT', terminal: true },
  { name: 'terminal: complete DAG 30', source: completeDag(30), terminal: true },
  { name: 'terminal: chain 150 with long links', source: chainWithLongLinks(150), terminal: true },
  // Routed relation by relation, this table would exhaust the search ceiling
  // below; it draws as one bus at once (see class-like-layout.ts BoxBus).
  { name: 'terminal: class relationships 20 x 20', source: edgewise('classDiagram', 20, (a, b) => `${a} --> ${b}`), terminal: true },
  // Card routing widens its corridors until every relationship routes, within
  // one shared search ceiling: an all-pairs table of 10 entities renders; a
  // one-column complete DAG of 14 requirements refuses with the typed limit
  // instead of an unroutable edge (12 has rendered since facing ports line
  // up, 14da9e4ec). The 400-relationship ER bipartite table
  // shares one label and draws as one bus.
  { name: 'terminal: ER all pairs of 10 entities', source: ['erDiagram', ...completeDag(10).split('\n').slice(1).map(line => line.replace(' --> ', ' ||--o{ ') + ' : r')].join('\n'), terminal: true },
  { name: 'terminal: ER relationships 20 x 20', source: edgewise('erDiagram', 20, (a, b) => `${a.toUpperCase()} ||--o{ ${b.toUpperCase()} : r`), terminal: true },
  { name: 'terminal: requirement complete DAG 14', source: ['requirementDiagram', ...names('r', 14).map(id => `requirement ${id} {\nid: ${id}\ntext: "${id}"\n}`), ...completeDag(14).split('\n').slice(1).map(line => line.replaceAll('k', 'r').replace(' --> ', ' - traces -> '))].join('\n'), limit: 'TERMINAL_WORK_LIMIT', terminal: true },
]

describe('worst-case layout inputs finish within a bounded time', () => {
  for (const { name, source, limit, terminal } of CASES) {
    test(name, () => {
      const started = performance.now()
      let outcome: string
      try {
        if (terminal) outcome = renderMermaidASCII(source, { useAscii: true }).includes('+') ? 'rendered' : 'no frames'
        else {
          const { svg } = renderMermaidSVGWithReceipt(source, { security: 'strict' })
          outcome = svg.startsWith('<svg') ? 'rendered' : 'not svg'
        }
      } catch (error) {
        outcome = (error as { code?: string }).code ?? String(error)
        expect(projectRenderErrorDiagnostic(error, { source }).code).not.toBe('INTERNAL_ERROR')
      }
      const elapsed = performance.now() - started
      expect({ name, outcome }).toEqual({ name, outcome: limit ?? 'rendered' })
      expect(elapsed).toBeLessThan(BOUND_MS)
    }, BOUND_MS * 2)
  }
})

// Each limit in the Scene's own table, with a source on either side of it, or
// the reason no source reaches it. Both pipelines must give one answer.
const lines = (characters: number): string => Array.from({ length: Math.ceil(characters / 1000) }, (_, line) => '&'.repeat(Math.min(1000, characters - line * 1000))).join('<br/>')
const nested = (depth: number): string => `flowchart LR\n${names('subgraph s', depth).join('\n')}\nA\n${'end\n'.repeat(depth)}`
const written = (lines: number): string => ['flowchart LR', ...names('n', 12).map(id => `${id}["${`${'界'.repeat(500)}<br/>`.repeat(lines)}"]`)].join('\n')
const AT_LIMIT: Record<keyof typeof SCENE_VALIDATION_LIMITS, { under: string; over: string } | { unreachable: string }> = {
  maxPoints: { under: fan(57), over: fan(58) },
  maxTextBytes: { under: written(105), over: written(115) },
  // A label is written twice, so its node's group passes the limit on one
  // serialization before any single mark does.
  maxSerializationBytesPerNode: { under: `flowchart LR\nA["${lines(485_000)}"] --> B`, over: `flowchart LR\nA["${lines(500_000)}"] --> B` },
  // Between these two sizes the final SVG limit refuses first.
  maxAggregateSerializationBytes: { under: fan(24, '', 'x'.repeat(2000)), over: fan(24, '', 'x'.repeat(5000)) },
  maxFinalSvgBytes: { under: `flowchart LR\nA -->|"${lines(390_000)}"| B`, over: `flowchart LR\nA -->|"${lines(400_000)}"| B` },
  maxExtent: { under: `flowchart LR\nA["${'M'.repeat(80_000)}"]`, over: `flowchart LR\nA["${'M'.repeat(90_000)}"]` },
  // Drawn groups nest as deep as the source does, whose own limit is the same.
  maxDepth: { under: nested(64), over: nested(65) },
  // The source limit counts a label's text twice, so it refuses first. Path
  // data has this limit too: basalt-writer.test.ts gives one route 19,995 points.
  maxTextLength: { under: `flowchart LR\nA["${lines(10_000)}"]`, over: `flowchart LR\nA["${lines(1_000_001)}"]` },
  maxNodes: { unreachable: 'the source limits of 5,000 nodes and 5,000 edges draw fewer marks, and a State note, which they do not count, costs more points than marks' },
}

describe('every surface answers alike on both pipelines at each Scene work limit', () => {
  test.concurrent.each(Object.keys(SCENE_VALIDATION_LIMITS) as (keyof typeof SCENE_VALIDATION_LIMITS)[])('%s', async limit => {
    const sources = AT_LIMIT[limit]
    if (!sources) throw new Error(`${limit} needs a source on either side of it, or the reason none reaches it`)
    if ('unreachable' in sources) return
    // The unit run's Scene cross-checks replace the current pipeline's direct
    // drawing, so a child process renders without them.
    const child = Bun.spawn([process.execPath, '-e', `
      const { renderMermaidSVG } = await import('./src/index.ts')
      const { layoutMermaid, parseRegisteredMermaid, renderMermaidPNG, verifyMermaid } = await import('./src/agent/index.ts')
      const { renderAndVerifyMermaid } = await import('./src/agent/verify.ts')
      const { selectBasaltGraphKit } = await import('./src/render-options-snapshot.ts')
      const surfaces = {
        svg: source => renderMermaidSVG(source),
        strict: source => renderMermaidSVG(source, { layoutSafety: 'strict' }),
        sketch: source => renderMermaidSVG(source, { style: 'hand-drawn' }),
        // The larger drawings pass the raster budget, which is checked after these limits.
        png: source => renderMermaidPNG(source),
        layout: source => { const parsed = parseRegisteredMermaid(source); if (!parsed.ok) throw new Error(parsed.error[0].message); layoutMermaid(parsed.value) },
        verify: source => { const { ok, warnings } = verifyMermaid(source), failed = warnings.find(warning => warning.code === 'RENDER_FAILED'); if (failed || !ok) throw new Error(failed?.reason ?? 'not ok') },
        both: source => renderAndVerifyMermaid(source).svg,
      }
      const answers = {}
      for (const [name, source] of Object.entries(JSON.parse(await Bun.stdin.text()))) for (const pipeline of ['current', 'flowchart-state']) {
        selectBasaltGraphKit(pipeline)
        for (const [surface, run] of Object.entries(surfaces)) {
          let answer = 'accepted'
          // The final SVG limit is an untyped error, worded by each writer.
          try { run(source) } catch (error) { answer = error instanceof RangeError && !error.code ? 'RangeError' : (error.code ?? '') + ' ' + error.message }
          ;((answers[name] ??= {})[pipeline] ??= {})[surface] = answer
        }
      }
      console.log(JSON.stringify(answers))
    `], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdin: Buffer.from(JSON.stringify(sources)), stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    if (await child.exited !== 0) throw new Error(stderr)
    const { under, over } = JSON.parse(stdout)
    expect(under['flowchart-state']).toEqual(under.current)
    expect(over['flowchart-state']).toEqual(over.current)
    expect(under.current.svg).toBe('accepted')
    expect(over.current.svg).not.toBe('accepted')
  }, BOUND_MS * 16)
})
