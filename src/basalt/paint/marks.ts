import type { DrawingFactory } from '../../scene/drawing.ts'

/** A mark or marker no graph paint program draws. */
export function refuse(): never { throw new TypeError('Unsupported graph connector or marker presentation') }

/** The writer's drawing factory. Basalt's writer implements every typed graph
 * call, so paint programs call them directly; the untyped fallbacks the old
 * painters keep for other consumers are never reached. */
export type BasaltMarks<T> = DrawingFactory<T> & Required<Pick<DrawingFactory<T>,
  'graphDocumentOpen' | 'graphMarkerDefinitions' | 'graphSubgraphGroup' | 'graphHeaderBand' | 'graphNodeGroup' | 'graphStateNoteGroup' | 'graphEdgeLabelGroup' | 'graphConnector'>>
