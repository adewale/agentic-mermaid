// The renderer in a process of its own, whose Scene limit table can be changed
// between a render and the validator's walk over it. Used by
// basalt-drawn-limits.test.ts: one request a message, one answer to each.
import { spyOn } from 'bun:test'
import type { RenderOptions } from '../../types.ts'

export type DrawnLimitsRequest = { source: string } & (
  /** Does the validator accept Basalt's drawing with each limit at its bound,
   * and an ASCII drawing with each byte limit at a third of it? */
  | { ask: 'bounds'; options: RenderOptions }
  /** What does each pipeline answer with one limit changed? */
  | { ask: 'pipelines'; limit: string; value: number })
/** 'accepted', the refusal, or null when Basalt does not write the request. */
export type DrawnLimitsAnswer = string | null | readonly string[]

// The validator copies each limit into a constant when it loads. Read the
// table at each use instead, and leave the table open.
Bun.plugin({ name: 'open-limits', setup: build => { build.onLoad({ filter: /scene-validation-core\.ts$/ }, async ({ path }) => {
  const frozen = await Bun.file(path).text()
  let contents = frozen.replace('SCENE_VALIDATION_LIMITS = Object.freeze({', 'SCENE_VALIDATION_LIMITS = ({')
  if (contents === frozen) throw new Error('The Scene limit table is not where it was')
  for (const [line, name, limit] of [...frozen.matchAll(/^const (MAX_\w+) = SCENE_VALIDATION_LIMITS\.(\w+)$/gm)]) {
    contents = contents.replace(line!, '').replace(new RegExp(`\\b${name}\\b`, 'g'), `SCENE_VALIDATION_LIMITS.${limit}`)
  }
  return { contents, loader: 'ts' }
}) } })

const { renderMermaidSVG } = await import('../../index.ts')
const limits = await import('../../basalt/graph/drawn-limits.ts')
const { withResolvedCertifiedRouteGraph } = await import('../../basalt/graph/resolved-candidate.ts')
const { originalGraphicalStagingEligible } = await import('../../graphical-staging-eligibility.ts')
const { resolveRenderRequestForExecution } = await import('../../render-contract.ts')
const { selectBasaltGraphKit } = await import('../../render-options-snapshot.ts')
const { SCENE_VALIDATION_LIMITS } = await import('../../scene/scene-validation-core.ts')

function answerWith(limits: Partial<Record<keyof typeof SCENE_VALIDATION_LIMITS, number>>, run: () => void): string {
  const table: Record<string, number> = SCENE_VALIDATION_LIMITS, real = { ...table }
  Object.assign(table, limits)
  try { run(); return 'accepted' } catch (error) {
    const { code, message } = error as Error & { code?: string }
    if (code === 'DIAGRAM_WORK_LIMIT' || code === 'SCENE_VALIDATION_FAILED') return message
    throw error
  } finally { Object.assign(table, real) }
}

function answer(asked: DrawnLimitsRequest): DrawnLimitsAnswer {
  if (asked.ask === 'pipelines') return (['current', 'kit'] as const).map(pipeline => {
    selectBasaltGraphKit(pipeline)
    return answerWith({ [asked.limit]: asked.value }, () => renderMermaidSVG(asked.source))
  })
  const request = resolveRenderRequestForExecution(asked.source, asked.options, 'svg')
  if (!originalGraphicalStagingEligible(request)) return null
  // The writer walks its own marks when its bounds ask for it: ask always, and
  // keep the marks to walk them once more with the limits changed.
  const charge = limits.chargeDrawnGraph
  let walk: Parameters<typeof charge> | undefined
  const judged = spyOn(limits, 'withinDrawnGraphLimits').mockReturnValue(false)
  const walked = spyOn(limits, 'chargeDrawnGraph').mockImplementation((...marks) => { walk = marks })
  try {
    return withResolvedCertifiedRouteGraph(request, value => {
      const { svg, bound } = value.write().output
      // The bound allows three bytes a character; ASCII text takes one.
      const bytes = /^[\0-\x7f]*$/.test(svg) ? 1 / 3 : 1
      return answerWith({ ...bound, maxAggregateSerializationBytes: bound.maxAggregateSerializationBytes * bytes, maxSerializationBytesPerNode: bound.maxSerializationBytesPerNode * bytes }, () => charge(...walk!))
    }) ?? null
  } finally { judged.mockRestore(); walked.mockRestore() }
}

process.on('message', (asked: DrawnLimitsRequest) => {
  try { process.send!({ answer: answer(asked) }) } catch (error) { process.send!({ error: error instanceof Error ? error.stack : String(error) }) }
})
