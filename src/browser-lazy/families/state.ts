import descriptorData from '../generated/descriptors/state.ts'
import { createBrowserFamilyDescriptor, basaltOnlyHooks } from '../family.ts'
import { STATE_BASALT_HOOKS } from '../../svg-family-hooks/state-basalt.ts'

// Source normalization reads a stateDiagram's comments and block notes with
// the State scanner; the lazy build loads it from here (source-comments.lazy.ts).
export { scanStateComments } from '../../state/comment.ts'

export default createBrowserFamilyDescriptor(descriptorData, basaltOnlyHooks(STATE_BASALT_HOOKS))
