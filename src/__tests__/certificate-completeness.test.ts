// Certificate completeness is a CONTRACT, not a habit: Basalt's route stages
// certify every edge, and any post-freeze repair that re-routes an edge must
// re-issue its certificate (recertifyReroutedEdge) — an uncertified edge is
// exactly what the certificate system exists to forbid. Issue #83: the
// shared-trunk label lane shipped `routeCertificate === undefined` on a
// duplicate-parallel-edge graph, and the only guard was a randomly-seeded
// property that fired ~1 run in 7. This gate is deterministic: the tracked
// corpus, the shrunk #83 repro (both horizontal directions), and a fixed-seed
// sweep of dense duplicate-edge graphs.
import { describe, test, expect } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import '../index.ts' // installs the built-in families and their Basalt layouts
import { trackedExamples } from '../../eval/heuristic-tracker/catalog.ts'
import { graphLayout } from './helpers/placed-routes.ts'

function uncertified(source: string): string[] {
  const graph = parseMermaid(source)
  const p = graphLayout(source).layout.positioned
  expect(p.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
  expect(p.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
  return p.edges.filter(e => e.routeCertificate === undefined).map(e => `${e.source}->${e.target}`)
}

const REPRO = [
  'N0 --> N2', 'N1 --> N0', 'N1 --> N2', 'N1 --> N0',
  'N0 --> N2', 'N2 --> N0', 'N1 --> N0', 'N2 --> N0',
].join('\n  ')

describe('certificate completeness: every edge out of the pipeline is certified', () => {
  test('issue #83 repro (LR): duplicate-parallel-edge graph', () => {
    expect(uncertified(`flowchart LR\n  ${REPRO}`)).toEqual([])
  })
  test('issue #83 repro (RL)', () => {
    expect(uncertified(`flowchart RL\n  ${REPRO}`)).toEqual([])
  })
  test('tracked corpus (76 flowchart examples)', () => {
    const bad: string[] = []
    let exercised = 0
    for (const ex of trackedExamples()) {
      // Route certificates are an ELK-routed-graph contract; family examples
      // (journey, pie, …) are scored by the family rubric instead.
      if (ex.family) continue
      exercised++
      const missing = uncertified(ex.source)
      if (missing.length) bad.push(`${ex.name}: ${missing.join(',')}`)
    }
    expect(exercised).toBeGreaterThan(0)
    expect(bad).toEqual([])
  })
  test('fixed-seed duplicate-edge sweep (the #83 input class)', () => {
    const H = (i: number) => (Math.imul(i + 1, 2654435761) >>> 0)
    const bad: string[] = []
    for (let i = 0; i < 60; i++) {
      const d = ['LR', 'RL', 'TD', 'BT'][i % 4]!
      const n = 3 + (H(i) % 3)
      const lines = [`flowchart ${d}`]
      for (let e = 0; e < 5 + (H(i >> 1) % 6); e++) {
        const s = H(i * 7 + e) % n, t = H(i * 13 + e + 1) % n
        if (s !== t) lines.push(`  N${s} --> N${t}`) // duplicates on purpose
      }
      const missing = uncertified(lines.join('\n'))
      if (missing.length) bad.push(`seed ${i}: ${missing.join(',')}`)
    }
    expect(bad).toEqual([])
  })
})
