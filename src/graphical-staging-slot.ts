// Preserve private source imports and function identities; storage and bodies
// share the existing initial-loader leaf rather than requiring another chunk.
export { stagedGraphicalRenderer, captureGraphicalSelection, bindCapturedGraphicalRenderer, withStagedGraphicalRenderer, withBasaltAsyncPublicSvg } from './render-options-snapshot.ts'
export type { StagedGraphicalRenderer, FamilyStagedGraphicalResolver, CapturedGraphicalSelection } from './render-options-snapshot.ts'
