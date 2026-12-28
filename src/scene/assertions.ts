// Our own Scene lowering derives some facts twice, such as a connector's
// terminal projection from its semantics (mark SVG is not among them: the
// writer draws it from the fields). Re-deriving and comparing them on every
// render costs a measurable share of a render, and only a lowering bug can
// make them disagree, so these cross-checks run where such bugs are caught or
// where a caller asked for the strongest evidence: in the unit tests (their
// preload sets AGENTIC_MERMAID_SCENE_ASSERTIONS=1), for verify's requests, for
// `layoutSafety: 'strict'`, for the connector Scene ASCII draws from, and on
// request with that variable. Verify draws on the positioned path what the
// same request unmarked draws there (plan decision 95): the direct drawing,
// validated in full as it is drawn with the checks a mark carries (a
// connector's projection among them), or a lowered Scene where that request
// lowers one (strict, the switch, a sketch or alternate backend, an external
// family, ER past its direct capacity); only a Scene has the role ledger and
// the checks that read its nesting. Scenes from `family:`
// extensions are always checked in full, and the final output-security gate
// always inspects the bytes a render emits. Marks live on the request rather
// than in a scope, so a verify cut short (a sandbox timeout skips `finally`)
// cannot leave them on.
//
// The switch moves only the Scene-drawn requests: under it they lower a
// cross-checked Scene, which is not charged the direct drawing's Scene text
// and aggregate serialization byte budgets, while Basalt's Flowchart and
// State writer still serves an ordinary SVG and charges them. So under the
// switch verify's verdict can differ from that writer's at those budgets (a
// source the SVG refuses can verify clean), and verify keeps nothing for a
// later call (review R61-2). Without the switch, as the package runs, both
// draw what is charged alike.

import type { ResolvedRenderRequest } from '../render-contract.ts'

const environment = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
const enabledByEnvironment = environment?.AGENTIC_MERMAID_SCENE_ASSERTIONS === '1'
const assertedRequests = new WeakSet<ResolvedRenderRequest>()

/** Cross-check every built-in Scene lowered for `request`, as verify does. */
export function assertScenesOf(request: ResolvedRenderRequest): void {
  assertedRequests.add(request)
}

/** Whether the process-wide switch (AGENTIC_MERMAID_SCENE_ASSERTIONS=1) is
 * on. The one fact a test stubs to draw as the package does in the unit run. */
export function sceneAssertionsSwitch(): boolean {
  return enabledByEnvironment
}

/** Whether a built-in Scene lowered, or a drawing drawn, for `request` is
 * cross-checked: the switch, verify's requests and strict layout safety. */
export function sceneAssertionsEnabled(request?: ResolvedRenderRequest): boolean {
  return sceneAssertionsSwitch() || (request !== undefined && (assertedRequests.has(request) || request.renderOptions.layoutSafety === 'strict'))
}

/** Whether a request, verify's included, draws a lowered, cross-checked Scene
 * in place of the direct drawing: under the switch or strict layout safety.
 * Verify keeps nothing for such a request (review R61-2). */
export function drawsCheckedScene(request: ResolvedRenderRequest): boolean {
  return sceneAssertionsSwitch() || request.renderOptions.layoutSafety === 'strict'
}
