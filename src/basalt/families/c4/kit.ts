// C4 on Basalt as the family hooks reach it (svg-family-hooks/c4.ts). The
// lazy browser build swaps this module for kit.lazy.ts, so the C4 chunk
// fetches Basalt's C4 stages only when a diagram is drawn.
export { layoutC4OnBasalt } from './layout.ts'
export { drawC4OnBasalt } from './paint.ts'
