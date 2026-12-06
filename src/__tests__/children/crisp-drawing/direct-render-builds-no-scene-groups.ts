import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
import type { FamilyId } from '../../../agent/families.ts'
import { knownBuiltinFamilies, getFamily, BUILTIN_FAMILY_METADATA } from '../../../agent/families.ts'
import { getBackendDescriptor } from '../../../scene/backend.ts'
import * as marks from '../../../scene/marks.ts'
import { withRenderStageObserver } from '../../../render-stages.ts'
import { resolveRenderRequest, resolvedFamilyRenderContextOf } from '../../../render-contract.ts'
import { positionResolvedFamily } from '../../../positioning.ts'
void getBackendDescriptor('default')!.conformance
const group = marks.group
let groups = 0
const spy = spyOn(marks, 'group').mockImplementation(fields => {
  if (fields.children.length) throw new Error('constructed a populated Scene group: ' + fields.id)
  groups++
  return group(fields)
})
for (const id of knownBuiltinFamilies()) for (const options of [{}, { style: 'tokyo-night' }, { style: 'paper', transparent: true }, { style: { formatVersion: 1, roles: { label: { fontWeight: 600 } } } }] satisfies RenderOptions[]) {
  const stages: string[] = []
  const result = withRenderStageObserver(sample => stages.push(sample.stage),
    () => renderMermaidSVGWithReceipt(getFamily(id)!.example, options))
  if (!result.svg.startsWith('<svg') || !result.receipt.layoutCertification) throw new Error('missing drawing/proof: ' + id)
  if (stages.includes('scene') || !stages.includes('drawing')) throw new Error('missing native drawing: ' + id)
}
if (!groups) throw new Error('no groups exercised')
spy.mockRestore()
const journey = BUILTIN_FAMILY_METADATA.find(family => family.id === 'journey')!.editorExample
const treatment: RenderOptions = { style: ['status-dashboard', 'github-dark'], seed: 0, compact: true, embedFontImport: false }
const nativeStages: string[] = [], sceneStages: string[] = []
const nativeJourney = withRenderStageObserver(sample => nativeStages.push(sample.stage),
  () => renderMermaidSVGWithReceipt(journey, treatment))
const sceneJourney = withRenderStageObserver(sample => sceneStages.push(sample.stage),
  () => renderMermaidSVGWithReceipt(journey, { ...treatment, layoutSafety: 'strict' }))
if (!nativeStages.includes('drawing') || nativeStages.includes('scene') || !sceneStages.includes('scene'))
  throw new Error('styled Journey did not exercise both drawing paths')
for (const result of [nativeJourney, sceneJourney]) if (!(result.receipt.layoutCertification as PaintLayoutCertification).repairs.includes('expand-viewport'))
  throw new Error('styled Journey did not exercise viewport repair')
if (nativeJourney.svg !== sceneJourney.svg) throw new Error('viewport repair changed canonical SVG across native and Scene paths')
const er = getFamily('er')!
const expected = renderMermaidSVGWithReceipt(er.example).svg
for (const [id, field] of [['er', 'entities'], ['class', 'classes']] as const satisfies ReadonlyArray<readonly [FamilyId, string]>) {
  const family = getFamily(id)!
  const request = resolveRenderRequest(family.example)
  const layout = positionResolvedFamily(id, request)
  const values = (layout.positioned as unknown as Record<string, unknown>)[field]
  let entered = false
  Object.defineProperty(layout.positioned, field, { get() {
    if (!entered) {
      entered = true
      if (renderMermaidSVGWithReceipt(er.example).svg !== expected)
        throw new Error('native rendering inherited public lowering scope: ' + id)
    }
    return values
  } })
  family.lowerScene!({ positioned: layout.positioned, colors: request.appearance.colors,
    resolved: resolvedFamilyRenderContextOf(request) })
  if (!entered) throw new Error('nested render was not exercised: ' + id)
}
const chart = renderMermaidSVGWithReceipt('---\nconfig:\n  xyChart:\n    showDataLabel: true\n---\nxychart\n x-axis [A, B]\n y-axis 0 --> 30\n bar [12, 2]').svg
const labels = [...chart.matchAll(/<text\b[^>]*class="xychart-data-label"[^>]*>/g)]
if (labels.length !== 2 || labels.some(([tag]) => !tag.includes('data-font-metrics="deterministic-fit"')))
  throw new Error('native XY data labels skipped deterministic text fitting')
for (const options of [{ layoutSafety: 'strict' }, { style: 'excalidraw' }] satisfies RenderOptions[]) {
  const stages: string[] = []
  withRenderStageObserver(sample => stages.push(sample.stage),
    () => renderMermaidSVGWithReceipt('sequenceDiagram\nAlice->>Bob: Hello', options))
  if (!stages.includes('scene')) throw new Error('Scene consumer bypassed its adapter')
}
console.log('native crisp and Scene consumers passed')
