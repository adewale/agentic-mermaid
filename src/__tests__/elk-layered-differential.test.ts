import { expect, test } from 'bun:test'
import { elkLayoutSync } from '../elk-instance.ts'
import { readFileSync } from 'node:fs'
import { layoutGraphSync } from '../layout-engine.ts'
import { countEdgeCrossings } from '../layout-rubric.ts'
import { parseMermaid } from '../parser.ts'

// Graphs whose free children (every incoming edge from one parent) ELK
// draws off their siblings' rank: mermaid#6138's shape, where layering
// balances two of S's children onto P's layer, and zombie-mermaid#1391's,
// where the rightward post-compaction pass slides leaf B onto E's rank; and
// frankenmermaid#14's, where high-degree treatment gives hub H's leaf L a
// layer of its own above its sibling C.
const downward = (nodes: string[], edges: string[], layoutOptions: Record<string, string>) => ({
  id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', ...layoutOptions },
  children: nodes.map(id => ({ id, width: 60, height: 30 })),
  edges: edges.map(pair => { const [source, target] = pair.split('-') as [string, string]; return { id: pair, sources: [source], targets: [target] } }),
})
const freeChildren = (layoutOptions: Record<string, string>) => downward(['S', 'G', 'G1', 'I', 'I1', 'P', 'D'], ['S-G', 'S-G1', 'S-I', 'S-I1', 'G1-P', 'I1-P', 'G-D', 'I-D', 'P-D'], layoutOptions)
const leafChain = (layoutOptions: Record<string, string>) => downward(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], ['A-B', 'A-C', 'C-D', 'D-E', 'D-F', 'F-G', 'G-H', 'G-I'],
  { 'elk.layered.compaction.postCompaction.strategy': 'LEFT_RIGHT_CONSTRAINT_LOCKING', ...layoutOptions })
const hubLeaf = (layoutOptions: Record<string, string>) => downward(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'H', 'L', 'C', 'D', 'E'], ['P1-H', 'P2-H', 'P3-H', 'P4-H', 'P5-H', 'P6-H', 'H-L', 'H-C', 'C-D', 'D-E', 'H-E'],
  { 'elk.layered.highDegreeNodes.treatment': 'true', 'elk.layered.highDegreeNodes.threshold': '8', ...layoutOptions })
// xmiksay#397's shape: C is also fed from P1, a layer before the hub, which
// does not force C below its sibling L.
const hubFed = (layoutOptions: Record<string, string>) => { const graph = hubLeaf(layoutOptions); return { ...graph, edges: [...graph.edges, { id: 'P1-C', sources: ['P1'], targets: ['C'] }] } }
// The same shape with every edge labelled: the hub's successors are label dummies.
const labelled = (shape: typeof hubLeaf) => (layoutOptions: Record<string, string>) => { const graph = shape(layoutOptions); return { ...graph, edges: graph.edges.map(edge => ({ ...edge, labels: [{ text: edge.id, width: 24, height: 12 }] })) } }

// Same rank problem with fresh authored identities, then changed gap inputs
// and traversal order. Reuse must bind only to the current solver objects.
const original = freeChildren({})
const renamed = downward(original.children.map(n => n.id + 'x'), original.edges.map(e => e.sources[0] + 'x-' + e.targets[0] + 'x'), {})
const spaced = freeChildren({ 'elk.layered.spacing.edgeEdgeBetweenLayers': '23' })
spaced.children[2]!.width += 11
const reversed = freeChildren({})
reversed.edges.reverse()

