// Authored metadata and root assembly of a finished positioned graph, in the
// original producer's field order. Source projections own every authored
// object they carry: immutable text may be shared, while mutable label
// wrappers remain the author's. Only graph producers load these; finishing a
// graph, after which it is immutable, is in positioned-values.ts.

import type { PositionedNode, PositionedGroup, MermaidNode, MermaidSubgraph, StateNoteSpec } from '../types.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { prepareDisplayText, type LabelContent } from '../shared/display-text.ts'

/** The positioned graph's own copy of an authored label reading. The wrapper
 * is the authored graph's; its display plan is ours (a caller-built plan
 * is captured as our own copy), so freezing the copy freezes nothing the
 * authored graph owns. */
export function ownedLabelContent(content: LabelContent): LabelContent {
  return { ...content, prepared: prepareDisplayText(content.prepared) }
}

/** Authored node metadata around the legacy producer's four numeric fields.
 * The two parts preserve field insertion order without carrying geometry.
 * `link` is the node's drawn link, decided where its row is read (RouteNode). */
export function graphNodeMetadata<Classes extends readonly string[] | undefined>(id: string, node: Pick<MermaidNode, 'label' | 'labelContent' | 'labelBlock' | 'shape' | 'borders' | 'floatingNoteId' | 'semanticShape' | 'icon' | 'image' | 'imageFrame' | 'iconForm'>, inlineStyle: PositionedNode['inlineStyle'], classNames: Classes, link: string | undefined) {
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
      ...(link !== undefined ? { href: link } : {}),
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

/** Existing note metadata prefix; geometry follows it in source order. */
export function stateNoteMetadata(spec: Pick<StateNoteSpec, 'id' | 'target' | 'side' | 'text' | 'textContent'>, textBlock: PixelTextBlock, across: boolean) {
  return { id: spec.id, target: spec.target, side: spec.side, ...(across ? { across: true as const } : {}), text: spec.text, ...(spec.textContent ? { textContent: spec.textContent } : {}), textBlock }
}
