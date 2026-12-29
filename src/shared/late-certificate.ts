import { withCertificationAsked } from './certification-ask.ts'
import { captureRenderScope } from './render-scope.ts'
import { withRequestLocalCaches } from './request-local.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'

/** A certificate read after its render returned, computed as a render that
 * asked would compute it: under the render's own scope, asking as a receipt
 * read does (`report`), with request-local caches of its own (plan decisions
 * 45 and 98). */
export function lateCertificateRead<C>(certify: () => C): () => C {
  const scope = captureRenderScope()
  return () => scope(() => withCertificationAsked('report', () => withRequestLocalCaches(certify)))
}

/** Bytes a render that did not ask may keep for its certificate's late read
 * (plan decision 98); past it the read draws the request again. */
export const LATE_CERTIFICATE_BYTES = 1 << 20

let bound = LATE_CERTIFICATE_BYTES
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = bound; return () => { bound = held } })

/** Whether a render keeps its geometry for a late certificate read, judged
 * before it keeps anything, from what it would keep: its elements (nodes,
 * edges, groups, labels and notes, each counted whether drawn or not, so an
 * invisible link counts; review R72-1), its text, and the bytes of SVG drawn
 * from them. Kept text is a prepared block of about one record per grapheme
 * (review R73-1). Every text a render keeps (labels, notes, titles, members,
 * tooltips) is read from the source as supplied or from its configuration,
 * which a caller's `mermaidConfig` joins, so their characters bound it
 * whatever kind it is (review R73-2).
 * On the real diagrams and on long text in each family's text slots the kept
 * heap is at most 16 KiB, plus 5.0 KiB an element, plus 114 bytes a source
 * character (a text drawn twice, as a pie slice's name in its legend; about
 * 70 drawn once), plus 4 bytes per SVG byte; an element is weighed at 6 KiB
 * and a source or configuration character at 144 bytes. */
export function keepsLateCertificate(request: ResolvedRenderRequest, elements: number, svgBytes: number): boolean {
  const characters = request.source.originalText.length + JSON.stringify(request.source.config).length
  return (16 << 10) + elements * (6 << 10) + characters * 144 + svgBytes * 4 <= bound
}

/** Run with another bound: measurement and tests only. */
export function withLateCertificateBound<T>(bytes: number, run: () => T): T {
  const held = bound
  bound = bytes
  try { return run() } finally { bound = held }
}
