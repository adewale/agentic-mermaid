import descriptorData from '../generated/descriptors/class.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { CLASS_SVG_HOOKS } from '../../svg-family-hooks/class.ts'
import '../../basalt/families/class/install.ts'

export default createBrowserFamilyDescriptor(descriptorData, CLASS_SVG_HOOKS)
