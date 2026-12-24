// Basalt's whole graph kit: Flowchart and State (basalt/flowchart-state.ts,
// which the synchronous entries load) and the eight families that have not
// cut over, which serve only while the graph-kit switch
// (render-options-snapshot.ts) selects 'kit'. No shipped entry loads this
// module: the Basalt unit run's preload and the kit oracle do. The lazy
// browser entry fetches each family's Basalt producer through its resolver
// (src/browser-lazy/families/*.ts).
import './flowchart-state.ts'
import { installBasaltGraphKit } from '../render-options-snapshot.ts'
import { installBasaltClassKit } from '../svg-family-hooks/class.ts'
import { installBasaltErKit } from '../svg-family-hooks/er.ts'
import { installBasaltArchitectureKit } from '../svg-family-hooks/architecture.ts'
import { installBasaltC4Kit } from '../svg-family-hooks/c4.ts'
import { renderStagedSwimlane } from './families/swimlane/svg.ts'
import { renderStagedAgentflow } from './families/agentflow/svg.ts'
import { renderStagedUsecase } from './families/usecase/svg.ts'
import { renderStagedBlock } from './families/block/svg.ts'
import * as basaltClass from './families/class/index.ts'
import * as basaltEr from './families/er/index.ts'
import { installBasaltArchitecturePlacement } from '../ascii/architecture.ts'
import { layoutArchitectureOnBasalt, placeArchitectureOnBasalt } from './families/architecture/layout.ts'
import { drawArchitectureOnBasalt } from './families/architecture/paint.ts'
import { layoutC4OnBasalt } from './families/c4/layout.ts'
import { drawC4OnBasalt } from './families/c4/paint.ts'

// Staged SVG producers: each declines a request of another family.
installBasaltGraphKit([renderStagedSwimlane, renderStagedAgentflow, renderStagedUsecase, renderStagedBlock])
// Hook-level kits: they serve every output of their family (SVG, PNG, Scene, layout).
installBasaltClassKit(basaltClass)
installBasaltErKit(basaltEr)
installBasaltArchitectureKit(layoutArchitectureOnBasalt, drawArchitectureOnBasalt)
// The terminal projects Basalt's architecture placement alone, without routes.
installBasaltArchitecturePlacement(placeArchitectureOnBasalt)
installBasaltC4Kit(layoutC4OnBasalt, drawC4OnBasalt)
