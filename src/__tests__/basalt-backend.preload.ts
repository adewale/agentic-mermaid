// The unit run's graph-kit selection (render-options-snapshot.ts), loaded by
// fc-seed.preload.ts in every run:
//   default                  Basalt serves the ten graph-kit families, as in
//                            every shipped entry (Basalt plan decision 41).
//   AM_TEST_BACKEND=current  the current pipeline serves Flowchart and State
//                            (and Agentflow and Swimlane drawings), for
//                            comparing a failure with it. The other graph-kit
//                            families have only Basalt.
// A request Basalt declines takes the current pipeline, as do the families
// outside the graph kit. A scope a test opens itself (`withBasaltPublicSvg`, a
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

// The synchronous entries install Basalt when a test loads them. A test that
// renders through a lower module gets the same, loaded on first use so the
// preload adds no render modules to a test's graph. Loading
// basalt/graph-kit.ts installs the real family layouts, drawings and Scene
// adapter in place of these, and its staged writers after the one below, which
// declines.
const require = createRequire(import.meta.url), load = () => { require('../basalt/graph-kit.ts') }
for (const id of ['agentflow', 'architecture', 'block', 'c4', 'class', 'er', 'swimlane', 'usecase'] as const) {
  installBasaltFamily(id, {
    layout: ctx => { load(); return basaltFamily(id).layout(ctx) },
    draw: (marks, ctx) => { load(); return basaltFamily(id).draw!(marks, ctx) },
  })
}
if (process.env.AM_TEST_BACKEND === 'current') selectBasaltGraphKit('current')
else {
  installStagedGraphicalRenderer(() => { load(); return undefined })
  installStagedGraphLayout((request, source) => { load(); return stagedGraphLayout()!(request, source) }, basaltGraphKitSelected)
}
