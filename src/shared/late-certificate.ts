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
 * before it keeps anything, from what it would keep:
 * - its elements (nodes, edges, groups, labels and notes, each counted
 *   whether drawn or not, so an invisible link counts; review R72-1);
 * - its text, each kept as a prepared block of about one record per grapheme
 *   (review R73-1). Every text a render keeps is read from the source's body
 *   or from its configuration (which holds the front matter and any caller
 *   `mermaidConfig`), so their characters bound it whatever kind it is
 *   (review R73-2); each is counted once (review R74-1);
 * - the bytes of SVG drawn, which also stand for drawn rows that are not
 *   elements, such as class members and entity attributes (review R74-1).
 * The weights are fitted jointly (review R74-1): the smallest that cover the
 * kept heap of the 656 real diagrams (SVG and layout JSON) and of the long
 * text, member, row and invisible-link probes (default look and hand-drawn)
 * are 1.25 KiB an element, 146 bytes a character and 3 bytes an SVG byte,
 * over 16 KiB; each is taken 10-20% higher. */
export function keepsLateCertificate(request: ResolvedRenderRequest, elements: number, svgBytes: number): boolean {
  const characters = request.source.text.length + JSON.stringify(request.source.config).length
  return (16 << 10) + elements * 1536 + characters * 160 + svgBytes * 3.5 <= bound
}

/** Run with another bound: measurement and tests only. A promise keeps the
 * bound until it settles, so an asynchronous render is judged under it. */
export function withLateCertificateBound<T>(bytes: number, run: () => T): T {
  const held = bound
  bound = bytes
  let result: T
  try { result = run() } catch (error) { bound = held; throw error }
  if (result instanceof Promise) return result.finally(() => { bound = held }) as T
  bound = held
  return result
}
