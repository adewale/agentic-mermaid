// Loaded before an entry: the old Flowchart and State layout hooks throw, so
// any request of those families the entry does not give to Basalt fails. The
// family descriptors copy the hook tables when an entry installs them, which
// is why this must run first. It loads no Basalt module.
import { FLOWCHART_SVG_HOOKS } from '../../../svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS } from '../../../svg-family-hooks/state.ts'

for (const hooks of [FLOWCHART_SVG_HOOKS, STATE_SVG_HOOKS]) {
  Object.assign(hooks, { layout: () => { throw new Error('the old Flowchart/State layout ran') } })
}
