// argv: optionally 'browser' and the experiment setting a browser host
// declares on globalThis before the renderer loads.
console.error('startup: entered child', JSON.stringify({ pid: process.pid, bunWorker: process.env.BUN_TEST_WORKER_ID, jestWorker: process.env.JEST_WORKER_ID }))
if (process.argv[2] === 'browser') (globalThis as { AGENTIC_MERMAID_EXPERIMENTS?: string }).AGENTIC_MERMAID_EXPERIMENTS = process.argv[3]
const { renderMermaidSVG } = await import('../../../index.ts')
const { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } = await import('../../../experimental-performance.ts')
const { clearElkLayoutCache } = await import('../../../elk-instance.ts')
const { withRenderStageObserver } = await import('../../../render-stages.ts')
const { layoutGraphSync } = await import('../../../layout-engine.ts')
const { parseMermaid } = await import('../../../parser.ts')
console.error('startup: imports complete')
const source = 'flowchart LR\nStartupA[First] -- message --> StartupB[Second]'
const first = renderMermaidSVG(source)
console.error('startup: first render complete')
clearElkLayoutCache()
let elkCalls = 0
const second = withRenderStageObserver(sample => { if (sample.stage === 'elk') elkCalls++ }, () => renderMermaidSVG(source))
const graph = layoutGraphSync(parseMermaid('flowchart LR\nRoot --> Child'))
console.error('startup: rendering and layout complete')
console.log(JSON.stringify({ flags: PERFORMANCE_EXPERIMENTS.filter(performanceExperimentEnabled),
  equal: first === second, bytes: Buffer.byteLength(second), elkCalls, strategy: graph.certification!.strategy }))
