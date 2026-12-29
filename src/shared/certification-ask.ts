import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'

/** How a caller asked for certification (plan decision 45). `refuse` keeps the
 * report-safety refusal of a saturated paint failure, as verify, the edit gate
 * and an explicit CLI or MCP ask see it; `report` computes the certificate and
 * never refuses on it, as a receipt read does. */
export type CertificationAsk = 'refuse' | 'report'

let asked: CertificationAsk | undefined
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = asked; return () => { asked = held } })

/** Internal and synchronous: renders inside compute their certificates. A
 * library caller asks with the public `certify: true` option (plan decision
 * 52), by calling verify, or by rendering under strict; a late read of a
 * receipt's `layoutCertification` draws the render again to answer it, from
 * the geometry it kept within a byte bound (plan decision 98). */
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

/** Whether this render computes its certificate: strict always does, and so
 * does a request made with `certify: true`, which asks as `report` does. */
export function certificationAsked(request: ResolvedRenderRequest): boolean {
  return asked !== undefined || request.renderOptions.layoutSafety === 'strict' || resolvedRenderExecutionPlanOf(request).certify === true
}

/** Whether a computed certificate may refuse the drawing (report safety, the
 * saturated-failure rule in `paintCertificationRefuses`). */
export function certificationMayRefuse(): boolean { return asked === 'refuse' }
