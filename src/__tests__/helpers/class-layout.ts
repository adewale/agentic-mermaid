import { retainedClassLayout } from '../../basalt/families/class/index.ts'
import { classModel } from '../../basalt/families/class/model.ts'
import type { ClassDiagram, PositionedClassDiagram } from '../../class/types.ts'
import type { InternalStyleFace } from '../../scene/style-registry.ts'
import type { RenderOptions } from '../../types.ts'

/** The Class family's layout of a parsed diagram, for a test that edits the
 * diagram or holds no request. */
export function layoutClass(diagram: ClassDiagram, options: RenderOptions = {}, styleFace?: InternalStyleFace, paintBackendId?: string): PositionedClassDiagram {
  return retainedClassLayout(classModel(diagram, options, '', styleFace, paintBackendId))
}