const cases = [
  {
    name: 'interleaved long edges with parallel labels and surviving nodes',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.layered.mergeEdges': 'true' },
      children: Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, width: 31.25 + i, height: 23.5 + i })),
      edges: [
        ...Array.from({ length: 6 }, (_, i) => ({ id: `chain${i}`, sources: [`n${i}`], targets: [`n${i + 1}`] })),
        { id: 'long0', sources: ['n0'], targets: ['n6'], labels: [{ text: 'middle', width: 29.5, height: 13.25 }, { text: 'tail', width: 19.5, height: 8.25, layoutOptions: { 'elk.edgeLabels.placement': 'TAIL' } }] },
        { id: 'long1', sources: ['n0'], targets: ['n6'], labels: [{ text: 'head', width: 22.25, height: 9.5, layoutOptions: { 'elk.edgeLabels.placement': 'HEAD' } }] },
        { id: 'long2', sources: ['n1'], targets: ['n5'], labels: [{ text: 'inner', width: 24.25, height: 11.5 }] },
        { id: 'long3', sources: ['n2'], targets: ['n6'] },
      ],
    },
  },
  {
    name: 'empty set options and invalid later aliases retain authored semantics',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'contentAlignment': 'H_RIGHT V_BOTTOM', 'elk.contentAlignment': 'invalid' },
      children: [
        { id: 'a', width: 12.5, height: 11.25, layoutOptions: { 'nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.constraints': 'invalid', 'elk.nodeSize.minimum': '(63.5, 47.25)' }, labels: [{ text: 'wide label', width: 88.5, height: 14.25 }] },
        { id: 'b', width: 12.5, height: 11.25, layoutOptions: { 'nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.constraints': '[]', 'elk.nodeSize.minimum': '(63.5, 47.25)' }, labels: [{ text: 'empty constraints', width: 88.5, height: 14.25 }] },
        { id: 'c', width: 12.5, height: 11.25, layoutOptions: { 'elk.nodeSize.constraints': '' }, labels: [{ text: 'explicit empty', width: 88.5, height: 14.25 }] },
        { id: 'd', width: 12.5, height: 11.25, labels: [{ text: 'default constraints', width: 88.5, height: 14.25 }] },
      ],
      edges: [{ id: 'ab', sources: ['a'], targets: ['b'] }, { id: 'bc', sources: ['b'], targets: ['c'] }, { id: 'cd', sources: ['c'], targets: ['d'] }],
    },
  },
  {
    name: 'labels and authored identity-like data',
    graph: {
      id: 'root', $H: 47, layoutOptions: { 'elk.algorithm': 'layered' },
      children: [{ id: 'α', width: 30.2, height: 20.7, labels: [{ text: 'λ' }], metadata: { $H: 0 } }, { id: 'b', width: 40.3, height: 30.1 }],
      edges: [{ id: 'ab', sources: ['α'], targets: ['b'], labels: [{ text: 'center', width: 24.3, height: 11.7 }, { text: 'head', width: 15.7, height: 7.3, layoutOptions: { 'elk.edgeLabels.placement': 'HEAD' } }, { text: 'tail', width: 12.3, height: 5.9, layoutOptions: { 'elk.edgeLabels.placement': 'TAIL' } }] }],
    },
  },
  {
    name: 'cycles',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'LEFT' },
      children: [{ id: 'a', width: 30.2, height: 20.7 }, { id: 'b', width: 40.3, height: 30.1 }, { id: 'c', width: 35.9, height: 25.4 }],
      edges: [{ id: 'ab', sources: ['a'], targets: ['b'] }, { id: 'bc', sources: ['b'], targets: ['c'] }, { id: 'ca', sources: ['c'], targets: ['a'] }],
    },
  },
  {
    name: 'shared inverted source with opposite helper ordering relations',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES' },
      children: [
        { id: 'a', width: 40, height: 30, layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE', 'elk.layered.layering.layerConstraint': 'FIRST' }, ports: [{ id: 'aw', layoutOptions: { 'elk.port.side': 'WEST' } }] },
        { id: 'b', width: 40, height: 30 },
      ],
      edges: [{ id: 'e0', sources: ['aw'], targets: ['b'] }, { id: 'e1', sources: ['aw'], targets: ['b'] }],
    },
  },
  {
    name: 'inverted and north/south ports',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered' },
      children: [
        { id: 'a', width: 40.3, height: 30.7, layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' }, ports: [{ id: 'aw', width: 2.3, height: 1.7, layoutOptions: { 'elk.port.side': 'WEST' } }, { id: 'au', layoutOptions: { 'elk.port.side': 'NORTH' } }] },
        { id: 'b', width: 50.3, height: 40.7, layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' }, ports: [{ id: 'be', width: 2.3, height: 1.7, layoutOptions: { 'elk.port.side': 'EAST' } }, { id: 'bs', layoutOptions: { 'elk.port.side': 'SOUTH' } }] },
        { id: 'c', width: 36.3, height: 25.1, layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' }, ports: [{ id: 'cn', layoutOptions: { 'elk.port.side': 'NORTH' } }, { id: 'cu', layoutOptions: { 'elk.port.side': 'WEST' } }] },
      ],
      edges: [{ id: 'ab', sources: ['aw'], targets: ['be'] }, { id: 'bc', sources: ['bs'], targets: ['cn'] }],
    },
  },
  {
    name: 'self-loops',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered' },
      children: [{ id: 'a', width: 40.3, height: 30.7 }],
      edges: [{ id: 'aa', sources: ['a'], targets: ['a'], labels: [{ text: 'loop', width: 24.6, height: 12.7 }] }],
    },
  },
  {
    name: 'activated partitions with collector edges and end labels',
    graph: {
      "id": "root",
      "layoutOptions": {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.partitioning.activate": "true",
        "elk.layered.mergeEdges": "true"
      },
      "children": [
        {
          "id": "a",
          "width": 31.2,
          "height": 23.7,
          "layoutOptions": {
            "elk.partitioning.partition": "-1"
          }
        },
        {
          "id": "b",
          "width": 42.3,
          "height": 34.8,
          "layoutOptions": {
            "elk.partitioning.partition": "0"
          }
        },
        {
          "id": "c",
          "width": 29.4,
          "height": 21.5,
          "layoutOptions": {
            "elk.partitioning.partition": "127"
          }
        },
        {
          "id": "d",
          "width": 36.7,
          "height": 26.8,
          "layoutOptions": {
            "elk.partitioning.partition": "129"
          }
        }
      ],
      "edges": [
        {
          "id": "ac",
          "sources": [
            "a"
          ],
          "targets": [
            "c"
          ]
        },
        {
          "id": "bc",
          "sources": [
            "b"
          ],
          "targets": [
            "c"
          ]
        },
        {
          "id": "cd",
          "sources": [
            "c"
          ],
          "targets": [
            "d"
          ]
        },
        {
          "id": "da",
          "sources": [
            "d"
          ],
          "targets": [
            "a"
          ]
        },
        {
          "id": "parallel",
          "sources": [
            "d"
          ],
          "targets": [
            "a"
          ],
          "layoutOptions": {
            "elk.layered.priority.direction": "2147483647"
          },
          "labels": [
            {
              "text": "head",
              "width": 12.3,
              "height": 4.7,
              "layoutOptions": {
                "elk.edgeLabels.placement": "HEAD"
              }
            },
            {
              "text": "tail",
              "width": 9.1,
              "height": 3.7,
              "layoutOptions": {
                "elk.edgeLabels.placement": "TAIL"
              }
            }
          ]
        }
      ]
    },
  },
  {
    name: 'nested groups and a cross-hierarchy label',
    graph: {
      id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.direction': 'DOWN' },
      children: [{ id: 'g', children: [{ id: 'ga', width: 32.3, height: 21.7 }, { id: 'gb', width: 43.1, height: 32.9 }], edges: [{ id: 'gab', sources: ['ga'], targets: ['gb'] }] }, { id: 'other', width: 35.6, height: 25.4 }],
      edges: [{ id: 'go', sources: ['gb'], targets: ['other'], labels: [{ text: 'cross', width: 34.6, height: 11.3 }] }],
    },
  },
  {
    name: 'ancestor endpoint with distinct parent and content padding',
    graph: {
      "id": "root",
      "layoutOptions": {
        "elk.algorithm": "layered",
        "elk.direction": "DOWN",
        "elk.spacing.nodeNode": "28",
        "elk.layered.spacing.nodeNodeBetweenLayers": "48",
        "elk.spacing.edgeEdge": "12",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
        "elk.layered.spacing.edgeNodeBetweenLayers": "12.375",
        "elk.padding": "[top=40,left=40,bottom=40,right=40]",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
        "elk.contentAlignment": "H_CENTER V_CENTER",
        "elk.layered.thoroughness": "3",
        "elk.layered.highDegreeNodes.treatment": "true",
        "elk.layered.highDegreeNodes.threshold": "8",
        "elk.layered.compaction.postCompaction.strategy": "LEFT_RIGHT_CONSTRAINT_LOCKING",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
        "elk.layered.feedbackEdges": "true",
        "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
        "elk.layered.wrapping.strategy": "OFF",
        "elk.hierarchyHandling": "INCLUDE_CHILDREN"
      },
      "children": [
        {
          "id": "G",
          "layoutOptions": {
            "elk.algorithm": "layered",
            "elk.padding": "[top=44,left=16,bottom=16,right=16]",
            "elk.edgeRouting": "ORTHOGONAL",
            "elk.contentAlignment": "H_CENTER V_CENTER",
            "elk.spacing.edgeEdge": "12",
            "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
            "elk.layered.spacing.edgeNodeBetweenLayers": "12.375",
            "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
            "elk.layered.spacing.nodeNodeBetweenLayers": "48",
            "elk.spacing.nodeNode": "28"
          },
          "labels": [
            {
              "text": "G"
            }
          ],
          "children": [
            {
              "id": "a",
              "width": 60,
              "height": 36.900000000000006,
              "labels": [
                {
                  "text": "a"
                }
              ]
            },
            {
              "id": "b",
              "width": 60,
              "height": 36.900000000000006,
              "labels": [
                {
                  "text": "b"
                }
              ]
            }
          ],
          "edges": []
        }
      ],
      "edges": [
        {
          "id": "e0",
          "sources": [
            "G"
          ],
          "targets": [
            "a"
          ]
        }
      ]
    },
  },
  {
    name: 'ancestor endpoint above nested groups',
    graph: {
      "id": "root",
      "layoutOptions": {
        "elk.algorithm": "layered",
        "elk.direction": "DOWN",
        "elk.spacing.nodeNode": "28",
        "elk.layered.spacing.nodeNodeBetweenLayers": "48",
        "elk.spacing.edgeEdge": "12",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
        "elk.layered.spacing.edgeNodeBetweenLayers": "12.375",
        "elk.padding": "[top=40,left=40,bottom=40,right=40]",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
        "elk.contentAlignment": "H_CENTER V_CENTER",
        "elk.layered.thoroughness": "3",
        "elk.layered.highDegreeNodes.treatment": "true",
        "elk.layered.highDegreeNodes.threshold": "8",
        "elk.layered.compaction.postCompaction.strategy": "LEFT_RIGHT_CONSTRAINT_LOCKING",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
        "elk.layered.feedbackEdges": "true",
        "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
        "elk.layered.wrapping.strategy": "OFF",
        "elk.hierarchyHandling": "INCLUDE_CHILDREN"
      },
      "children": [
        {
          "id": "Outer",
          "layoutOptions": {
            "elk.algorithm": "layered",
            "elk.padding": "[top=44,left=16,bottom=16,right=16]",
            "elk.edgeRouting": "ORTHOGONAL",
            "elk.contentAlignment": "H_CENTER V_CENTER",
            "elk.spacing.edgeEdge": "12",
            "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
            "elk.layered.spacing.edgeNodeBetweenLayers": "12.375",
            "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
            "elk.layered.spacing.nodeNodeBetweenLayers": "48",
            "elk.spacing.nodeNode": "28"
          },
          "labels": [
            {
              "text": "Outer"
            }
          ],
          "children": [
            {
              "id": "Inner",
              "layoutOptions": {
                "elk.algorithm": "layered",
                "elk.padding": "[top=44,left=16,bottom=16,right=16]",
                "elk.edgeRouting": "ORTHOGONAL",
                "elk.contentAlignment": "H_CENTER V_CENTER",
                "elk.spacing.edgeEdge": "12",
                "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
                "elk.layered.spacing.edgeNodeBetweenLayers": "12.375",
                "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
                "elk.layered.spacing.nodeNodeBetweenLayers": "48",
                "elk.spacing.nodeNode": "28"
              },
              "labels": [
                {
                  "text": "Inner"
                }
              ],
              "children": [
                {
                  "id": "x",
                  "width": 60,
                  "height": 36.900000000000006,
                  "labels": [
                    {
                      "text": "x"
                    }
                  ]
                }
              ],
              "edges": []
            }
          ],
          "edges": []
        }
      ],
      "edges": [
        {
          "id": "e0",
          "sources": [
            "Outer"
          ],
          "targets": [
            "Inner"
          ]
        }
      ]
    },
  },
  { name: 'free children balanced off their parent rank', graph: original },
  { name: 'same topology with different identities', graph: renamed },
  { name: 'same topology with new node sizes and edge spacing', graph: spaced },
  { name: 'same topology with a different traversal order', graph: reversed },
  { name: 'a free leaf compacted off its parent rank', graph: leafChain({}) },
]

