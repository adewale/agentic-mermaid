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
let pending = 0
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = bound; return () => { bound = held } })

/** Whether a render keeps its geometry for a late certificate read, judged
 * before it keeps anything, from what it would keep:
 * - its elements (nodes, edges, groups, labels and notes, each counted
 *   whether drawn or not, so an invisible link counts; review R72-1);
 * - its drawn rows that are not elements, such as class members and methods,
 *   entity attributes and requirement fields: each is a source line, so the
 *   source lines past the element count stand for them (plan decision 101);
 * - its text, each kept as a prepared block of about one record per grapheme
 *   (review R73-1). Every text a render keeps is read from the source's body
 *   or from its configuration (which holds the front matter and any caller
 *   `mermaidConfig`), so their characters bound it whatever kind it is
 *   (review R73-2); each is counted once (review R74-1);
 * - the bytes of SVG drawn.
 * The weights are an estimate fitted jointly (plan decision 101) to the kept
 * heap of the 656 real diagrams (SVG and layout JSON), of the long text,
 * member, row and invisible-link probes and of 35 diagram shapes at the
 * largest size the rule keeps (default look and hand-drawn): 1.375 KiB an
 * element, 0.75 KiB a row, 156 bytes a character and 3.75 bytes an SVG byte,
 * over 16 KiB, cover all but one swept shape by 5% or more while every real
 * diagram stays kept in the default look. Generated inputs may still keep more
 * than the bound: a hand-drawn pie slice of 5,000 characters keeps 1.07 MiB,
 * and a hub with hundreds of invisible links, which add elements but almost no
 * SVG, keeps up to 1.10 MiB hand-drawn at 505 links and up to 3% over as
 * layout at 600. They are recorded, not fitted: no real diagram comes close. */
export function keepsLateCertificate(request: ResolvedRenderRequest, elements: number, svgBytes: number): boolean {
  const characters = request.source.text.length + JSON.stringify(request.source.config).length
  const rows = Math.max(0, request.source.lines.length - elements)
  return (16 << 10) + elements * 1408 + rows * 768 + characters * 156 + svgBytes * 3.75 <= bound
}

/** Run with another bound: measurement and tests only. A promise keeps the
 * bound until it settles, so an asynchronous render is judged under it, and
 * so is anything else run meanwhile. A call while an asynchronous one is
 * pending is refused: the two could settle in either order, and the first to
 * start would put its bound back last (review R78-2). */
export function withLateCertificateBound<T>(bytes: number, run: () => T): T {
  if (pending) throw new Error('withLateCertificateBound: an earlier asynchronous call is still pending')
  const held = bound
  bound = bytes
  let result: T
  try { result = run() } catch (error) { bound = held; throw error }
  if (!(result instanceof Promise)) { bound = held; return result }
  pending++
  return result.finally(() => { pending--; bound = held }) as T
}
