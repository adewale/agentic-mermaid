// Architecture on Basalt as the family hooks reach it (svg-family-hooks/architecture.ts). The
// lazy browser build swaps this module for kit.lazy.ts, so the Architecture chunk
// fetches Basalt's Architecture stages only when a diagram is drawn.
export { layoutArchitectureOnBasalt } from './layout.ts'
export { drawArchitectureOnBasalt } from './paint.ts'