test('elk-instance matches supported elkjs layouts exactly and refuses unsupported algorithms', () => {
  // Isolate both solver module lifetimes from the rest of the unit suite.
  const source = `
    process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
    const { deepStrictEqual } = await import('node:assert/strict')
    const { elkLayoutSync } = await import(${JSON.stringify(new URL('../elk-instance.ts', import.meta.url).href)})
    const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
    const { withoutGeneratedIdentity } = await import(${JSON.stringify(new URL('../../eval/elk-layered/comparison.ts', import.meta.url).href)})
    // Select elkjs's CJS worker path under Bun's browser-like global self.
    const document = globalThis.document
    let oracle
    try { globalThis.document = {}; oracle = new ELK() } finally { if (document === undefined) delete globalThis.document; else globalThis.document = document }
    // Reuse plans across different inputs as well as identical retries.
    // A warmed solve must still agree with elkjs, including the RNG stream
    // for channels with cycles, splits and authored port constraints.
    const reuse = { ranks: new Map(), slots: new Map() }
    for (const row of ${JSON.stringify(cases)}) {
      const expected = await oracle.layout(structuredClone(row.graph))
      const actual = elkLayoutSync(structuredClone(row.graph))
      deepStrictEqual(withoutGeneratedIdentity(actual, row.graph), withoutGeneratedIdentity(expected, row.graph), row.name)
      for (let i = 0; i < 2; i++) {
        const retained = elkLayoutSync(structuredClone(row.graph), reuse)
        deepStrictEqual(withoutGeneratedIdentity(retained, row.graph), withoutGeneratedIdentity(expected, row.graph), row.name)
        // Published geometry is caller-owned, even between identical solves.
        if (retained.children?.length) retained.children[0].width = 900
        retained.edges?.reverse()
      }
    }
    const rejections = [], expectedRejections = []
    for (const scope of ['flat', 'compound root', 'compound child']) {
      for (const algorithm of ['layered', 'org.eclipse.elk.layered', 'box', 'not-a-real-algorithm']) {
        const unsupported = algorithm !== 'layered' && algorithm !== 'org.eclipse.elk.layered'
        for (const mixedStrategy of unsupported ? [false, true] : [false]) {
          const options = { 'elk.algorithm': algorithm, ...(mixedStrategy ? { 'elk.layered.layering.strategy': 'LONGEST_PATH' } : {}) }
          const children = [{ id: 'a', width: 30, height: 20 }, { id: 'b', width: 30, height: 20 }]
          const edges = [{ id: 'ab', sources: ['a'], targets: ['b'] }]
          const graph = scope === 'flat'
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
          try { elkLayoutSync(graph) } catch (error) { outcome = error.message }
          rejections.push([name, outcome])
          expectedRejections.push([name, mixedStrategy ? 'ELK TypeScript port: layering strategy LONGEST_PATH is not implemented yet' : 'ELK TypeScript port: unsupported algorithm ' + algorithm])
        }
      }
    }
    // Non-Layered algorithms are outside this port, even when elkjs supports
    // them. Every graph must explicitly refuse instead of approximating Layered.
    deepStrictEqual(rejections, expectedRejections)
  `
  const child = Bun.spawnSync([process.execPath, '--eval', source], { cwd: new URL('../..', import.meta.url).pathname, stdout: 'pipe', stderr: 'pipe' })
  if (child.exitCode !== 0) throw new Error(child.stderr.toString() + child.stdout.toString())
})

