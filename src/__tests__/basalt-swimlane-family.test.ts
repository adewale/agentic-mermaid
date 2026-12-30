import { expect, test } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { renderSwimlaneSvg, swimlaneStagingEligible } from '../basalt/families/swimlane/svg.ts'
import { withStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

// Basalt's internal Swimlane entry must draw what the family's own path
// draws: the same source preparation (label wrapping, title, swimlane.theme),
// the same lane storage and the same final check under the family strategy.
const lanes = 'subgraph One[First lane]\nA[Alpha] --> A2[A rather long task label that wraps]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA2 handoff@-->|caption| B\nB --> A'
const cases: Array<[string, RenderOptions]> = [
  ...['LR', 'TB', 'RL', 'BT'].map(direction => [`swimlane-beta ${direction}\n${lanes}`, {}] as [string, RenderOptions]),
  [`---\ntitle: Lane title\nconfig:\n  swimlane:\n    theme: dark\n  flowchart:\n    wrappingWidth: 90\n---\nswimlane-beta LR\n${lanes}\nA --> A`, { padding: 13.125, style: 'look:tufte' }],
]

test.each(cases)('the internal Swimlane entry draws %p byte-identically with the same certificate status', (source, options) => {
  // The certificates are read, so both renders ask for them (plan decision 45).
  const expected = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))
  let family: string | undefined
  const actual = withStagedGraphicalRenderer((request, diagnostics) => {
    family = resolvedRenderExecutionPlanOf(request).family.id
    return renderSwimlaneSvg(request, diagnostics)
  }, () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options)))
  expect(family).toBe('swimlane')
  expect(actual.svg).toBe(expected.svg)
  expect(actual.receipt.layoutCertification?.status).toBe(expected.receipt.layoutCertification?.status)
})

// The writer is asked only for a Swimlane request (the families it is
// installed for); of those it declines what only the original path draws.
test.each<[string, RenderOptions]>([
  [`swimlane-beta LR\n${lanes}`, { layoutSafety: 'strict' }],
  [`swimlane-beta LR\n${lanes}`, { style: 'hand-drawn' }],
])('the internal Swimlane entry declines what only the original path draws: %p %p', (source, options) => {
  let eligible: boolean | undefined
  withStagedGraphicalRenderer(request => { eligible = swimlaneStagingEligible(request); return undefined }, () => renderMermaidSVGWithReceipt(source, options))
  expect(eligible ?? false).toBe(false)
})
