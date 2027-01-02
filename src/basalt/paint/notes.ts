// Basalt's attached State note paint: the dashed leader to its target, the
// folded note outline and its text, inside the note's semantic wrapper. The
// note outline kernel is called on Basalt's own note rows; nothing here reads
// a positioned graph or the old note painter.
import { noteOutline } from '../../note-outline.ts'
import type { GraphStateNoteDrawingFactory, GraphStateNoteLeaderRecipe } from '../../scene/drawing.ts'
import type { ConnectorSourceFields } from '../../scene/marks.ts'
import { STROKE_WIDTHS, type ResolvedRenderStyle } from '../../styles.ts'
import type { Point } from '../../types.ts'
import type { BasaltMarks } from './marks.ts'
import { groupFieldProgram } from './nodes.ts'

/** The leader's connector fields: dashed, from the note's target to the note. */
export function noteLeaderFields<G>(recipe: GraphStateNoteLeaderRecipe, geometry: G): ConnectorSourceFields<G> {
  return {
    id: recipe.id, role: 'edge', geometry, lineStyle: 'dashed', paint: recipe.paint,
    endpoints: { from: recipe.from, to: recipe.to, start: { owner: { id: recipe.from, role: recipe.targetRole } }, end: { owner: { id: recipe.to, role: 'note' } } },
    attributes: { className: 'state-note-connector' },
  }
}

/** Paint one attached note: its leader when the layout drew one, its folded
 * outline and its prepared text at the note's text anchor. */
export function paintStateNote<T>(marks: BasaltMarks<T>, notes: GraphStateNoteDrawingFactory<T, number>, reference: number, style: ResolvedRenderStyle, leader: { points: Point[]; role: 'node' | 'group' } | undefined): T {
  const note = notes.metadata(reference), { x, y, width, height } = notes.frame(reference)
  const fill = style.groupHeaderFillColor ?? 'var(--_group-hdr)', stroke = style.groupBorderColor ?? 'var(--_node-stroke)'
  // Basalt's note rows always carry their prepared text block.
  const block = note.textBlock!, id = `state-note:${note.id}`, children: Array<{ indent: number; node: T }> = []
  if (leader) children.push({ indent: 2, node: notes.leader(marks, reference, { id: `${id}:connector`, from: note.target, to: id, targetRole: leader.role, points: leader.points, paint: { stroke, strokeWidth: String(STROKE_WIDTHS.innerBox), strokeDasharray: '4 3' } }) })
  children.push({ indent: 2, node: notes.shape(marks, reference, { id: `${id}:rect`, role: 'note', geometry: { kind: 'polygon', points: noteOutline(x, y, width, height) }, paint: { fill, stroke, strokeWidth: String(STROKE_WIDTHS.innerBox) } }) })
  const anchor = notes.anchor(reference)
  children.push({ indent: 2, node: notes.text(marks, reference, { id: `${id}:text`, role: 'label', text: block.text, block, x: anchor.x, y: anchor.y, fontSize: style.edgeLabelFontSize, anchor: 'middle', paint: { fill: style.edgeTextColor ?? 'var(--_text-sec)' } }) })
  return marks.graphStateNoteGroup({ id, publicId: note.id, target: note.target, side: note.side, children }, groupFieldProgram(id, 'note', { id: note.id, role: 'note', classNames: ['state-note'] }))
}
