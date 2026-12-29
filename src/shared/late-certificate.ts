import { withCertificationAsked } from './certification-ask.ts'
import { captureRenderScope } from './render-scope.ts'
import { withRequestLocalCaches } from './request-local.ts'

/** A certificate read after its render returned, computed as a render that
 * asked would compute it: under the render's own scope, asking as a receipt
 * read does (`report`), with request-local caches of its own (plan decisions
 * 45 and 98). */
export function lateCertificateRead<C>(certify: () => C): () => C {
  const scope = captureRenderScope()
  return () => scope(() => withCertificationAsked('report', () => withRequestLocalCaches(certify)))
}

/** Bytes a render that did not ask may keep for its certificate's late read
 * (plan decision 98); past it the read draws the request again. On the real
 * diagrams the kept geometry's heap is 20 KB at the median, 190 KB at the
 * 99th percentile and 382 KB at most; this bound holds every one of them. */
export const LATE_CERTIFICATE_BYTES = 1 << 20
/** The size is judged before anything is kept, from the SVG the geometry
 * drew, which every drawing path has: the kept heap is at most 7.4 times its
 * bytes on the real diagrams (3.1 at the median). */
const KEPT_PER_SVG_BYTE = 8

let bound = LATE_CERTIFICATE_BYTES
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = bound; return () => { bound = held } })

/** Whether a render that drew `svgBytes` of SVG keeps its geometry for a
 * late certificate read. */
export function keepsLateCertificate(svgBytes: number): boolean { return svgBytes * KEPT_PER_SVG_BYTE <= bound }

/** Run with another bound: measurement and tests only. */
export function withLateCertificateBound<T>(bytes: number, run: () => T): T {
  const held = bound
  bound = bytes
  try { return run() } finally { bound = held }
}
