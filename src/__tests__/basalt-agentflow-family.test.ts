import { expect, spyOn, test } from 'bun:test'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { agentflowStagingEligible, renderStagedAgentflow } from '../basalt/families/agentflow/svg.ts'
import * as assertions from '../scene/assertions.ts'
import { withStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'

// Basalt's internal Agentflow entry must draw what the family's own path
// draws: the family's graph projection (role shapes, including the connector
// role's service rectangle and the refdoc document, collapsed groups), label
// wrapping, the frontmatter title, and the final check as agentflow.
const flow = [
  'connector github["GitHub API"]',
  'title["Issue title"]@{ shape: input }',
  'create["create_issue: a long tool label that wraps"]@{ shape: tool, connectorRef: "github.create_issue" }',
  'spec["Spec"]@{ shape: refdoc }',
  'flow review["Review Agent"]',
  '  check["Check"]@{ shape: decision }',
  '  fix["Fix"]',
  'end',
  'flow tidy["Tidy Agent"]',
  '  sweep["Sweep"]@{ shape: action }',
  'end',
  'tidy@{ view: "collapsed" }',
  'title --> create',
  'create -->|calls| github',
  'spec -.-> create',
  'create --> check',
  'check --> fix',
  'fix --> tidy',
].join('\n  ')
const cases: Array<[string, RenderOptions]> = [
  ...['LR', 'TB'].map(direction => [`agentflow-beta ${direction}\n  ${flow}`, {}] as [string, RenderOptions]),
  [`---\ntitle: Agent title\nconfig:\n  flowchart:\n    wrappingWidth: 90\n---\nagentflow-beta LR\n  ${flow}\n  style github stroke-dasharray:5 5,fill:#f00`, { padding: 13.125, style: 'look:tufte' }],
]

test.each(cases)('the internal Agentflow entry draws %p byte-identically with the same certificate', (source, options) => {
  // The certificate is read, so the render asks for it (plan decision 45).
  const expected = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))
  let family: string | undefined
  // The unit run's assertions switch makes the writer decline; switched off,
  // the writer's own renderer serves the request, as in the package.
  const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => false)
  let drawn = false
  let actual: ReturnType<typeof renderMermaidSVGWithReceipt>
  try {
    actual = withStagedGraphicalRenderer((request, diagnostics) => {
      family = resolvedRenderExecutionPlanOf(request).family.id
      const served = renderStagedAgentflow(request, diagnostics)
      drawn = served !== undefined
      return served
    }, () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options)))
  } finally { switched.mockRestore() }
  expect({ family, drawn }).toEqual({ family: 'agentflow', drawn: true })
  expect(actual.svg).toBe(expected.svg)
  expect(actual.receipt.layoutCertification?.status).toBe(expected.receipt.layoutCertification?.status)
  expect(actual.receipt.layoutCertification?.issues).toEqual(expected.receipt.layoutCertification?.issues)
})

// The writer is asked only for an Agentflow request (the families it is
// installed for); of those it declines what only the original path draws.
test.each<[string, RenderOptions]>([
  [`agentflow-beta LR\n  ${flow}`, { layoutSafety: 'strict' }],
  [`agentflow-beta LR\n  ${flow}`, { style: 'hand-drawn' }],
  [`agentflow-beta LR\n  ${flow}`, { graphLayout: { viewport: { width: 400, height: 300 } } }],
])('the internal Agentflow entry declines what only the original path draws: %p %p', (source, options) => {
  let eligible: boolean | undefined
  withStagedGraphicalRenderer(request => { eligible = agentflowStagingEligible(request); return undefined }, () => renderMermaidSVGWithReceipt(source, options))
  expect(eligible ?? false).toBe(false)
})
