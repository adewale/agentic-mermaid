// The renderer in a process of its own, whose Scene limit table can be changed
// between a render and the validator's walk over it. Used by
// basalt-drawn-limits.test.ts: one request a message, one answer to each.
import { spyOn } from 'bun:test'
import type { RenderOptions } from '../../types.ts'
import { openSceneLimits, type SceneLimits } from './open-scene-limits.ts'

export type DrawnLimitsRequest = { source: string } & (
  /** Does the validator accept Basalt's drawing with each limit at its bound,
   * and an ASCII drawing with each byte limit at a third of it? */
  | { ask: 'bounds'; options: RenderOptions }
  /** What do the Scene drawing and the staged writer answer with one limit
   * changed? */
  | { ask: 'drawings'; limit: string; value: number })
/** 'accepted', the refusal, or null when Basalt does not write the request. */
export type DrawnLimitsAnswer = string | null | readonly string[]

const limits = await openSceneLimits()
const { renderMermaidSVG } = await import('../../index.ts')
const drawnLimits = await import('../../basalt/graph/drawn-limits.ts')
const { withRouteGraphSvgContinuation, writableRouteGraphRequest } = await import('../../basalt/graph/resolved-candidate.ts')
const { graphicalStagingEligible } = await import('../../graphical-staging-policy.ts')
const { resolveRenderRequestForExecution } = await import('../../render-contract.ts')
const { withSceneDrawing } = await import('./scene-drawing.ts')

function answerWith(changed: Partial<SceneLimits>, run: () => void): string {
  const real = { ...limits }
  Object.assign(limits, changed)
  try { run(); return 'accepted' } catch (error) {
    const { code, message } = error as Error & { code?: string }
    if (code === 'DIAGRAM_WORK_LIMIT' || code === 'SCENE_VALIDATION_FAILED') return message
    throw error
  } finally { Object.assign(limits, real) }
}

function answer(asked: DrawnLimitsRequest): DrawnLimitsAnswer {
  if (asked.ask === 'drawings') return [withSceneDrawing, <T>(run: () => T): T => run()].map(drawn =>
    answerWith({ [asked.limit]: asked.value }, () => drawn(() => renderMermaidSVG(asked.source))))
  const request = resolveRenderRequestForExecution(asked.source, asked.options, 'svg')
  if (!graphicalStagingEligible(request)) return null
  // The writer walks its own marks when its bounds ask for it: ask always, and
  // keep the marks to walk them once more with the limits changed.
  const charge = drawnLimits.chargeDrawnGraph
  let walk: Parameters<typeof charge> | undefined
  const judged = spyOn(drawnLimits, 'withinDrawnGraphLimits').mockReturnValue(false)
  const walked = spyOn(drawnLimits, 'chargeDrawnGraph').mockImplementation((...marks) => { walk = marks })
  try {
    const scope = writableRouteGraphRequest(request)
    return scope ? withRouteGraphSvgContinuation(scope, value => {
      const { svg, bound } = value.write().output
      // The bound allows three bytes a character; ASCII text takes one.
      const bytes = /^[\0-\x7f]*$/.test(svg) ? 1 / 3 : 1
      return answerWith({ ...bound, maxAggregateSerializationBytes: bound.maxAggregateSerializationBytes * bytes, maxSerializationBytesPerNode: bound.maxSerializationBytesPerNode * bytes }, () => charge(...walk!))
    }) : null
  } finally { judged.mockRestore(); walked.mockRestore() }
}

process.on('message', (asked: DrawnLimitsRequest) => {
  try { process.send!({ answer: answer(asked) }) } catch (error) { process.send!({ error: error instanceof Error ? error.stack : String(error) }) }
})
