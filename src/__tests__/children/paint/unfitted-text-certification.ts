// Renders each source through the current pipeline and Basalt and prints each
// pipeline's SVG, certificate and whether strict layout safety accepts it. Run with Scene assertions off, as in
// production, so Basalt serves the request.
import { PaintLayoutCertificationError, renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'
import { withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
// The certificate is read, so the render asks for it (plan decision 45).
import { withCertificationAsked } from '../../../shared/certification-ask.ts'

const cases = JSON.parse(process.argv[2]!) as Array<[string, RenderOptions]>
type Pipeline = <T>(run: () => T) => T
const read = (pipeline: Pipeline, source: string, options: RenderOptions) => {
  const rendered = pipeline(() => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))), proof = rendered.receipt.layoutCertification!
  let strict = 'accepted'
  try { pipeline(() => renderMermaidSVGWithReceipt(source, { ...options, layoutSafety: 'strict' })) } catch (error) {
    if (!(error instanceof PaintLayoutCertificationError)) throw error
    strict = 'refused'
  }
  return { svg: rendered.svg, status: proof.status, strict, issues: proof.issues.map(issue => ({ code: issue.code, id: 'id' in issue ? issue.id : undefined, message: issue.message })) }
}
console.log(JSON.stringify(cases.map(([source, options]) => ({
  current: read(run => withStagedGraphicalRenderer(() => undefined, run), source, options),
  basalt: read(withBasaltPublicSvg, source, options),
}))))
