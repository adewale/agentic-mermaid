import descriptorData from '../generated/descriptors/flowchart.ts'
import { createBrowserFamilyDescriptor, basaltOnlyHooks } from '../family.ts'
import { FLOWCHART_BASALT_HOOKS } from '../../svg-family-hooks/flowchart-basalt.ts'

export default createBrowserFamilyDescriptor(descriptorData, basaltOnlyHooks(FLOWCHART_BASALT_HOOKS))
