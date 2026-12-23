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
import { installBasaltArchitectureKit } from '../svg-family-hooks/architecture.ts'
import { installBasaltC4Kit } from '../svg-family-hooks/c4.ts'
import { renderStagedGraph } from './graph/public-staging.ts'
import { renderStagedSwimlane } from './families/swimlane/svg.ts'
import { renderStagedAgentflow } from './families/agentflow/svg.ts'
import { renderStagedUsecase } from './families/usecase/svg.ts'
import { renderStagedBlock } from './families/block/svg.ts'
import * as basaltClass from './families/class/index.ts'
import * as basaltEr from './families/er/index.ts'
import { layoutArchitectureOnBasalt } from './families/architecture/layout.ts'
import { drawArchitectureOnBasalt } from './families/architecture/paint.ts'
import { layoutC4OnBasalt } from './families/c4/layout.ts'
import { drawC4OnBasalt } from './families/c4/paint.ts'

// Staged SVG producers: each declines a request of another family.
installBasaltGraphKit([renderStagedGraph, renderStagedSwimlane, renderStagedAgentflow, renderStagedUsecase, renderStagedBlock])
// The Scene adapter for positioned Flowchart and State consumers (PNG, sketch
// looks, strict, Scene, verify, layout JSON).
installGraphKitLayout((request, source) => basaltGraphKitSelected() && basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined)
// Hook-level kits: they serve every output of their family (SVG, PNG, Scene, layout).
installBasaltClassKit(basaltClass)
installBasaltErKit(basaltEr)
installBasaltArchitectureKit(layoutArchitectureOnBasalt, drawArchitectureOnBasalt)
installBasaltC4Kit(layoutC4OnBasalt, drawC4OnBasalt)
