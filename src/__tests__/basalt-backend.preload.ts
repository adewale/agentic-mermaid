// Basalt run of the unit suites (`bun run test:basalt`, or AM_TEST_BACKEND=basalt
// with any `bun test` command). fc-seed.preload.ts loads this module only in
// that run; the default suite never selects Basalt.
//
// Every synchronous or lazy SVG render that has no private selection of its
// own gets the staged Basalt renderer, exactly as `withBasaltPublicSvg` would
// give it. Basalt itself decides eligibility (src/graphical-staging-policy.ts):
// a request it declines takes the current pipeline, as do families Basalt does
// not draw, PNG, ASCII, verify and `layoutSafety: 'strict'`. A scope a test
// opens itself (`withBasaltPublicSvg`, a probe renderer, the async native
// selection) still wins.
//
// A process a test spawns selects Basalt too when it loads fc-seed.preload.ts;
// other child processes (the CLI, MCP servers, examples) keep the default path
// and run without Scene cross-checks.
import { mock } from 'bun:test'
import { createRequire } from 'node:module'
import * as selection from '../render-options-snapshot.ts'
import type { StagedGraphicalRenderer } from '../render-options-snapshot.ts'

const require = createRequire(import.meta.url)
const scopedRenderer = selection.stagedGraphicalRenderer
const scopedSelection = selection.captureGraphicalSelection

// Loaded on first use, so the preload adds no render modules to a test's graph.
let staged: StagedGraphicalRenderer | undefined
const basalt: StagedGraphicalRenderer = (request, diagnostics) => {
  staged ??= (require('../basalt/graph/public-staging.ts') as typeof import('../basalt/graph/public-staging.ts')).renderStagedGraph
  return staged(request, diagnostics)
}

mock.module('../render-options-snapshot.ts', () => ({
  ...selection,
  stagedGraphicalRenderer: () => scopedRenderer() ?? basalt,
  captureGraphicalSelection: () => {
    const captured = scopedSelection()
    return captured.render === null && captured.resolveAsync === undefined ? { render: basalt, resolveAsync: undefined } : captured
  },
}))
