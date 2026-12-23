// ER on Basalt as the family hooks reach it (svg-family-hooks/er.ts). The lazy
// browser build swaps this module for kit.lazy.ts, so the ER chunk fetches
// Basalt's ER stages only when a diagram is drawn.
export { basaltErLayout, retainedErDrawing } from './index.ts'
