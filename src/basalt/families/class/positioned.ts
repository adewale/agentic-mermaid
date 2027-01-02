/** The positioned class diagram of a Basalt placement: the public layout
 * shape that the layout JSON projection, the agent surfaces and the paint
 * certification read. A view built once from the slab after finishing; the
 * placement stays the owner of the geometry. The view goes to hosts while the
 * drawing reads the placement, so it shares no object a host could change. */
import type { PositionedClassDiagram, PositionedClassNamespace, PositionedClassNode, PositionedClassNote, PositionedClassRelationship } from '../../../class/types.ts'
import { shownClassMember } from '../../../class/parser.ts'
import { cardPaint } from './paint.ts'
import { boxOf, type ClassPlacement, frameTitleBlock, pointOf, routePoints } from './place.ts'

export function positionedClassView(placement: ClassPlacement): PositionedClassDiagram {
  const { model, slab } = placement, diagram = model.diagram
  const classes = placement.cards.map((card): PositionedClassNode => {
    const text = model.classText[card.node]!
    const cls = diagram.classes[card.node]!, b = boxOf(slab, card.box), paint = cardPaint(model, cls)
    const glyph = card.interfaceBox === undefined ? undefined : boxOf(slab, card.interfaceBox)
    return {
      id: cls.id,
      ...(cls.isInterface ? { isInterface: true } : {}),
      label: cls.label,
      ...(cls.labelContent ? { labelContent: cls.labelContent } : {}),
      annotation: cls.annotation,
      // Hosts read each member shown; the drawing keeps it marked.
      attributes: cls.attributes.map(shownClassMember),
      methods: cls.methods.map(shownClassMember),
      x: b.x, y: b.y, width: b.width, height: b.height,
      headerHeight: card.headerHeight, attrHeight: card.attrHeight, methodHeight: card.methodHeight,
      ...(cls.className ? { className: cls.className } : {}),
      ...(model.classLinks[card.node] !== undefined ? { href: model.classLinks[card.node]!, ...(cls.tooltip !== undefined ? { tooltip: cls.tooltip } : {}) } : {}),
      ...(paint ? { inlineStyle: paint } : {}),
      labelBlock: text.label,
      attributeBlocks: [...text.attributes],
      methodBlocks: [...text.methods],
      ...(text.annotation ? { annotationBlock: text.annotation } : {}),
      ...(glyph ? { interfaceBox: { x: glyph.x, y: glyph.y, width: glyph.width, height: glyph.height } } : {}),
    }
  })
  const relationships = diagram.relationships.map((rel, index): PositionedClassRelationship => {
    const text = model.relationText[index]!
    const route = placement.routes[index]!, label = pointOf(slab, route.label), from = pointOf(slab, route.fromCardinality), to = pointOf(slab, route.toCardinality)
    return {
      from: rel.from, to: rel.to, type: rel.type, lineStyle: rel.lineStyle, markerAt: rel.markerAt, fromType: rel.fromType, toType: rel.toType,
      label: rel.label,
      ...(rel.labelContent ? { labelContent: rel.labelContent } : {}),
      fromCardinality: rel.fromCardinality,
      ...(rel.fromCardinalityContent ? { fromCardinalityContent: rel.fromCardinalityContent } : {}),
      toCardinality: rel.toCardinality,
      ...(rel.toCardinalityContent ? { toCardinalityContent: rel.toCardinalityContent } : {}),
      points: routePoints(slab, route.path),
      labelPosition: label,
      ...(from ? { fromCardinalityPosition: from } : {}),
      ...(to ? { toCardinalityPosition: to } : {}),
      ...(text.label ? { labelBlock: text.label } : {}),
      ...(text.from ? { fromCardinalityBlock: text.from } : {}),
      ...(text.to ? { toCardinalityBlock: text.to } : {}),
    }
  })
  const notes = placement.notes.map((place): PositionedClassNote => {
    const note = diagram.notes[place.note]!, b = boxOf(slab, place.box), target = pointOf(slab, place.target), anchor = pointOf(slab, place.anchor)
    return {
      text: note.text,
      ...(note.textContent ? { textContent: note.textContent } : {}),
      ...(note.for ? { for: note.for } : {}),
      x: b.x, y: b.y, width: b.width, height: b.height,
      ...(target ? { targetX: target.x, targetY: target.y } : {}),
      ...(anchor ? { noteX: anchor.x, noteY: anchor.y } : {}),
      textBlock: model.noteText[place.note]!,
    }
  })
  const namespaces = placement.frames.map((frame): PositionedClassNamespace => {
    const b = boxOf(slab, frame.box), ns = frame.namespace
    return {
      id: frame.path, name: ns.name, label: ns.label ?? ns.name,
      ...(ns.labelContent ? { labelContent: ns.labelContent } : {}),
      parentId: frame.parentPath,
      classIds: [...ns.classIds],
      x: b.x, y: b.y, width: b.width, height: b.height, headerHeight: frame.headerHeight,
      ...(frame.title !== undefined ? { title: frame.title } : {}),
      labelBlock: frame.labelBlock ?? frameTitleBlock(placement, frame),
    }
  })
  return {
    width: placement.width, height: placement.height,
    accessibilityTitle: diagram.accessibilityTitle, accessibilityDescription: diagram.accessibilityDescription,
    classes, relationships, notes, namespaces,
    ...(placement.title ? { title: { ...placement.title } } : {}),
  }
}
