import { describe, expect, test } from 'bun:test'
import { renderMermaidASCII, renderMermaidSVG, renderMermaidSVGWithReceipt, renderResolvedScene } from '../index.ts'
import { layoutMermaid, parseRegisteredMermaid, verifyMermaid } from '../agent/index.ts'
import { renderAndVerifyMermaid } from '../agent/verify.ts'
import { projectRenderErrorDiagnostic } from '../render-error-diagnostic.ts'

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

// The largest fan inside the Scene's 50,000 points is 57 x 57. Each surface
// draws or positions it, and each refuses the next size with the same error.
describe('every surface gives one answer at the Scene work limits', () => {
  const refusal = 'DIAGRAM_WORK_LIMIT: the drawn diagram needs more than 50000 scene points, the host limit; split the diagram or reduce its nodes and relationships'
  const parsed = (source: string) => { const result = parseRegisteredMermaid(source); if (!result.ok) throw new Error('fan did not parse'); return result.value }
  const drawn = (svg: string): string => svg.startsWith('<svg') ? 'accepted' : 'not svg'
  const SURFACES: Record<string, (source: string) => string> = {
    'default SVG': source => drawn(renderMermaidSVG(source)),
    'strict security': source => drawn(renderMermaidSVG(source, { security: 'strict' })),
    // Strict safety draws the whole fan before it declines the crowded paint.
    'strict layout safety': source => {
      try { return drawn(renderMermaidSVG(source, { layoutSafety: 'strict' })) } catch (error) {
        if ((error as { code?: string }).code === 'PAINT_LAYOUT_CERTIFICATION_FAILED') return 'accepted'
        throw error
      }
    },
    'hand-drawn': source => drawn(renderMermaidSVG(source, { style: 'hand-drawn' })),
    'layout JSON': source => layoutMermaid(parsed(source)).nodes.length > 0 ? 'accepted' : 'empty',
    'resolved Scene': source => renderResolvedScene(source) ? 'accepted' : 'empty',
    verify: source => {
      const { ok, warnings } = verifyMermaid(source), failure = warnings.find(warning => warning.code === 'RENDER_FAILED')
      return failure ? `${ok ? 'ok, yet ' : ''}${failure.reason}` : 'accepted'
    },
    'render and verify': source => drawn(renderAndVerifyMermaid(source).svg),
  }
  for (const [surface, run] of Object.entries(SURFACES)) test(surface, () => {
    const outcome = (n: number): string => { try { return run(fan(n)) } catch (error) { return (error as Error).message } }
    expect([57, 58, 60].map(outcome)).toEqual(['accepted', refusal, refusal])
  }, BOUND_MS * 4)

  // A label is written twice, as text and as data-label, so its node's group
  // passes the 5,000,000 bytes allowed one serialization before any one mark does.
  for (const [surface, run] of Object.entries(SURFACES)) test(`${surface}, on a group's composed bytes`, () => {
    const labelled = (lines: number) => `flowchart LR\nA["${Array.from({ length: lines }, () => '&'.repeat(1000)).join('<br/>')}"] --> B`
    const outcome = (lines: number): string => { try { return run(labelled(lines)) } catch (error) { return (error as Error).message } }
    expect([450, 520].map(outcome)).toEqual(['accepted', expect.stringMatching(/^Scene validation failed: scene\.\S+: has an oversized SVG serialization$/)])
  }, BOUND_MS * 4)

  // The SVG's other two aggregate limits, on both pipelines. The unit run's
  // Scene cross-checks replace the current pipeline's direct drawing, which is
  // what applies them, so a child process renders without the cross-checks.
  test.each([
    ['2000000 scene text bytes', fan(12, `|${'word '.repeat(1600)}|`).replace('TD', 'LR')],
    ['16000000 scene serialized bytes', fan(24, '', 'x'.repeat(5000))],
  ])('the default SVG refuses more than %s', (limit, source) => {
    const child = Bun.spawnSync([process.execPath, '-e', `
      const { renderMermaidSVG } = await import('./src/index.ts')
      const { selectBasaltGraphKit } = await import('./src/render-options-snapshot.ts')
      const source = await Bun.stdin.text()
      console.log(JSON.stringify(['current', 'flowchart-state'].map(selection => {
        selectBasaltGraphKit(selection)
        try { return renderMermaidSVG(source).slice(0, 4) } catch (error) { return error.message }
      })))
    `], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdin: Buffer.from(source) })
    const refused = expect.stringContaining(`DIAGRAM_WORK_LIMIT: the drawn diagram needs more than ${limit}, the host limit`)
    expect(JSON.parse(child.stdout.toString() || JSON.stringify(child.stderr.toString()))).toEqual([refused, refused])
  }, BOUND_MS * 4)
})
