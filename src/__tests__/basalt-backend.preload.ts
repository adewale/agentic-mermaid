// The unit run's graph-kit selection (render-options-snapshot.ts), loaded by
// fc-seed.preload.ts in every run:
//   default                  Basalt serves Flowchart and State, as in every
//                            shipped entry since the cutover (Basalt plan
//                            decision 26, W4.1).
//   AM_TEST_BACKEND=basalt   Basalt serves the whole graph kit ('kit'): the
//                            eight families that have not cut over too
//                            (`bun run test:basalt`, the unit-basalt job).
//   AM_TEST_BACKEND=current  the current pipeline serves every family, for
//                            comparing a failure with it.
// A request Basalt declines takes the current pipeline, as do the other
// families and ASCII. A scope a test opens itself (`withBasaltPublicSvg`, a
// probe renderer, the async native selection) still wins, and `onOriginalPath`
// selects the current pipeline.
//
// A process a test spawns makes the same selection when it loads
// fc-seed.preload.ts; other child processes (the CLI, MCP servers, examples)
// make the shipped default.
import { createRequire } from 'node:module'
import { basaltGraphKitSelection, installBasaltFlowchartState, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { installStagedGraphLayout } from '../basalt/scene/selection.ts'

const require = createRequire(import.meta.url)
const backend = process.env.AM_TEST_BACKEND

if (backend === 'current') selectBasaltGraphKit('current')
else if (backend === 'basalt') {
  // No shipped entry loads the other families' kits, so this run installs
  // them before selecting them.
  require('../basalt/graph-kit.ts')
  selectBasaltGraphKit('kit')
} else {
  // The synchronous entries install Basalt when a test loads them. A test that
  // renders through a lower module gets the same renderer and Scene adapter,
  // loaded on first use so the preload adds no render modules to a test's
  // graph. Loading basalt/flowchart-state.ts installs the real ones in place
  // of these.
  const load = () => { require('../basalt/flowchart-state.ts') }
  installBasaltFlowchartState((request, diagnostics) => {
    load()
    return (require('../basalt/graph/public-staging.ts') as typeof import('../basalt/graph/public-staging.ts')).renderStagedGraph(request, diagnostics)
  })
  installStagedGraphLayout((request, source) => {
    load()
    const adapter = require('../basalt/scene/layout.ts') as typeof import('../basalt/scene/layout.ts')
    return adapter.basaltServesGraphLayout(request, source) ? adapter.basaltGraphFinalSource(request) : undefined
  }, () => basaltGraphKitSelection() !== 'current')
}
