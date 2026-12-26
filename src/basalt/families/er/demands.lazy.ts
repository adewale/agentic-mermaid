import type { ErDiagram } from '../../../er/types.ts'
import { demandErArches } from './arches.lazy.ts'
import { demandErFrames } from './frames.lazy.ts'

// The lazy browser build's stand-in for ./demands.ts. Whether a diagram's
// routes need ./detours.ts is known only after placement.
export function demandErModules(diagram: ErDiagram): void {
  if (diagram.groups.length > 0) demandErFrames()
  if (diagram.relationships.some(rel => rel.entity1 === rel.entity2)) demandErArches()
}
