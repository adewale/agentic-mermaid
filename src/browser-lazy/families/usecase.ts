import descriptorData from '../generated/descriptors/usecase.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { USECASE_SVG_HOOKS } from '../../svg-family-hooks/usecase.ts'
import '../../basalt/families/usecase/install.ts'

export default createBrowserFamilyDescriptor(descriptorData, USECASE_SVG_HOOKS)
