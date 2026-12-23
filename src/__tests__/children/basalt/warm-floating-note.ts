// A layout, verify or PNG request on the Basalt selection fills the position
// cache; a later Basalt SVG request rebuilds its identity table from that
// cached program. Prints one row per source and warm-up: the staged SVG
// against the public SVG.
import { renderMermaidSVG } from '../../../index.ts'
import { layoutMermaidWithReceipt, verifyMermaid } from '../../../agent/index.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'

const sources = [
  'stateDiagram-v2\n  A --> B\n  note "floating" as N',
  'stateDiagram-v2\n  A --> B\n  note "floating" as N1\n  note right of A: attached',
  'stateDiagram-v2\n  state G {\n    X --> Y\n    note "inner" as N2\n  }',
]
const warmups = { layout: (source: string) => layoutMermaidWithReceipt(source, {}), verify: (source: string) => verifyMermaid(source) }
const rows = []
for (const [warmup, warm] of Object.entries(warmups)) for (const source of sources) {
  const unique = `${source}\n  %% ${warmup}`
  withBasaltPublicSvg(() => warm(unique))
  let staged: string
  try { staged = withBasaltPublicSvg(() => renderMermaidSVG(unique, {})) } catch (error) { staged = `error: ${error instanceof Error ? error.message : String(error)}` }
  rows.push({ warmup, source, same: staged === renderMermaidSVG(unique, {}), staged: staged.startsWith('error: ') ? staged : 'svg' })
}
console.log(JSON.stringify(rows))
