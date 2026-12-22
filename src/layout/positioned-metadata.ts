// Authored metadata and root assembly of a finished positioned graph, in the
// original producer's field order. Source projections own every authored
// object they carry: immutable text may be shared, while mutable label
// wrappers remain the author's. Only graph producers load these; the finished
// graph's ownership record stays in positioned-values.ts, which every family's
// position cache reads.

import type { PositionedGraph, PositionedNode, PositionedGroup, MermaidNode, MermaidSubgraph, StateNoteSpec } from '../types.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { prepareDisplayText, type LabelContent } from '../shared/display-text.ts'

/** The positioned graph's own copy of an authored label reading. The wrapper
 * is the authored graph's; its display plan is immutable (a caller-built plan
 * is captured as an immutable copy), so freezing the copy freezes nothing the
 * authored graph owns. */
export function ownedLabelContent(content: LabelContent): LabelContent {
  return { ...content, prepared: prepareDisplayText(content.prepared) }
}


/** Authored node metadata around the legacy producer's four numeric fields.
 * The two parts preserve field insertion order without carrying geometry. */
export function graphNodeMetadata<Classes extends readonly string[] | undefined>(id: string, node: Pick<MermaidNode, 'label' | 'labelContent' | 'labelBlock' | 'shape' | 'borders' | 'floatingNoteId' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'iconForm' | 'href'>, inlineStyle: PositionedNode['inlineStyle'], classNames: Classes) {
  return {
    beforeGeometry: {
      id, label: node.label,
      ...(node.labelContent ? { labelContent: ownedLabelContent(node.labelContent) } : {}),
      ...(node.labelBlock ? { labelBlock: node.labelBlock } : {}),
      shape: node.shape,
      ...(node.borders !== undefined ? { borders: node.borders } : {}),
      ...(node.floatingNoteId !== undefined ? { floatingNoteId: node.floatingNoteId } : {}),
      ...(node.semanticShape !== undefined ? { semanticShape: node.semanticShape } : {}),
    },
    afterGeometry: {
      inlineStyle, classNames,
      ...(node.icon ? { icon: node.icon } : {}),
      ...(node.image ? { image: node.image } : {}),
      ...(node.imageFrame ? { imageFrame: node.imageFrame } : {}),
      ...(node.iconForm ? { iconForm: node.iconForm } : {}),
      ...(node.href ? { href: node.href } : {}),
    },
  }
}

/** Container metadata around its numeric frame and authored child roster. */
export function graphGroupMetadata(id: string, group: Pick<MermaidSubgraph, 'label' | 'labelContent' | 'headerMinHeight' | 'concurrencyRegion'> | undefined, labelBlock: PixelTextBlock | undefined, paint: PositionedGroup['inlineStyle']) {
  return {
    beforeGeometry: {
      id, label: group?.label ?? '',
      ...(labelBlock ? { labelBlock } : {}),
      ...(group?.labelContent ? { labelContent: ownedLabelContent(group.labelContent) } : {}),
    },
    afterGeometry: {
      ...(group?.headerMinHeight === undefined ? {} : { headerMinHeight: group.headerMinHeight }),
      ...(group?.concurrencyRegion ? { concurrencyRegion: true as const } : {}),
      ...(paint ? { inlineStyle: paint } : {}),
    },
  }
}

/** Final root assembly, in original source order. Only the compatibility
 * sink builds an object; the direct sink appends these fields to flat rows. */
export function assembledGraphFields<Value, Result>(read: {
  width(): Value; height(): Value; nodes(): Value; edges(): Value; groups(): Value
  noteCount(): number; notes(): Value
}, record: (fields: readonly (readonly [string, Value])[]) => Result): Result {
  const fields: Array<readonly [string, Value]> = [['width', read.width()], ['height', read.height()], ['nodes', read.nodes()], ['edges', read.edges()], ['groups', read.groups()]]
  if (read.noteCount() > 0) fields.push(['notes', read.notes()])
  return record(fields)
}

export const finalRecordFromEntries = Object.fromEntries
/** Original object compatibility sink; direct cache producers use flat rows. */
export function assembledPositionedGraph(read: {
  width(): number; height(): number; nodes(): PositionedGraph['nodes']; edges(): PositionedGraph['edges']; groups(): PositionedGraph['groups']
  noteCount(): number; notes(): NonNullable<PositionedGraph['notes']>
}): PositionedGraph {
  return assembledGraphFields<unknown, PositionedGraph>(read, fields => finalRecordFromEntries(fields) as unknown as PositionedGraph)
}

/** Existing note metadata prefix; geometry follows it in source order. */
export function stateNoteMetadata(spec: Pick<StateNoteSpec, 'id' | 'target' | 'side' | 'text' | 'textContent'>, textBlock: PixelTextBlock, across: boolean) {
  return { id: spec.id, target: spec.target, side: spec.side, ...(across ? { across: true as const } : {}), text: spec.text, ...(spec.textContent ? { textContent: spec.textContent } : {}), textBlock }
}
