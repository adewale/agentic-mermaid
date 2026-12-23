/** The positioned class diagram of a Basalt placement: the public layout
 * shape that the layout JSON projection, the agent surfaces and the paint
 * certification read. A view built once from the slab after finishing; the
 * placement stays the owner of the geometry. */
import type { PositionedClassDiagram, PositionedClassNamespace, PositionedClassNode, PositionedClassNote, PositionedClassRelationship } from '../../../class/types.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { annotationText, cardinalityText, memberText, noteText, roleText } from './model.ts'
import { cardPaint } from './paint.ts'
import { boxOf, type ClassPlacement, frameTitleBlock, pointOf, routePoints } from './place.ts'

export function positionedClassView(placement: ClassPlacement): PositionedClassDiagram {
  const { model, slab } = placement, diagram = model.diagram
  const classes = placement.cards.map((card): PositionedClassNode => {
    const cls = diagram.classes[card.node]!, b = boxOf(slab, card.box), paint = cardPaint(model, cls)
    const glyph = card.interfaceBox === undefined ? undefined : boxOf(slab, card.interfaceBox)
    return {
      id: cls.id,
      ...(cls.isInterface ? { isInterface: true } : {}),
      label: cls.label,
      ...(cls.labelContent ? { labelContent: cls.labelContent } : {}),
      annotation: cls.annotation,
      attributes: cls.attributes,
      methods: cls.methods,
      x: b.x, y: b.y, width: b.width, height: b.height,
      headerHeight: card.headerHeight, attrHeight: card.attrHeight, methodHeight: card.methodHeight,
      ...(cls.className ? { className: cls.className } : {}),
      ...(cls.href ? { href: cls.href } : {}),
      ...(cls.tooltip !== undefined ? { tooltip: cls.tooltip } : {}),
      ...(paint ? { inlineStyle: paint } : {}),
      labelBlock: roleText(model, resolveLabelContent(cls.label, cls.labelContent), 'node'),
      attributeBlocks: cls.attributes.map(member => memberText(model, member)),
      methodBlocks: cls.methods.map(member => memberText(model, member)),
      ...(cls.annotation !== undefined ? { annotationBlock: annotationText(model, cls.annotation) } : {}),
      ...(glyph ? { interfaceBox: { x: glyph.x, y: glyph.y, width: glyph.width, height: glyph.height } } : {}),
    }
  })
  const relationships = diagram.relationships.map((rel, index): PositionedClassRelationship => {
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
      ...(rel.label !== undefined ? { labelBlock: roleText(model, resolveLabelContent(rel.label, rel.labelContent), 'edge') } : {}),
      ...(rel.fromCardinality !== undefined ? { fromCardinalityBlock: cardinalityText(model, resolveLabelContent(rel.fromCardinality, rel.fromCardinalityContent)) } : {}),
      ...(rel.toCardinality !== undefined ? { toCardinalityBlock: cardinalityText(model, resolveLabelContent(rel.toCardinality, rel.toCardinalityContent)) } : {}),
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
      textBlock: noteText(model, note),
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
    ...(placement.title ? { title: placement.title } : {}),
  }
}
