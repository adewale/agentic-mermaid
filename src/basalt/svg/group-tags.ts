// The opening tags of a graph drawing's groups, each spelled once for the SVG
// writer and for the Scene marks. The writer closes a tag with the group's
// drawn role; a Scene group is given its role when it is serialized. A Scene
// spells with `sceneAttribute`: its identities keep the authored text, which
// the public writer makes XML-carriable when it writes them.
import type { GraphEdgeLabelGroupRecipe, GraphNodeGroupRecipe, GraphStateNoteGroupRecipe, GraphSubgraphGroupRecipe } from '../../scene/drawing.ts'
import type { SceneRole } from '../../scene/ir.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import type { FlowchartImageFrame } from '../../types.ts'
import { attribute as written, type AttributeSpeller } from './written-attributes.ts'

export function nodeGroupTag(r: Pick<GraphNodeGroupRecipe<unknown>, 'className' | 'publicId' | 'label' | 'shape' | 'semanticShape' | 'href' | 'floatingNoteId'>, role?: SceneRole, attribute: AttributeSpeller = written): string {
  return `<g${attribute('class', r.className) + attribute('data-id', r.publicId) + attribute('data-label', sanitizeDisplayLines(r.label)) + attribute('data-shape', r.shape) + attribute('data-semantic-shape', r.semanticShape || undefined)
    + (r.href ? attribute('data-href', r.href) + attribute('role', 'link') + attribute('tabindex', 0) : '') + attribute('data-floating-note-id', r.floatingNoteId) + attribute('data-role', role)}>`
}
export function subgraphGroupTag(r: Pick<GraphSubgraphGroupRecipe<unknown>, 'kind' | 'publicId' | 'label' | 'parentId'>, role?: SceneRole, attribute: AttributeSpeller = written): string {
  return `<g${attribute('class', r.kind) + attribute('data-id', r.publicId) + (r.kind === 'subgraph' ? attribute('data-region', 'subgraph') + attribute('data-label', sanitizeDisplayLines(r.label!)) : '') + attribute('data-parent-id', r.parentId || undefined) + attribute('data-role', role)}>`
}
export function stateNoteGroupTag(r: Pick<GraphStateNoteGroupRecipe<unknown>, 'publicId' | 'target' | 'side'>, role?: SceneRole, attribute: AttributeSpeller = written): string {
  return `<g${attribute('class', 'state-note') + attribute('data-id', r.publicId) + attribute('data-target', r.target) + attribute('data-side', r.side) + attribute('data-role', role)}>`
}
export function edgeLabelGroupTag(r: Pick<GraphEdgeLabelGroupRecipe<unknown>, 'from' | 'to' | 'label'>, attribute: AttributeSpeller = written): string {
  return `<g${attribute('class', 'edge-label') + attribute('data-from', r.from) + attribute('data-to', r.to) + attribute('data-label', sanitizeDisplayLines(r.label))}>`
}
export function imageGroupTag(source: string, frame: FlowchartImageFrame, attribute: AttributeSpeller = written): string {
  return `<g${attribute('class', 'flowchart-image-placeholder') + attribute('data-image-src', source) + attribute('data-image-width', String(frame.width)) + attribute('data-image-height', String(frame.height)) + attribute('data-image-pos', frame.pos) + attribute('data-image-constraint', frame.constraint)}>`
}
/** The group that places and scales an icon's glyphs, by numbers spelled by its caller's own rules. */
export function iconGroupTag(icon: string, x: number, y: number, scale: number, attribute: AttributeSpeller = written): string {
  return `<g${attribute('class', 'flowchart-icon') + attribute('data-icon', icon) + attribute('transform', `translate(${x} ${y}) scale(${scale})`)}>`
}
