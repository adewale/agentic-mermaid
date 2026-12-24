// The unit run's graph-kit selection (render-options-snapshot.ts), loaded by
// fc-seed.preload.ts in every run:
//   AM_TEST_BACKEND=default  (or unset) Basalt serves the families the shipped entries
//                            load (basalt/graph-kit.ts).
//   AM_TEST_BACKEND=basalt   Basalt serves those not cut over too
//                            (basalt/graph-kit-pending.ts; the unit-basalt job).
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
import { basaltGraphKitSelected, installStagedGraphicalRenderer, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { basaltFamily, installBasaltFamily } from '../basalt/families/installed.ts'
import { installStagedGraphLayout, stagedGraphLayout } from '../basalt/scene/selection.ts'

if (process.env.AM_TEST_BACKEND === 'current') selectBasaltGraphKit('current')
else {
  // The synchronous entries install Basalt when a test loads them. A test that
  // renders through a lower module gets the same, loaded on first use so the
  // preload adds no render modules to a test's graph. Loading
  // basalt/graph-kit.ts installs the real family layouts and Scene adapter in
  // place of these, and its staged writers after this one, which declines.
  const pending = process.env.AM_TEST_BACKEND === 'basalt', require = createRequire(import.meta.url)
  const load = () => { require('../basalt/graph-kit.ts'); if (pending) require('../basalt/graph-kit-pending.ts') }
  installStagedGraphicalRenderer(() => { load(); return undefined })
  installStagedGraphLayout((request, source) => { load(); return stagedGraphLayout()!(request, source) }, basaltGraphKitSelected)
  for (const id of ['agentflow', 'architecture', 'c4', 'class', 'usecase', 'swimlane', ...(pending ? ['er'] as const : [])] as const) {
    installBasaltFamily(id, { layout: ctx => { load(); return basaltFamily(id).layout(ctx) } })
  }
}
