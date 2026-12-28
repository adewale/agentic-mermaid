// A layout or verify request of the same source runs first; a
// later SVG request must still draw its floating notes.
// Prints one row per source and warm-up: the staged writer's SVG against the Scene drawing's.
import { renderMermaidSVG } from '../../../index.ts'
import { withSceneDrawing } from '../../helpers/scene-drawing.ts'
import { layoutMermaidWithReceipt, verifyMermaid } from '../../../agent/index.ts'

const sources = [
  'stateDiagram-v2\n  A --> B\n  note "floating" as N',
  'stateDiagram-v2\n  A --> B\n  note "floating" as N1\n  note right of A: attached',
  'stateDiagram-v2\n  state G {\n    X --> Y\n    note "inner" as N2\n  }',
]
const warmups = { layout: (source: string) => layoutMermaidWithReceipt(source, {}), verify: (source: string) => verifyMermaid(source) }
const rows = []
for (const [warmup, warm] of Object.entries(warmups)) for (const source of sources) {
  const unique = `${source}\n  %% ${warmup}`
  warm(unique)
  let staged: string
  try { staged = renderMermaidSVG(unique, {}) } catch (error) { staged = `error: ${error instanceof Error ? error.message : String(error)}` }
  rows.push({ warmup, source, same: staged === withSceneDrawing(() => renderMermaidSVG(unique, {})), staged: staged.startsWith('error: ') ? staged : 'svg' })
}
console.log(JSON.stringify(rows))
