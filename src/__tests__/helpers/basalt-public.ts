import { expect, spyOn } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../../index.ts'
import { withBasaltPublicSvg } from '../../basalt/graph/public-staging.ts'
import * as routeCanvas from '../../basalt/graph/route/canvas.ts'
import * as routeTitle from '../../basalt/graph/route/title.ts'
import type { RouteStorage } from '../../basalt/graph/route/model.ts'
import * as paintReader from '../../basalt/svg/paint-read.ts'
import { writeRouteGraphSvg, type WrittenGraphDocument } from '../../basalt/svg/graph-document.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled, withPerformanceExperiments } from '../../experimental-performance.ts'
import { directEmissionWorkOf } from '../../scene/direct-paint-emission.ts'
import { paintPrimitiveReadSource } from '../../scene/inspection.ts'
import * as assertions from '../../scene/assertions.ts'
import type { PaintLayoutCertification } from '../../scene/paint-certification.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import type { RenderOptions } from '../../types.ts'
import { withCertificationAsked } from '../../shared/certification-ask.ts'
import { withoutCertificationOperations } from './certification-operations.ts'
import { onOriginalPath } from './original-path.ts'

const uncached = <T>(run: () => T): T => withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'output-cache' && performanceExperimentEnabled(flag)), run)

/** The unit preload cross-checks every Scene, and Basalt's writer declines a
 * request whose Scene must be cross-checked, so here only a strict request
 * asks for that. The output cache is off. */
function directly<T>(run: () => T): T {
  const crossChecks = spyOn(assertions, 'sceneAssertionsEnabled').mockImplementation(request => request?.renderOptions.layoutSafety === 'strict')
  try { return uncached(run) } finally { crossChecks.mockRestore() }
}

/** Public renders on Basalt's pipeline. They ask for certification (plan
 * decision 45), as these helpers compare and read certificates. */
export function onBasalt<T>(run: () => T): T { return directly(() => withCertificationAsked('refuse', () => withBasaltPublicSvg(run))) }

/** The same renders on the original pipeline. */
export function onOriginal<T>(run: () => T): T { return directly(() => withCertificationAsked('refuse', () => onOriginalPath(run))) }

export interface BasaltRender extends ReturnType<typeof renderMermaidSVGWithReceipt> {
  /** The drawing this render's one paint certification read, and its result. */
  readonly output: WrittenGraphDocument
  readonly paint: PaintLayoutCertification
}

/** A finished layout's title phase, then its bytes, with the paint records a
 * certificate reads unless `asked` is false. */
export function writeFinished({ state, canvas, request }: { readonly state: RouteStorage; readonly canvas: number; readonly request: ResolvedRenderRequest }, asked = true): WrittenGraphDocument {
  const write = () => routeTitle.withRouteTitle(state, canvas, request, title => writeRouteGraphSvg({ drawing: state.drawing, groupRoots: state.groupRoots, canvas, ...(title ? { title } : {}) }, request))
  return asked ? withCertificationAsked('report', write) : write()
}

/** What the paint checker reads of each written mark, in paint order. */
export function paintRecords(output: WrittenGraphDocument) {
  return output.paint!.inspection.primitives.map(primitive => ({ primitive, read: paintPrimitiveReadSource(primitive)! }))
}
/** The writer's paid paint work, and whether any of it stayed uncertain. */
export function paintWork(output: WrittenGraphDocument) { return directEmissionWorkOf(output.paint!.inspection)! }

/** One public render, with the document Basalt wrote for it. */
export function renderOnBasalt(source: string, options: RenderOptions = {}, render: typeof renderMermaidSVGWithReceipt = renderMermaidSVGWithReceipt): BasaltRender {
  const certify = spyOn(paintReader, 'certifyWrittenGraphPaint')
  try {
    const rendered = onBasalt(() => render(source, options)), call = certify.mock.calls[0], result = certify.mock.results[0]
    if (certify.mock.calls.length !== 1 || !call || result?.type !== 'return') throw new Error('Expected one Basalt drawing with one paint certification')
    return { ...rendered, output: call[0], paint: result.value }
  } finally { certify.mockRestore() }
}

/** Plant a defect in every candidate's finished route rows, before layout
 * certification reads them. */
export function withCandidateDefect<T>(plant: (state: RouteStorage) => void, run: () => T): T {
  const append = routeCanvas.appendFinalRouteCanvas
  const seam = spyOn(routeCanvas, 'appendFinalRouteCanvas').mockImplementation(state => { const canvas = append(state); plant(state); return canvas })
  try { return run() } finally { seam.mockRestore() }
}

/** Plant a defect in the selected route rows, after layout selection and
 * before the writer writes them. */
export function withSelectedDefect<T>(plant: (state: RouteStorage, canvas: number) => void, run: () => T): T {
  const phase = routeTitle.withRouteTitle
  const seam = spyOn(routeTitle, 'withRouteTitle').mockImplementation(((state, canvas, request, use) => {
    plant(state, canvas)
    return phase(state, canvas, request, use)
  }) as typeof phase)
  try { return run() } finally { seam.mockRestore() }
}

/** Basalt draws the original's bytes with the original's receipt, apart from
 * the checker's own work count, which the pipelines do not share. */
export function expectOriginalRender(source: string, options: RenderOptions = {}, render: typeof renderMermaidSVGWithReceipt = renderMermaidSVGWithReceipt) {
  const expected = onOriginal(() => render(source, options)), actual = onBasalt(() => render(source, options))
  expect(actual.svg).toBe(expected.svg)
  expect(withoutCertificationOperations(actual.receipt)).toEqual(withoutCertificationOperations(expected.receipt))
  return actual
}
