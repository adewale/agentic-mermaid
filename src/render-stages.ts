/** Internal diagnostic observation. No clock reads occur in normal renders. */
export type RenderStage = 'request' | 'layout' | 'graph-preparation' | 'elk' | 'scene' | 'drawing' | 'paint-certification' | 'backend' | 'svg-security'
export interface RenderStageSample {
  readonly stage: RenderStage
  /** Inclusive time; nested samples are not additional end-to-end work. */
  readonly ms: number
  readonly depth: number
  readonly parent?: RenderStage
}
let observer: ((sample: RenderStageSample) => void) | undefined
let activeStage: RenderStage | undefined
let depth = 0
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = { observer, activeStage, depth }; return () => ({ observer, activeStage, depth } = held) })

export function withRenderStageObserver<T>(observe: (sample: RenderStageSample) => void, run: () => T): T {
  const previous = observer
  const previousStage = activeStage, previousDepth = depth
  observer = observe
  activeStage = undefined
  depth = 0
  try { return run() } finally { observer = previous; activeStage = previousStage; depth = previousDepth }
}

export function measureRenderStage<T>(stage: RenderStage, run: () => T): T {
  const observe = observer
  if (!observe) return run()
  return renderStageScope(stage, observe, () => run())
}

/** Close the actual measured phase before consuming its continuation while
 * retaining the producer's surrounding synchronous execution scopes. */
export function withRenderStageContinuation<T>(stage: RenderStage, run: (close: () => void) => T): T {
  const observe = observer
  if (!observe) return run(() => {})
  return renderStageScope(stage, observe, run)
}

function renderStageScope<T>(stage: RenderStage, observe: (sample: RenderStageSample) => void, run: (close: () => void) => T): T {
  const parent = activeStage, currentDepth = depth
  activeStage = stage
  depth++
  const start = performance.now()
  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    const ms = performance.now() - start
    activeStage = parent
    depth = currentDepth
    observe(Object.freeze({ stage, ms, depth: currentDepth, ...(parent ? { parent } : {}) }))
  }
  try { return run(close) } finally { close() }
}
