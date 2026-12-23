import { expect, spyOn } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../../index.ts'
import { withBasaltPublicSvg } from '../../basalt/graph/public-staging.ts'
import * as routeCanvas from '../../basalt/graph/route/canvas.ts'
import type { RouteStorage } from '../../basalt/graph/route/model.ts'
import * as graphWriter from '../../basalt/svg/graph-connectors.ts'
import type { WrittenGraphDocument } from '../../basalt/svg/graph-document.ts'
import * as paintReader from '../../basalt/svg/paint-read.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled, withPerformanceExperiments } from '../../experimental-performance.ts'
import * as assertions from '../../scene/assertions.ts'
import type { PaintLayoutCertification } from '../../scene/paint-certification.ts'
import type { RenderOptions } from '../../types.ts'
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

/** Public renders on Basalt's pipeline. */
export function onBasalt<T>(run: () => T): T { return directly(() => withBasaltPublicSvg(run)) }

/** The same renders on the original pipeline. */
export function onOriginal<T>(run: () => T): T { return directly(() => onOriginalPath(run)) }

export interface BasaltRender extends ReturnType<typeof renderMermaidSVGWithReceipt> {
  /** The drawing this render's one paint certification read, and its result. */
  readonly output: WrittenGraphDocument
  readonly paint: PaintLayoutCertification
}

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
 * before the writer records them: nothing writes the slab between recording
 * and writing. */
export function withSelectedDefect<T>(plant: (state: RouteStorage, canvas: number) => void, run: () => T): T {
  const write = graphWriter.withRouteGraphSvgTitleCheck
  const seam = spyOn(graphWriter, 'withRouteGraphSvgTitleCheck').mockImplementation(((state, canvas, request, use, captureBackend) => {
    plant(state, canvas)
    return write(state, canvas, request, use, captureBackend)
  }) as typeof write)
  try { return run() } finally { seam.mockRestore() }
}

/** Basalt draws the original's bytes with the original's receipt, apart from
 * the checker's own work count, which the pipelines do not share. Text whose
 * ink is only estimated gets one `written-graph` scope finding on Basalt, in
 * place of the original's finding per text, and is never `passed`. */
export function expectOriginalRender(source: string, options: RenderOptions = {}, render: typeof renderMermaidSVGWithReceipt = renderMermaidSVGWithReceipt) {
  const expected = onOriginal(() => render(source, options)), actual = onBasalt(() => render(source, options))
  expect(actual.svg).toBe(expected.svg)
  const paint = actual.receipt.layoutCertification, original = expected.receipt.layoutCertification
  const unbound = paint?.unit === 'px' ? paint.issues.find(issue => issue.id === 'written-graph') : undefined
  if (paint?.unit !== 'px' || original?.unit !== 'px' || !unbound) {
    expect(withoutCertificationOperations(actual.receipt)).toEqual(withoutCertificationOperations(expected.receipt))
    return actual
  }
  expect(paint.status).toBe(original.status === 'passed' ? 'unverified' : original.status)
  const inScope = (value: PaintLayoutCertification) => ({ ...value, status: original.status, issues: value.issues.filter(issue => issue.code !== 'OUTPUT_SCOPE'), limitations: value.limitations.filter(text => text !== unbound.message) })
  expect(withoutCertificationOperations({ ...actual.receipt, layoutCertification: inScope(paint) })).toEqual(withoutCertificationOperations({ ...expected.receipt, layoutCertification: inScope(original) }))
  return actual
}
