// Renders each source through the current pipeline and Basalt and prints each
// pipeline's SVG and certificate. Run with Scene assertions off, as in
// production, so Basalt serves the request, and with the ELK cache off, so
// the first pipeline's layout does not decide the second's certificate.
import { renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'
import { withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'

const cases = JSON.parse(process.argv[2]!) as Array<[string, RenderOptions]>
const read = (rendered: ReturnType<typeof renderMermaidSVGWithReceipt>) => {
  const proof = rendered.receipt.layoutCertification!
  return { svg: rendered.svg, status: proof.status, issues: proof.issues.map(issue => ({ code: issue.code, id: 'id' in issue ? issue.id : undefined, message: issue.message })) }
}
console.log(JSON.stringify(cases.map(([source, options]) => ({
  current: read(withStagedGraphicalRenderer(() => undefined, () => renderMermaidSVGWithReceipt(source, options))),
  basalt: read(withBasaltPublicSvg(() => renderMermaidSVGWithReceipt(source, options))),
}))))
