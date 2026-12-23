// Basalt in every unit test (loaded by fc-seed.preload.ts). The graph-kit
// switch (render-options-snapshot.ts) is on, and the synchronous entries
// install Basalt when a test loads them (basalt/graph-kit.ts). A test that
// renders through a lower module gets the same producers and the same Scene
// adapter, loaded on first use so the preload adds no render modules to a
// test's graph. A scope a test opens itself (a probe renderer, the async
// native selection) still wins, and `onOriginalPath` turns the switch off.
import { createRequire } from 'node:module'
import { installBasaltGraphKit, stagedGraphicalRenderer, type StagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { installGraphKitLayout, stagedGraphLayout, type StagedGraphLayout } from '../basalt/scene/selection.ts'

const require = createRequire(import.meta.url)

// Each placeholder loads the kit, which installs the real producers in its place.
function loadGraphKit(): void { require('../basalt/graph-kit.ts') }

const renderer: StagedGraphicalRenderer = (request, diagnostics) => {
  loadGraphKit()
  const installed = stagedGraphicalRenderer()
  return installed === renderer ? undefined : installed?.(request, diagnostics)
}
installBasaltGraphKit([renderer])
const layout: StagedGraphLayout = (request, source) => {
  loadGraphKit()
  const installed = stagedGraphLayout()
  return installed === layout ? undefined : installed?.(request, source)
}
installGraphKitLayout(layout)
