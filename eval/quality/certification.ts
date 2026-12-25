// ============================================================================
// Certification: whether each output's final drawing passed its own bounded
// check (docs/contributing/glossary.md, "Certification").
//
// quality:report lists every real diagram whose SVG paint certification or
// terminal certification (ASCII and Unicode) is not `passed`, and
// quality:impact lists every change of status between two revisions. Like
// terminal.ts it imports nothing from src at load time: `certificationApi(root)`
// loads the renderer of the checkout at `root`, so quality:impact reads a base
// revision's certificates from that revision's renderer.
// ============================================================================

import { resolve } from 'node:path'
import { certificationAskAt } from '../shared/certification-ask.ts'

const ROOT = resolve(import.meta.dir, '..', '..')

/** The certified outputs, in the order the tools list them. */
export const CERTIFIED_OUTPUTS = ['SVG', 'ASCII', 'Unicode'] as const
export type CertifiedOutput = typeof CERTIFIED_OUTPUTS[number]

/** A certificate's status, worst last: `absent` when the render returned no
 * certificate, `error` when it threw. */
export const CERTIFICATION_STATUSES = ['passed', 'unverified', 'absent', 'failed', 'error'] as const
export type CertificationStatus = typeof CERTIFICATION_STATUSES[number]

/** One output's certificate: its status and its distinct issue codes. */
export interface Certificate { status: CertificationStatus; codes: string[] }
export type Certificates = Record<CertifiedOutput, Certificate>

interface Api {
  renderMermaidSVGWithReceipt: typeof import('../../src/index.ts').renderMermaidSVGWithReceipt
  renderMermaidASCIIWithReceipt: typeof import('../../src/index.ts').renderMermaidASCIIWithReceipt
}
type Certified = { receipt: { layoutCertification?: { status: string; issues: readonly { code: string }[] } } }

function certificate(render: () => Certified): Certificate {
  try {
    const certification = render().receipt.layoutCertification
    if (!certification) return { status: 'absent', codes: [] }
    return { status: certification.status as CertificationStatus, codes: [...new Set(certification.issues.map(issue => issue.code))] }
  } catch (error) {
    return { status: 'error', codes: [String((error as Error)?.message ?? error).split('\n')[0]!.slice(0, 80)] }
  }
}

/** A function that renders one source to SVG, ASCII and Unicode with the
 * renderer of the checkout at `root` and returns each render's certificate. */
export async function certificationApi(root = ROOT): Promise<(source: string, options?: { look?: string }) => Certificates> {
  const api = await import(`${root}/src/index.ts`) as Api
  // Ask up front, keeping a failed certificate as the result it reports.
  const ask = await certificationAskAt(root, 'report')
  return (source, options = {}) => {
    const style = options.look ? { style: [options.look] } : {}
    const terminal = (useAscii: boolean) => certificate(() => ask(() => api.renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', ...style })))
    return {
      SVG: certificate(() => ask(() => api.renderMermaidSVGWithReceipt(source, { embedFontImport: false, ...style }))),
      ASCII: terminal(true),
      Unicode: terminal(false),
    }
  }
}

/** A certificate as the tools print it: its status, and its issue codes. */
export const describeCertificate = ({ status, codes }: Certificate): string => codes.length ? `${status} (${codes.join(', ')})` : status

/** Whether `now` is worse (1), better (-1) or no different in status (0)
 * than `then`. */
export const certificationVerdict = (now: Certificate, then: Certificate): number =>
  Math.sign(CERTIFICATION_STATUSES.indexOf(now.status) - CERTIFICATION_STATUSES.indexOf(then.status))
