// The renderer in a process of its own, whose Scene limit table can be changed
// between a render and the validator's walk over it. Used by
// basalt-drawn-limits.test.ts: one request a message, one answer to each.
import type { RenderOptions } from '../../types.ts'

export type DrawnLimitsRequest = { source: string } & (
  /** Does the validator accept Basalt's drawing with each limit at its bound? */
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
const { boundDrawnGraph, chargeDrawnGraph } = await import('../../basalt/graph/drawn-limits.ts')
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
  if (asked.ask === 'pipelines') return (['current', 'flowchart-state'] as const).map(pipeline => {
    selectBasaltGraphKit(pipeline)
    return answerWith({ [asked.limit]: asked.value }, () => renderMermaidSVG(asked.source))
  })
  const request = resolveRenderRequestForExecution(asked.source, asked.options, 'svg')
  if (!originalGraphicalStagingEligible(request)) return null
  return withResolvedCertifiedRouteGraph(request, value => {
    const { output } = value.write()
    return answerWith(boundDrawnGraph(output), () => chargeDrawnGraph(output))
  }) ?? null
}

process.on('message', (asked: DrawnLimitsRequest) => {
  try { process.send!({ answer: answer(asked) }) } catch (error) { process.send!({ error: error instanceof Error ? error.stack : String(error) }) }
})
