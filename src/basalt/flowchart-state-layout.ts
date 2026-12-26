// Basalt's Flowchart and State layout, and the drawing of its retained rows:
// the family hooks' only layout (decision 71). Every entry that loads the two
// hooks loads this with them: graph-kit and the preview worker through
// flowchart-state.ts; the lazy browser entry's family modules load a stand-in
// (flowchart-state-layout.lazy.ts) that fetches it.
import { layoutRouteGraphFromContext } from './graph/resolved-candidate.ts'
import { drawRetainedRoute } from './graph/retained-drawing.ts'
import { installBasaltFamily } from './families/installed.ts'

installBasaltFamily('flowchart', { layout: context => layoutRouteGraphFromContext('flowchart', context), draw: drawRetainedRoute })
installBasaltFamily('state', { layout: context => layoutRouteGraphFromContext('state', context), draw: drawRetainedRoute })
