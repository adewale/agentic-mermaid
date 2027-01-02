import type { DrawingDocument, DrawingFactory } from '../scene/drawing.ts'
import type { SceneDoc, SceneNode } from '../scene/ir.ts'
import type { DiagramColors } from '../theme.ts'
import { buildStyleBlock, buildShadowDefs, svgOpenTag } from '../theme.ts'
import * as marks from '../scene/marks.ts'

/** Common typed Scene shell; family placement and owned artwork stay local. */
export function sceneDocument(family: string, size: { width: number; height: number }, colors: DiagramColors, transparent: boolean, parts: SceneNode[]): SceneDoc {
  return drawingDocument(marks.writtenMarks, family, size, colors, transparent, [drawingDocumentOpen(marks.writtenMarks, size, colors, transparent), ...parts])
}

/** The common document opening. A family draws it before its marks: its
 * stylesheet defines the colours they are written with (direct-drawing.ts). */
export function drawingDocumentOpen<T>(marks: DrawingFactory<T>, size: { width: number; height: number }, colors: DiagramColors, transparent: boolean): T {
  const font = colors.font ?? 'Inter'
  const recipe = { id: 'prelude', width: size.width, height: size.height, colors, transparent, font, hasMonoFont: false }
  if (marks.commonDocumentOpen) return marks.commonDocumentOpen(recipe)
  const shadow = buildShadowDefs(colors)
  return marks.documentOpen(recipe, `${svgOpenTag(size.width, size.height, colors, transparent)}\n${buildStyleBlock(font, false, colors.shadow, colors.embedFontImport)}${shadow ? `\n<defs>${shadow}</defs>` : ''}`)
}

/** `parts` begin with the drawingDocumentOpen opening. */
export function drawingDocument<T>(marks: DrawingFactory<T>, family: string, size: { width: number; height: number }, colors: DiagramColors, transparent: boolean, parts: T[]): DrawingDocument<T> {
  return {
    family,
    width: size.width,
    height: size.height,
    colors,
    transparent,
    parts: [...parts, marks.documentClose()],
  }
}
