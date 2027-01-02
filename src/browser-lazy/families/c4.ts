import descriptorData from '../generated/descriptors/c4.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { C4_SVG_HOOKS } from '../../svg-family-hooks/c4.ts'
import '../../basalt/families/c4/install.ts'

export default createBrowserFamilyDescriptor(descriptorData, C4_SVG_HOOKS)
