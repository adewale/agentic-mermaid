import { expect, test } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { blockStagingEligible, renderBlockSvg } from '../basalt/families/block/svg.ts'
import { withStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

// Basalt's internal Block entry must draw what the family's own path draws:
// the parse with the frontmatter title and accessibility text, spans,
// composites, block arrows and labelled links, the family config, and the
// final check as block.
const body = [
  'columns 3',
  'Start(("Start")) space:2',
  'block:group1:2',
  '  columns 2',
  '  A["Alpha"] B["Beta"]',
  'end',
  'Decision{{"Decide"}}',
  'right<["Yes"]>(right) C["Gamma"]',
  'A -- "go" --> B',
  'Start --> A',
  'B --> Decision',
  'Decision --> C',
  'classDef blue fill:#6e6ce6,stroke:#333,stroke-width:4px;',
  'class C blue',
].join('\n  ')
const cases: Array<[string, RenderOptions]> = [
  [`block-beta\n  ${body}`, {}],
  [`---\ntitle: Blocks\nconfig:\n  block:\n    padding: 30\n---\nblock-beta\n  accTitle: Grid\n  ${body}`, { padding: 13.125, style: 'look:tufte' }],
]

test.each(cases)('the internal Block entry draws %p byte-identically with the same certificate', (source, options) => {
  // The certificates are read, so both renders ask for them (plan decision 45).
  const expected = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))
  let family: string | undefined
  const actual = withStagedGraphicalRenderer((request, diagnostics) => {
    family = resolvedRenderExecutionPlanOf(request).family.id
    return renderBlockSvg(request, diagnostics)
  }, () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options)))
  expect(family).toBe('block')
  expect(actual.svg).toBe(expected.svg)
  expect(actual.receipt.layoutCertification?.status).toBe(expected.receipt.layoutCertification?.status)
  expect(actual.receipt.layoutCertification?.issues).toEqual(expected.receipt.layoutCertification?.issues)
})

test.each<[string, RenderOptions]>([
  [`flowchart LR\n  A --> B`, {}],
  [`block-beta\n  ${body}`, { layoutSafety: 'strict' }],
  [`block-beta\n  ${body}`, { style: 'hand-drawn' }],
])('the internal Block entry declines what only the original path draws: %p %p', (source, options) => {
  let eligible: boolean | undefined
  withStagedGraphicalRenderer(request => { eligible = blockStagingEligible(request); return undefined }, () => renderMermaidSVGWithReceipt(source, options))
  expect(eligible ?? false).toBe(false)
})
