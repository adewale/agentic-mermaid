// Basalt's graph kit for the synchronous entries (src/index.ts through the
// complete family hooks, src/svg.ts): loading this module installs every
// Basalt producer the graph-kit switch (render-options-snapshot.ts) selects.
// The lazy browser entry never loads it; each lazy family fetches its own
// Basalt producer through its resolver (src/browser-lazy/families/*.ts).
import { basaltGraphKitSelected, installBasaltGraphKit } from '../render-options-snapshot.ts'
import { installGraphKitLayout } from './scene/selection.ts'
import { basaltGraphFinalSource, basaltServesGraphLayout } from './scene/layout.ts'
import { installBasaltClassKit } from '../svg-family-hooks/class.ts'
import { installBasaltErKit } from '../svg-family-hooks/er.ts'
import { renderStagedGraph } from './graph/public-staging.ts'
import * as basaltClass from './families/class/index.ts'
import * as basaltEr from './families/er/index.ts'

// The staged Flowchart and State SVG producer. Swimlane, Agentflow, Use Case
// and Block have staged producers too (their private scopes select them), but
// no repeat-render cache yet, so the switch leaves their SVG on the original
// path (render-options-snapshot.ts).
installBasaltGraphKit([renderStagedGraph])
// The Scene adapter for positioned Flowchart and State consumers (PNG, sketch
// looks, strict, Scene, verify, layout JSON).
installGraphKitLayout((request, source) => basaltGraphKitSelected() && basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined)
// Hook-level kits: they serve every output of their family (SVG, PNG, Scene, layout).
installBasaltClassKit(basaltClass)
installBasaltErKit(basaltEr)
