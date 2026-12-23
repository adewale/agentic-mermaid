// Basalt run of the unit suites (`bun run test:basalt`, or AM_TEST_BACKEND=basalt
// with any `bun test` command). fc-seed.preload.ts loads this module only in
// that run; the default suite never selects Basalt.
//
// It turns the graph-kit switch on (render-options-snapshot.ts), as the
// cutover will: Basalt serves every Flowchart, State, Swimlane and Class
// request it accepts, through every public entry. A request it declines takes
// the current pipeline, as do the other families. A scope a test opens itself
// (`withBasaltPublicSvg`, a probe renderer, the async native selection) still
// wins.
//
// A process a test spawns selects Basalt too when it loads fc-seed.preload.ts;
// other child processes (the CLI, MCP servers, examples) keep the default path
// and run without Scene cross-checks.
import { createRequire } from 'node:module'
import { installBasaltGraphKit, selectBasaltGraphKit, type StagedGraphicalRenderer } from '../render-options-snapshot.ts'

const require = createRequire(import.meta.url)

// The synchronous entries install Basalt when a test loads them. A test that
// renders through a lower module gets the same producers, loaded on first use
// so the preload adds no render modules to a test's graph.
let loaded: StagedGraphicalRenderer | undefined
installBasaltGraphKit([(request, diagnostics) => {
  if (!loaded) {
    require('../basalt/graph-kit.ts')
    loaded = (require('../render-options-snapshot.ts') as typeof import('../render-options-snapshot.ts')).stagedGraphicalRenderer()
  }
  return loaded?.(request, diagnostics)
}])
selectBasaltGraphKit(true)
