// argv: JSON array of { name, graph } rows that both solvers should lay out alike.
import { deepStrictEqual } from 'node:assert/strict'
import type { ElkNode } from 'elkjs'

// The solver itself: the elk-instance boundary adds its cache and the layout grid.
const { elkSolver } = await import('../../../elk-solver.ts')
const elkLayoutSync = elkSolver()
const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
const { withoutGeneratedIdentity } = await import('../../../../eval/elk-layered/comparison.ts')
// Select elkjs's CJS worker path under Bun's browser-like global self.
const host = globalThis as { document?: unknown }
const document = host.document
let oracle: InstanceType<typeof ELK>
try { host.document = {}; oracle = new ELK() } finally { if (document === undefined) delete host.document; else host.document = document }
const reuse = { ranks: new Map(), slots: new Map() }
for (const row of JSON.parse(process.argv[2]!) as Array<{ name: string; graph: ElkNode }>) {
  const expected = await oracle.layout(structuredClone(row.graph))
  const actual = elkLayoutSync(structuredClone(row.graph))
  deepStrictEqual(withoutGeneratedIdentity(actual, row.graph), withoutGeneratedIdentity(expected, row.graph), row.name)
  for (let i = 0; i < 2; i++) {
    const retained = elkLayoutSync(structuredClone(row.graph), reuse)
    deepStrictEqual(withoutGeneratedIdentity(retained, row.graph), withoutGeneratedIdentity(expected, row.graph), row.name)
    if (retained.children?.length) retained.children[0]!.width = 900
    retained.edges?.reverse()
  }
}
const rejections: Array<[string, string]> = [], expectedRejections: Array<[string, string]> = []
for (const scope of ['flat', 'compound root', 'compound child']) {
  for (const algorithm of ['layered', 'org.eclipse.elk.layered', 'box', 'not-a-real-algorithm']) {
    const unsupported = algorithm !== 'layered' && algorithm !== 'org.eclipse.elk.layered'
    for (const mixedStrategy of unsupported ? [false, true] : [false]) {
      const options = { 'elk.algorithm': algorithm, ...(mixedStrategy ? { 'elk.layered.layering.strategy': 'LONGEST_PATH' } : {}) }
      const children = [{ id: 'a', width: 30, height: 20 }, { id: 'b', width: 30, height: 20 }]
      const edges = [{ id: 'ab', sources: ['a'], targets: ['b'] }]
      const graph: ElkNode = scope === 'flat'
        ? { id: 'root', layoutOptions: options, children, edges }
        : { id: 'root', layoutOptions: { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', ...(scope === 'compound root' ? options : { 'elk.algorithm': 'layered' }) }, children: [{ id: 'group', ...(scope === 'compound child' ? { layoutOptions: options } : {}), children, edges }], edges: [] }
      const name = scope + ': ' + algorithm + (mixedStrategy ? ' with unsupported layering' : '')
      if (!unsupported) {
        const expected = await oracle.layout(structuredClone(graph))
        const actual = elkLayoutSync(structuredClone(graph))
        deepStrictEqual(withoutGeneratedIdentity(actual, graph), withoutGeneratedIdentity(expected, graph), name)
        continue
      }
      let outcome = 'returned a layout'
      try { elkLayoutSync(graph) } catch (error) { outcome = (error as Error).message }
      rejections.push([name, outcome])
      expectedRejections.push([name, mixedStrategy ? 'ELK TypeScript port: layering strategy LONGEST_PATH is not implemented yet' : 'ELK TypeScript port: unsupported algorithm ' + algorithm])
    }
  }
}
// Non-Layered algorithms are outside this port, even when elkjs supports
// them. Every graph must explicitly refuse instead of approximating Layered.
deepStrictEqual(rejections, expectedRejections)
