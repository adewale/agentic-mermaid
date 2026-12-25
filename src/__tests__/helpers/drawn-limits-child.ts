// The renderer in a process of its own, whose Scene limit table can be changed
// between a render and the validator's walk over it. Used by
// basalt-drawn-limits.test.ts: one request a message, one answer to each.
import type { RenderOptions } from '../../types.ts'
import { openSceneLimits, type SceneLimits } from './open-scene-limits.ts'

export type DrawnLimitsRequest = { source: string } & (
  /** Does the validator accept Basalt's drawing with each limit at its bound,
   * and an ASCII drawing with each byte limit at a third of it? */
  | { ask: 'bounds'; options: RenderOptions }
  /** What does each pipeline answer with one limit changed? */
  | { ask: 'pipelines'; limit: string; value: number })
/** 'accepted', the refusal, or null when Basalt does not write the request. */
export type DrawnLimitsAnswer = string | null | readonly string[]

const limits = await openSceneLimits()
const { renderMermaidSVG } = await import('../../index.ts')
const { boundDrawnGraph, chargeDrawnGraph } = await import('../../basalt/graph/drawn-limits.ts')
const { withResolvedCertifiedRouteGraph } = await import('../../basalt/graph/resolved-candidate.ts')
const { originalGraphicalStagingEligible } = await import('../../graphical-staging-eligibility.ts')
const { resolveRenderRequestForExecution } = await import('../../render-contract.ts')
const { selectBasaltGraphKit } = await import('../../render-options-snapshot.ts')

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
  if (asked.ask === 'pipelines') return (['current', 'kit'] as const).map(pipeline => {
    selectBasaltGraphKit(pipeline)
    return answerWith({ [asked.limit]: asked.value }, () => renderMermaidSVG(asked.source))
  })
  const request = resolveRenderRequestForExecution(asked.source, asked.options, 'svg')
  if (!originalGraphicalStagingEligible(request)) return null
  return withResolvedCertifiedRouteGraph(request, value => {
    const { output } = value.write()
    // The bound allows three bytes a character; ASCII text takes one.
    const bound = boundDrawnGraph(output), bytes = output.chunks.every(chunk => /^[\0-\x7f]*$/.test(chunk.value)) ? 1 / 3 : 1
    return answerWith({ ...bound, maxAggregateSerializationBytes: bound.maxAggregateSerializationBytes * bytes, maxSerializationBytesPerNode: bound.maxSerializationBytesPerNode * bytes }, () => chargeDrawnGraph(output))
  }) ?? null
}

process.on('message', (asked: DrawnLimitsRequest) => {
  try { process.send!({ answer: answer(asked) }) } catch (error) { process.send!({ error: error instanceof Error ? error.stack : String(error) }) }
})
