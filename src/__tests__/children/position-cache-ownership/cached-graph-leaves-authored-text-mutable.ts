import assert from 'node:assert/strict'
import { parseMermaid } from '../../../parser.ts'
import { layoutGraphSync } from '../../../layout-engine.ts'
import { cachedPositioned, retainPositioned } from '../../../experimental/position-cache.ts'
import type { LabelContent } from '../../../shared/display-text.ts'
import type { PositionedGraph } from '../../../types.ts'
const graph = parseMermaid(['flowchart TD', '  subgraph S["#lt;b#gt;group#lt;/b#gt; title"]',
  '    A["#lt;b#gt;bold#lt;/b#gt; node"] -->|"#lt;i#gt;caption#lt;/i#gt;"| B', '  end'].join('\n'))
const authored = [graph.nodes.get('A')?.labelContent, graph.edges[0]?.labelContent, graph.subgraphs[0]?.labelContent]
assert.ok(authored.every(Boolean))
const result = { positioned: layoutGraphSync(graph) }
const family = {}
retainPositioned(family, 'authored-text', result, undefined, true)
// The finished graph itself is shared, so the cache freezes it.
assert.ok(Object.isFrozen(result.positioned.nodes[0]))
// Each authored reading stays the caller's to edit, and the cached graph
// does not see the edit.
for (const content of authored) (content as { -readonly [K in keyof LabelContent]: LabelContent[K] }).authored = 'edited'
const hit = cachedPositioned(family, 'authored-text')?.positioned as PositionedGraph
const node = hit.nodes.find(value => value.id === 'A'), edge = hit.edges[0], group = hit.groups[0]
for (const content of [node!.labelContent!, edge!.labelContent!, group!.labelContent!]) assert.notEqual(content.authored, 'edited')
