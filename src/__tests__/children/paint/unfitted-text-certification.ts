// Renders each source through the Scene and with Basalt's writer and prints each
// drawing's SVG, certificate and whether strict layout safety accepts it. Run
// with Scene assertions off, as in production, so the writer serves the request.
import { PaintLayoutCertificationError, renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { withSceneDrawing } from '../../helpers/scene-drawing.ts'
// The certificate is read, so the render asks for it (plan decision 45).
import { withCertificationAsked } from '../../../shared/certification-ask.ts'

const cases = JSON.parse(process.argv[2]!) as Array<[string, RenderOptions]>
type Drawn = <T>(run: () => T) => T
const read = (drawn: Drawn, source: string, options: RenderOptions) => {
  const rendered = drawn(() => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))), proof = rendered.receipt.layoutCertification!
  let strict = 'accepted'
  try { drawn(() => renderMermaidSVGWithReceipt(source, { ...options, layoutSafety: 'strict' })) } catch (error) {
    if (!(error instanceof PaintLayoutCertificationError)) throw error
    strict = 'refused'
  }
  return { svg: rendered.svg, status: proof.status, strict, issues: proof.issues.map(issue => ({ code: issue.code, id: 'id' in issue ? issue.id : undefined, message: issue.message })) }
}
console.log(JSON.stringify(cases.map(([source, options]) => ({
  scene: read(withSceneDrawing, source, options),
  basalt: read(run => run(), source, options),
}))))
