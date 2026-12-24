import type { ResolvedRenderRequest } from '../render-contract.ts'

/** How a caller asked for certification (plan decision 45). `refuse` keeps the
 * report-safety refusal of a saturated paint failure, as verify, the edit gate
 * and an explicit CLI or MCP ask see it; `report` computes the certificate and
 * never refuses on it, as a receipt read does. */
export type CertificationAsk = 'refuse' | 'report'

let asked: CertificationAsk | undefined

/** Internal and synchronous: renders inside compute their certificates. No
 * public option selects it; a caller asks by reading a receipt's
 * `layoutCertification`, calling verify, or rendering under strict. */
export function withCertificationAsked<T>(ask: CertificationAsk, run: () => T): T {
  const previous = asked
  asked = previous === 'refuse' ? previous : ask
  try {
    return run()
  } finally {
    asked = previous
  }
}

/** The enclosing ask, if any, for a later re-render that must ask the same way. */
export function currentCertificationAsk(): CertificationAsk | undefined { return asked }

/** Whether this render computes its certificate: strict always does. */
export function certificationAsked(request: ResolvedRenderRequest): boolean {
  return asked !== undefined || request.renderOptions.layoutSafety === 'strict'
}

/** Whether a computed certificate may refuse the drawing (report safety, the
 * saturated-failure rule in `paintCertificationRefuses`). */
export function certificationMayRefuse(): boolean { return asked === 'refuse' }
