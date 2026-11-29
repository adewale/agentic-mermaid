// Both package entries share the synchronous family registry. Terminal receipts
// can consult the default Scene geometry without enrolling the sketch painters.
import './agent/families.ts'
import './scene/default-backend.ts'

export { AsciiWidthError, renderMermaidASCII, renderMermaidASCIIWithReceipt } from './ascii/index.ts'
export type { AsciiRenderOptions, AsciiWidthErrorReason, RenderedAscii } from './ascii/index.ts'
export type { RenderRequestReceipt } from './render-contract.ts'
