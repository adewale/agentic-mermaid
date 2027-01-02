import descriptorData from '../generated/descriptors/block.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { BLOCK_SVG_HOOKS } from '../../svg-family-hooks/block.ts'
import '../../basalt/families/block/install.ts'

export default createBrowserFamilyDescriptor(descriptorData, BLOCK_SVG_HOOKS)
