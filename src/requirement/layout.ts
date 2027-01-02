import { requirementArrow, requirementContains, requirementMarkerTerminal } from './markers.ts'
import type { ElkExtendedEdge, ElkNode } from 'elkjs'
import { elkLayoutSync } from '../elk-instance.ts'
import { alignElkRoundoff } from '../layout/elk-roundoff.ts'
import { runElkGraphBackend } from '../layout/backend.ts'
import { resolveRoleStyle } from '../scene/roles.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { assertRequirementDiagramWork } from '../shared/family-work-limits.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { boolean, clampedNumber, configValue, positiveSpacing, rule, spacing, stringValue, type ConfigValueRule } from '../shared/config-value-rules.ts'
import { drawableStrokeWidth } from '../shared/authored-style-paint.ts'
import { SCENE_MAX_EXTENT } from '../shared/scene-extent.ts'
import { layoutTextRows } from '../shared/text-rows.ts'
import { authoredFontSize, authoredFontWeight, checkedAuthoredStyle } from '../shared/style-props.ts'
import { diagramTitleBand, positionDiagramTitle, resolveRenderStyle } from '../styles.ts'
import type { RenderOptions } from '../types.ts'
import type { PositionedRequirementDiagram, RequirementBody, RequirementCard } from './types.ts'
import { requirementDisplayText, requirementFieldDisplay } from './display.ts'
import type { RequirementStyles } from './parser.ts'

/** A card metric: a finite number from `minimum`, drawn at most 2000. */
const cardMetric = (minimum: number): ConfigValueRule => clampedNumber(`a finite number from ${minimum} through 2000`, value => (typeof value === 'number' && Number.isFinite(value) && value >= minimum ? value : undefined), minimum, 2000)

/** The `requirement` keys this renderer reads, and the values it admits; its
 * diagnostics read the same table. Card metrics are clamped at 2000, spacing
 * and the label width stop at the Scene extent. */
export const REQUIREMENT_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  rect_fill: stringValue,
  text_color: stringValue,
  rect_border_color: stringValue,
  rect_border_size: rule(`a stroke width the Scene draws, such as 2 or "2px", no greater than ${SCENE_MAX_EXTENT}`, value => (typeof value === 'number' || typeof value === 'string') && drawableStrokeWidth(String(value))),
  rect_min_width: cardMetric(1),
  rect_min_height: cardMetric(0),
  rect_padding: cardMetric(0),
  line_height: cardMetric(0),
  fontSize: cardMetric(1),
  maxWidth: positiveSpacing,
  nodeSpacing: spacing,
  rankSpacing: spacing,
  useMaxWidth: boolean,
  look: stringValue,
  theme: stringValue,
}

