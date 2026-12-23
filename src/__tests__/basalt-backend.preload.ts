// Basalt run of the unit suites (`bun run test:basalt`, or AM_TEST_BACKEND=basalt
// with any `bun test` command). fc-seed.preload.ts loads this module only in
// that run; the default suite never selects Basalt.
//
// It turns the graph-kit switch on (render-options-snapshot.ts), as the
// cutover will: Basalt serves every Flowchart, State, Swimlane and Class
// request it accepts, through every public entry (a default-look PNG
// rasterises the SVG Basalt writes), and every positioned consumer (sketch
// looks, `layoutSafety: 'strict'`, Scene, verify) of a Flowchart or State
// request Basalt's Scene adapter accepts. A request it declines takes
// the current pipeline, as do the other families and ASCII. A scope a test
// opens itself (`withBasaltPublicSvg`, a probe renderer, the async native
// selection) still wins, and `onOriginalPath` turns the switch off.
//
// A process a test spawns selects Basalt too when it loads fc-seed.preload.ts;
// other child processes (the CLI, MCP servers, examples) keep the default path
// and run without Scene cross-checks.
import { mock } from 'bun:test'
import { createRequire } from 'node:module'
import { basaltGraphKitSelected, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import * as layoutSelection from '../basalt/scene/selection.ts'
import type { StagedGraphLayout } from '../basalt/scene/selection.ts'

const require = createRequire(import.meta.url)

// No shipped entry loads Basalt while the switch is off (review R7-2), so the
// Basalt run installs the graph kit itself before turning the switch on.
require('../basalt/graph-kit.ts')
selectBasaltGraphKit(true)

// The positioning seam's selection has no installed default yet (the cutover
// patch for src/basalt/scene/selection.ts adds one), so this run supplies the
// Scene adapter behind the same switch.
const scopedLayout = layoutSelection.stagedGraphLayout
let adapter: typeof import('../basalt/scene/layout.ts') | undefined
const basaltLayout: StagedGraphLayout = (request, source) => {
  adapter ??= require('../basalt/scene/layout.ts') as typeof import('../basalt/scene/layout.ts')
  return adapter.basaltServesGraphLayout(request, source) ? adapter.basaltGraphFinalSource(request) : undefined
}

mock.module('../basalt/scene/selection.ts', () => ({
  ...layoutSelection,
  stagedGraphLayout: () => scopedLayout() ?? (basaltGraphKitSelected() ? basaltLayout : undefined),
}))
