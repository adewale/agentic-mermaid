// Basalt's graph kit for the synchronous entries (src/index.ts through the
// complete family hooks, src/svg.ts): loading this module installs every
// Basalt producer the graph-kit switch (render-options-snapshot.ts) selects.
// The lazy browser entry never loads it; each lazy family fetches its own
// Basalt producer through its resolver (src/browser-lazy/families/*.ts).
import { installBasaltGraphKit } from '../render-options-snapshot.ts'
import { installBasaltClassKit } from '../svg-family-hooks/class.ts'
import { renderStagedGraph } from './graph/public-staging.ts'
import { renderStagedSwimlane } from './families/swimlane/svg.ts'
import * as basaltClass from './families/class/index.ts'

installBasaltGraphKit([renderStagedGraph, renderStagedSwimlane])
installBasaltClassKit(basaltClass)
