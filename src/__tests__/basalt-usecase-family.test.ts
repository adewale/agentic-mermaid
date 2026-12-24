import { expect, test } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { renderUsecaseSvg, usecaseStagingEligible } from '../basalt/families/usecase/svg.ts'
import { withStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'

// Basalt's internal Use Case entry must draw what the family's own path
// draws: the actor and ellipse envelopes placement reserves, the ellipse
// contacts and actor attachments after selection, boundaries, notes and
// relation markers, the family's own title rule, and the final check as
// usecase.
const body = [
  'actor Customer("Customer")@{ icon: "fa:user" }',
  'actor Clerk',
  'systemBoundary shop["Shop"]@{ type: package }',
  '  Checkout("Checkout")',
  '  Pay("Pay by card or invoice")',
  '  Coupon("Apply coupon")',
  'end',
  'Receipt[Print receipt]',
  'note for Checkout "Validates the cart"',
  'Customer --> Checkout',
  'Customer --> Pay',
  'Clerk --> Checkout',
  'Clerk --> Pay',
  'Clerk --o Receipt',
  'Customer --x Receipt',
  'Checkout ..> : include Pay',
  'Coupon ..> : extend Checkout',
  'Customer -- "starts" --> Coupon',
].join('\n')
const cases: Array<[string, RenderOptions]> = [
  ...['LR', 'TB'].map(direction => [`usecase-beta\ndirection ${direction}\n${body}`, {}] as [string, RenderOptions]),
  [`---\ntitle: Shop use cases\n---\nusecase-beta\ndirection LR\n${body}\nstyle Pay stroke-dasharray:4 2`, { padding: 13.125, style: 'look:tufte' }],
  // The family reserves a title band for any string title, blank included.
  [`---\ntitle: "  "\n---\nusecase-beta\n${body}`, {}],
]

test.each(cases)('the internal Use Case entry draws %p byte-identically with the same certificate', (source, options) => {
  // The certificate is read, so the render asks for it (plan decision 45).
  const expected = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))
  let family: string | undefined
  const actual = withStagedGraphicalRenderer((request, diagnostics) => {
    family = resolvedRenderExecutionPlanOf(request).family.id
    return renderUsecaseSvg(request, diagnostics)
  }, () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options)))
  expect(family).toBe('usecase')
  expect(actual.svg).toBe(expected.svg)
  expect(actual.receipt.layoutCertification?.status).toBe(expected.receipt.layoutCertification?.status)
  expect(actual.receipt.layoutCertification?.issues).toEqual(expected.receipt.layoutCertification?.issues)
})

test.each<[string, RenderOptions]>([
  [`flowchart LR\n  A --> B`, {}],
  [`usecase-beta\n${body}`, { layoutSafety: 'strict' }],
  [`usecase-beta\n${body}`, { style: 'hand-drawn' }],
  [`usecase-beta\n${body}`, { graphLayout: { viewport: { width: 400, height: 300 } } }],
])('the internal Use Case entry declines what only the original path draws: %p %p', (source, options) => {
  let eligible: boolean | undefined
  withStagedGraphicalRenderer(request => { eligible = usecaseStagingEligible(request); return undefined }, () => renderMermaidSVGWithReceipt(source, options))
  expect(eligible ?? false).toBe(false)
})
