// Basalt run of the unit suites (`bun run test:basalt`, or AM_TEST_BACKEND=basalt
// with any `bun test` command). fc-seed.preload.ts loads this module only in
// that run; the default suite never selects Basalt.
//
// Every synchronous or lazy SVG render that has no private selection of its
// own gets the staged Basalt renderer, and every positioned consumer (PNG,
// `layoutSafety: 'strict'`, Scene, verify) Basalt's Scene adapter, exactly as
// `withBasaltPublicSvg` would give them. Basalt itself decides eligibility
// (src/graphical-staging-policy.ts, `basaltServesGraphLayout`): a request it
// declines takes the current pipeline, as do families Basalt does not draw
// and ASCII. A scope a test opens itself (`withBasaltPublicSvg`, a probe
// renderer, the async native selection) still wins.
//
// A process a test spawns selects Basalt too when it loads fc-seed.preload.ts;
// other child processes (the CLI, MCP servers, examples) keep the default path
// and run without Scene cross-checks.
import { mock } from 'bun:test'
import { createRequire } from 'node:module'
import * as selection from '../render-options-snapshot.ts'
import type { StagedGraphicalRenderer } from '../render-options-snapshot.ts'
import * as layoutSelection from '../basalt/scene/selection.ts'
import type { StagedGraphLayout } from '../basalt/scene/selection.ts'

const require = createRequire(import.meta.url)
const scopedRenderer = selection.stagedGraphicalRenderer
const scopedSelection = selection.captureGraphicalSelection

// Loaded on first use, so the preload adds no render modules to a test's graph.
let staged: StagedGraphicalRenderer | undefined
const basalt: StagedGraphicalRenderer = (request, diagnostics) => {
  staged ??= (require('../basalt/graph/public-staging.ts') as typeof import('../basalt/graph/public-staging.ts')).renderStagedGraph
  return staged(request, diagnostics)
}

const scopedLayout = layoutSelection.stagedGraphLayout
let adapter: typeof import('../basalt/scene/layout.ts') | undefined
const basaltLayout: StagedGraphLayout = (request, source) => {
  adapter ??= require('../basalt/scene/layout.ts') as typeof import('../basalt/scene/layout.ts')
  return adapter.basaltServesGraphLayout(request, source) ? adapter.basaltGraphFinalSource(request) : undefined
}

mock.module('../basalt/scene/selection.ts', () => ({
  ...layoutSelection,
  stagedGraphLayout: () => scopedLayout() ?? basaltLayout,
}))

mock.module('../render-options-snapshot.ts', () => ({
  ...selection,
  stagedGraphicalRenderer: () => scopedRenderer() ?? basalt,
  captureGraphicalSelection: () => {
    const captured = scopedSelection()
    return captured.render === null && captured.resolveAsync === undefined ? { render: basalt, resolveAsync: undefined } : captured
  },
}))
