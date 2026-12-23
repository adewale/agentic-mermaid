// A caller owns its receipt: writing to it must not change what later callers
// of the same request receive. Prints, per path, whether the third render's
// SVG and receipt viewport still equal the first after the second caller wrote
// its receipt's certificate viewport.
import { renderMermaidSVGWithReceipt } from '../../../agent/index.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'
import '../../../basalt/graph-kit.ts'
import { basaltGraphKitSelection, selectBasaltGraphKit } from '../../../render-options-snapshot.ts'
import { onOriginalPath } from '../../helpers/original-path.ts'

// The thick stroke makes the certificate repair the viewport, so finishing a
// cached render reads the certificate's viewport into the SVG viewBox.
const source = 'flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:120px'
const paths: Record<string, (render: () => ReturnType<typeof renderMermaidSVGWithReceipt>) => ReturnType<typeof renderMermaidSVGWithReceipt>> = {
  public: render => onOriginalPath(render),
  staged: render => withBasaltPublicSvg(render),
  kit: render => { const selected = basaltGraphKitSelection(); selectBasaltGraphKit('kit'); try { return render() } finally { selectBasaltGraphKit(selected) } },
}
type Rendered = ReturnType<typeof renderMermaidSVGWithReceipt>
const paint = (rendered: Rendered) => {
  const certification = rendered.receipt.layoutCertification
  if (!certification || !('viewport' in certification)) throw new Error('expected a paint certificate')
  return certification
}
const rows = []
for (const [path, run] of Object.entries(paths)) {
  const unique = `${source}\n  %% ${path}`, render = () => renderMermaidSVGWithReceipt(unique, {})
  const first = run(render), firstViewport = JSON.stringify(paint(first).viewport), second = run(render)
  try { Object.assign(paint(second).viewport, { x: -5000, y: -5000, width: 99999, height: 99999 }) } catch {}
  const third = run(render)
  rows.push({ path, repaired: paint(first).repairs.includes('expand-viewport'), sameSvg: third.svg === first.svg, sameViewport: JSON.stringify(paint(third).viewport) === firstViewport })
}
console.log(JSON.stringify(rows))