test('the agentic free-child options keep a parent\'s free children on one rank', () => {
  const reuse = { ranks: new Map(), slots: new Map() }
  for (const [option, graph, siblings] of [
    ['agentic.layered.layering.freeChildBesideParent', freeChildren, [['G', 'G1', 'I', 'I1']]],
    ['agentic.layered.layering.freeChildBesideParent', hubLeaf, [['L', 'C']]],
    ['agentic.layered.layering.freeChildBesideParent', labelled(hubLeaf), [['L', 'C']]],
    ['agentic.layered.layering.freeChildBesideParent', hubFed, [['L', 'C']]],
    ['agentic.layered.layering.freeChildBesideParent', labelled(hubFed), [['L', 'C']]],
    ['agentic.layered.compaction.lockFreeChildren', leafChain, [['B', 'C'], ['E', 'F'], ['H', 'I']]],
    ['agentic.layered.compaction.lockFreeChildren', labelled(leafChain), [['B', 'C'], ['E', 'F'], ['H', 'I']]],
  ] as const) {
    elkLayoutSync(graph({}), reuse)
    const placed = Object.fromEntries((elkLayoutSync(graph({ [option]: 'true' }), reuse).children ?? []).map(node => [node.id, node.y]))
    for (const ids of siblings) expect(new Set(ids.map(id => placed[id])).size).toBe(1)
  }
})

// Aligning one parent's free siblings may push their descendants along the
// flow, never a parent or an unrelated node. mermaid-rs-renderer#29: merging
// Forseti's captioned children User, GenerateKE1 and GenerateKE3 moved
// Forseti and the unconnected Database File over Forseti's top, where User's
// reply arrives over the top, and that route fell back to a lap round the
// whole diagram (1 -> 7 crossings). beautiful-mermaid#25: E's captioned
// children F and H stay on one rank.
test('free-sibling compaction moves only the siblings and their descendants', () => {
  const fixture = (name: string) => layoutGraphSync(parseMermaid(readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')))
  expect(countEdgeCrossings(fixture('mermaid-rs-renderer-29').edges)).toBeLessThanOrEqual(1)
  const tree = fixture('beautiful-mermaid-25'), top = (id: string) => tree.nodes.find(node => node.id === id)!.y
  expect([top('F') === top('H'), top('I') === top('K')]).toEqual([true, true])
})