export function layoutRequirementDiagram({ body: model, styles }: { body: RequirementBody; styles: RequirementStyles }, options: RenderOptions = {}, face?: Readonly<InternalStyleFace>, config: Record<string, unknown> = {}): PositionedRequirementDiagram {
  assertRequirementDiagramWork(model)
  const relationship = resolveRoleStyle(face, 'relationship', {}, { includeFallback: false }),
    style = resolveRenderStyle(options, undefined, relationship ? { ...face, edge: { ...face?.edge, ...relationship } } : face),
    pad = options.padding ?? 32
  const metric = (key: string, fallback: number): number => configValue<number>(REQUIREMENT_VALUE_RULES, config, key) ?? fallback
  const maxWidth = metric('maxWidth', 320)
  const inset = configValue<number>(REQUIREMENT_VALUE_RULES, config, 'rect_padding'),
    insetX = inset ?? face?.node?.paddingX ?? 16,
    insetY = inset ?? face?.node?.paddingY ?? 16,
    minWidth = metric('rect_min_width', 140),
    minHeight = metric('rect_min_height', 0),
    rowStride = metric('line_height', 0)
  const configuredStyle: Record<string, string> = {}
  for (const [key, property] of [
    ['rect_fill', 'fill'],
    ['text_color', 'color'],
    ['rect_border_color', 'stroke'],
    ['rect_border_size', 'stroke-width'],
  ]) {
    const value = configValue<string | number>(REQUIREMENT_VALUE_RULES, config, key!)
    if (value !== undefined) configuredStyle[property!] = String(value)
  }
  checkedAuthoredStyle(configuredStyle, 'requirement config')
  const nodes: RequirementCard[] = [...model.requirements.map(requirement => ({ requirement, element: undefined })), ...model.elements.map(element => ({ requirement: undefined, element }))].map(({ requirement, element }) => {
    const record = requirement ?? element!,
      props = { ...configuredStyle, ...styles.get(record) }
    const fontSize = authoredFontSize(props) ?? metric('fontSize', style.nodeLabelFontSize), fontWeight = authoredFontWeight(props)
    const header = preparePixelText(`<<${requirement?.type ?? 'Element'}>>\n${requirementDisplayText(record.name)}`, { fontSize, fontWeight: fontWeight ?? style.nodeLabelFontWeight, maxWidth, transform: style.nodeTextTransform, letterSpacing: style.nodeLetterSpacing, fontFamily: options.font })
    const fields = requirement
      ? [
          ['ID', requirement.requirementId, requirement.spellings?.requirementId],
          ['Text', requirement.text, requirement.spellings?.text],
          ['Risk', requirement.risk],
          ['Verification', requirement.verifyMethod],
        ]
      : [
          ['Type', element!.type, element!.spellings?.type],
          ['Doc Ref', element!.docRef, element!.spellings?.docRef],
        ]
    const headerHeight = header.height + Math.max(12, insetY * 1.5)
    const measured = layoutTextRows(fields
      .filter(([, value]) => value)
      .map(([key, value, spelling]) => {
        const block = preparePixelText(requirementFieldDisplay(`${key}: `, value!, spelling), { fontSize, fontWeight: fontWeight ?? 400, maxWidth, transform: style.nodeTextTransform, letterSpacing: style.nodeLetterSpacing, fontFamily: options.font })
        return { label: key!, block }
      }), { top: headerHeight + 8, gap: 9, minRowHeight: rowStride, align: 'start', trailingGap: true })
    const rows = measured.rows.map(({ item, textY }) => ({ ...item, y: textY }))
    const height = Math.max(minHeight, measured.bottom + 8),
      width = Math.max(minWidth, header.width + insetX * 2, measured.width + insetX * 2)
    return { id: record.name, requirement, element, x: 0, y: 0, width, height, header, rows, paddingX: insetX, headerHeight, style: props }
  })
  const indices = new Map(nodes.map((node, index) => [node.id, index]))
  const labels = model.relations.map(e => preparePixelText(`<<${e.type}>>`, { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, transform: style.edgeTextTransform, letterSpacing: style.edgeLetterSpacing }))
  for (const edge of model.relations) {
    if (!indices.has(edge.src) || !indices.has(edge.dst)) throw new Error(`Requirement relation ${edge.id} references an undeclared endpoint`)
  }
  const nodeSpacing = options.nodeSpacing ?? metric('nodeSpacing', 40),
    layerSpacing = options.layerSpacing ?? metric('rankSpacing', 72)
  const terminalLead = model.relations.some(edge => edge.type !== 'contains') ? requirementMarkerTerminal(requirementArrow.id, style.lineWidth, 'end') + style.edgeBendRadius : 0
  const result = runElkGraphBackend(options, () => {
    // Contains owns a source marker even when no relation owns an arrowhead.
    // Keep its painted depth ahead of ELK's first routing track and bend.
    const elkTerminalLead = Math.max(terminalLead, model.relations.some(edge => edge.type === 'contains') ? requirementMarkerTerminal(requirementContains.id, style.lineWidth, 'start') + style.edgeBendRadius : 0)
    const idMap = new Map(nodes.map((node, index) => [node.id, `n${index}`]))
    const elkEdges: ElkExtendedEdge[] = model.relations.map((edge, i) => ({ id: `e${i}`, sources: [idMap.get(edge.src)!], targets: [idMap.get(edge.dst)!], labels: [{ text: labels[i]!.text, width: labels[i]!.width + 16, height: labels[i]!.height + 10 }] }))
    const graph: ElkNode = {
      id: 'requirement-layout',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': ({ TB: 'DOWN', BT: 'UP', LR: 'RIGHT', RL: 'LEFT' } as const)[model.direction],
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.spacing.edgeNode': String(elkTerminalLead),
        'elk.layered.spacing.edgeNodeBetweenLayers': String(elkTerminalLead),
        'elk.spacing.nodeNode': String(nodeSpacing),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
        'elk.padding': `[top=${pad},left=${pad},bottom=${pad},right=${pad}]`,
      },
      children: nodes.map(n => ({ id: idMap.get(n.id)!, width: n.width, height: n.height })),
      edges: elkEdges,
    }
    const placed = nodes.length ? elkLayoutSync(graph) : { ...graph, width: pad * 2, height: pad * 2 }
    // ELK owns the placed box: its sizes are the measured ones fitted to the layout grid.
    const positions = nodes.map(node => ({ x: 0, y: 0, width: node.width, height: node.height }))
    for (const child of placed.children ?? []) {
      const index = Number(child.id.slice(1))
      positions[index] = { x: child.x ?? 0, y: child.y ?? 0, width: child.width ?? nodes[index]!.width, height: child.height ?? nodes[index]!.height }
    }
    return { width: placed.width ?? 0, height: placed.height ?? pad * 2, nodes: positions,
      edges: model.relations.map((_, index) => {
        const edge = placed.edges?.[index], label = edge?.labels?.[0]
        return { points: alignElkRoundoff((edge?.sections ?? []).flatMap(s => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint])),
          ...(label?.x !== undefined ? { labelPosition: { x: label.x + (label.width ?? 0) / 2, y: (label.y ?? 0) + (label.height ?? 0) / 2 } } : {}) }
      }) }
  })
  const band = diagramTitleBand(model.title, style),
    titleHeight = band?.height ?? 0
  const width = Math.max(result.width ?? 0, (band?.width ?? 0) + pad * 2, pad * 2),
    height = (result.height ?? pad * 2) + titleHeight
  for (const [index, position] of result.nodes.entries()) {
    const node = nodes[index]!
    node.x = position.x + (width - result.width) / 2
    node.y = position.y + titleHeight
    node.width = position.width
    node.height = position.height
  }
  const edges = model.relations.map((edge, i) => {
    const output = result.edges[i]
    const points = (output?.points ?? []).map(p => ({ x: p.x + (width - result.width) / 2, y: p.y + titleHeight }))
    if (points.length < 2) throw new Error(`No route for requirement relation ${edge.id}`)
    const label = labels[i]!,
      placed = output?.labelPosition,
      midpoint = points[Math.floor(points.length / 2)]!
    const labelPosition = placed ? { x: placed.x + (width - result.width) / 2, y: placed.y + titleHeight } : midpoint
    return { ...edge, points, label, labelPosition }
  })
  return { model, width, height, nodes, edges, style, ...(band ? { title: positionDiagramTitle(band, width, pad) } : {}) }
}
