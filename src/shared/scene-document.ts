import type { DrawingDocument, DrawingFactory } from '../scene/drawing.ts'
import type { SceneDoc, SceneNode } from '../scene/ir.ts'
import type { DiagramColors } from '../theme.ts'
import { buildStyleBlock, buildShadowDefs, svgOpenTag } from '../theme.ts'
import * as marks from '../scene/marks.ts'

/** Common typed Scene shell; family placement and owned artwork stay local. */
export function sceneDocument(family: string, size: { width: number; height: number }, colors: DiagramColors, transparent: boolean, parts: SceneNode[]): SceneDoc {
  return drawingDocument(marks.writtenMarks, family, size, colors, transparent, parts)
}

export function drawingDocument<T>(marks: DrawingFactory<T>, family: string, size: { width: number; height: number }, colors: DiagramColors, transparent: boolean, parts: T[]): DrawingDocument<T> {
  const font = colors.font ?? 'Inter'
  const recipe = { id: 'prelude', width: size.width, height: size.height, colors, transparent, font, hasMonoFont: false }
  let open: T
  if (marks.commonDocumentOpen) open = marks.commonDocumentOpen(recipe)
  else {
    const shadow = buildShadowDefs(colors)
    open = marks.documentOpen(recipe, `${svgOpenTag(size.width, size.height, colors, transparent)}\n${buildStyleBlock(font, false, colors.shadow, colors.embedFontImport)}${shadow ? `\n<defs>${shadow}</defs>` : ''}`)
  }
  return {
    family,
    width: size.width,
    height: size.height,
    colors,
    transparent,
    parts: [
      open,
      ...parts,
      marks.documentClose(),
    ],
  }
}
