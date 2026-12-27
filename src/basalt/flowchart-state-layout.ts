// Basalt's Flowchart and State layout, and the drawing of its retained rows:
// the family hooks' only layout (decision 71). Every entry that loads the two
// hooks loads this with them through flowchart-state.ts: graph-kit, the
// preview worker and the lazy browser entry's family modules.
import { layoutRouteGraphFromContext } from './graph/resolved-candidate.ts'
import { drawRetainedRoute } from './graph/retained-drawing.ts'
import { installBasaltFamily } from './families/installed.ts'

installBasaltFamily('flowchart', { layout: context => layoutRouteGraphFromContext('flowchart', context), draw: drawRetainedRoute })
installBasaltFamily('state', { layout: context => layoutRouteGraphFromContext('state', context), draw: drawRetainedRoute })
