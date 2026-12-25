import { layoutErModel } from '../../basalt/families/er/index.ts'
import { erModel } from '../../basalt/families/er/model.ts'
import { positionedErView } from '../../basalt/families/er/positioned.ts'
import type { ErDiagram, PositionedErDiagram } from '../../er/types.ts'
import type { InternalStyleFace } from '../../scene/style-registry.ts'
import type { RenderOptions } from '../../types.ts'

/** The ER layout of a parsed or built model, as the family's hook lays out an admitted one. */
export function layoutEr(diagram: ErDiagram, options: RenderOptions = {}, styleFace?: Readonly<InternalStyleFace>): PositionedErDiagram {
  return positionedErView(layoutErModel(erModel(diagram, options, '', styleFace)))
}
