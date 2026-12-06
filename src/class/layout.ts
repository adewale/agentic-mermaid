import { classRelationshipTerminalClearance, classEndpointTextCandidates, RELATION_LABEL_HALO_WIDTH } from './relationship-paint.ts'
import { measuredRouteContactPairBudget, scoreMeasuredRouteCrossings, createOwnedMeasuredRouteContactValidator, type OwnedMeasuredRouteNumericSeed } from '../layout/measured-route-safety.ts'
import type { MeasuredRouteGraph } from '../layout/measured-graph.ts'
import { resolveDiagramColors } from '../color-resolver.ts'
import { connectorMarkerPaintRegions } from '../scene/bounds.ts'
import { connector } from '../scene/marks.ts'
import { configSpacing } from '../shared/config-spacing.ts'
import { assertClassDiagramWork } from '../shared/diagram-limits.ts'
import { type DisplayTextInput, prepareDisplayText, resolveLabelContent } from '../shared/display-text.ts'
import { type PixelTextBlock, preparePixelText } from '../shared/prepared-text.ts'
import { repairClassAnnotationSeats } from './annotation-seats.ts'
import { type ClassRectangleContact, assertClassElkSelfContactsClear, constructClassElkSelfContacts, projectClassRectangleContacts, retainClassRectangleContacts } from './elk-contacts.ts'
import { assertClassHeaderPeersClear, finalClassHeaderNumericSeed, type ClassHeaderNumericCapture } from './header-lanes.ts'
import { classInterfaceMarker } from './interface-occurrences.ts'
import { assertClassMarkerMeaning, type ClassMarkerAdmissionWork, chargeClassMarkerAdmissionWork, createClassMarkerAdmissionWork } from './marker-admission.ts'
import { classElkMarkerMinimums } from './marker-port-capacity.ts'
import { ClassHeaderRouteCapacityError, classMarkerHeaderInsets, classOwnedSurfaceViolations, repairClassHeaderRoutes, repairClassNoteSeats, seatClassArrivalsBesideTitles } from './owned-surfaces.ts'
import { memberToString } from './text.ts'

export { memberToString } from './text.ts'

/**
 * Class measured layout adapters.
 *
 * Each class box has 3 compartments:
 *   1. Header (class name + optional annotation)
 *   2. Attributes section
 *   3. Methods section
 *
 * ELK namespaces lay out as compound nodes (the flowchart-subgraph pattern):
 * member classes are children of their namespace's compound, the compound
 * reserves a header band for the label via top padding, and relationships are
 * hosted on the lowest common ancestor compound so ELK (INCLUDE_CHILDREN)
 * routes across namespace boundaries; extraction adds each host's absolute
 * offset back. Containment is therefore by construction, not by a check.
 */

import type { ElkExtendedEdge, ElkNode, LayoutOptions } from 'elkjs'
import { elkLayoutSync } from '../elk-instance.ts'
import { alignElkRoundoff } from '../layout/elk-roundoff.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import { ClassLayoutWorkLimitError } from './errors.ts'
import { observeWork } from '../performance-observations.ts'
import { directionToElk } from '../layout/backend.ts'
import { runElkGraphBackend } from '../layout/backend.ts'
import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterScalar } from '../mermaid-source.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { generatedIds } from '../shared/generated-identity.ts'
import { checkedAuthoredStyle, mergeStyleProps } from '../shared/style-props.ts'
import { graphClassNames } from '../shared/graph-classes.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import { diagramTitleBand, FONT_SIZES, FONT_WEIGHTS, positionDiagramTitle, resolveRenderStyle, STROKE_WIDTHS, titleOnlyCanvas } from '../styles.ts'
import { LINE_HEIGHT_RATIO } from '../text-metrics.ts'
import type { Point, RenderOptions } from '../types.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import type { ClassDiagram, ClassMember, ClassNamespace, ClassNode, ClassRelationship, PositionedClassDiagram, PositionedClassNamespace, PositionedClassNode, PositionedClassRelationship } from './types.ts'

/** Layout constants for class diagrams */
export const CLS = {
  padding: 40,
  boxPadX: 8,
  headerBaseHeight: 32,
  annotationHeight: 16,
  memberRowHeight: 20,
  sectionPadY: 8,
  emptySectionHeight: 8,
  minWidth: 120,
  memberFontSize: 11,
  memberFontWeight: 400,
  nodeSpacing: 40,
  layerSpacing: 60,
} as const

/** Shared by layout (sizing) and renderer (drawing) — keep it single-sourced. */
export const CLASS_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: FONT_SIZES.nodeLabel,
  edgeLabelFontSize: FONT_SIZES.edgeLabel,
  groupHeaderFontSize: FONT_SIZES.groupHeader,
  nodeLabelFontWeight: 700, // class titles are drawn bold; measure them bold too
  edgeLabelFontWeight: FONT_WEIGHTS.edgeLabel,
  groupHeaderFontWeight: FONT_WEIGHTS.groupHeader,
  nodePaddingX: CLS.boxPadX,
  nodePaddingY: CLS.sectionPadY,
  nodeCornerRadius: 0,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: CLS.boxPadX,
  groupPaddingY: CLS.sectionPadY,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/**
 * Fold the typed `class` frontmatter config section into RenderOptions
 * (wire-or-warn, P4): nodeSpacing/rankSpacing are the wired keys — explicit
 * RenderOptions always win over frontmatter. The documented-but-unwired keys
 * are named by verify's INEFFECTIVE_CONFIG lint (the family's config.noopKeys in
 * src/agent/families.ts), never silently accepted.
 */
export function resolveClassRenderOptions(frontmatter: MermaidFrontmatterMap | undefined, options: RenderOptions): RenderOptions {
  if (!frontmatter) return options
  const nodeSpacing = configSpacing(frontmatter, 'class', 'nodeSpacing')
  const rankSpacing = configSpacing(frontmatter, 'class', 'rankSpacing')
  const configuredHierarchy = getFrontmatterScalar<boolean>(frontmatter, ['class', 'hierarchicalNamespaces'])
  const hierarchicalNamespaces = options.class?.hierarchicalNamespaces ?? (typeof configuredHierarchy === 'boolean' ? configuredHierarchy : undefined)
  if (nodeSpacing === undefined && rankSpacing === undefined && hierarchicalNamespaces === undefined) return options
  return {
    ...options,
    nodeSpacing: options.nodeSpacing ?? nodeSpacing,
    layerSpacing: options.layerSpacing ?? rankSpacing,
    ...(hierarchicalNamespaces !== undefined ? { class: { ...options.class, hierarchicalNamespaces } } : {}),
  }
}

export function classTextBlock(text: DisplayTextInput, style: ResolvedRenderStyle, role: 'node' | 'edge' | 'group', maxWidth?: number): PixelTextBlock {
  return role === 'node'
    ? preparePixelText(text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, maxWidth })
    : role === 'edge'
      ? preparePixelText(text, { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, maxWidth })
      : preparePixelText(text, { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, maxWidth })
}

export function classMemberBlock(member: ClassMember): PixelTextBlock {
  return preparePixelText(classLiteralPlan(memberToString(member), member.isAbstract), { display: 'literal', fontSize: CLS.memberFontSize, fontWeight: 400, monospace: true })
}

function classLiteralPlan(text: string, italic = false): DisplayTextInput {
  const prepared = prepareDisplayText(text, 'literal')
  return italic ? { ...prepared, lines: prepared.lines.map(line => line.map(run => ({ ...run, italic: true }))) } : prepared
}

export function classAnnotationBlock(annotation: string): PixelTextBlock {
  return preparePixelText(classLiteralPlan(`<<${annotation}>>`, true), { display: 'literal', fontSize: 10, fontWeight: 500 })
}

type ClassSizeMap = Map<string, { width: number; height: number; headerHeight: number; attrHeight: number; methodHeight: number }>

/** Preferred namespace compound ids; authored cards can use this prefix too. */
const NS_PREFIX = 'ns:'

/** Namespace membership resolved to flat paths (parent-first order). */
interface NamespaceInfo {
  path: string
  parentPath?: string
  ns: ClassNamespace
  ancestors: string[]
}

interface NamespaceLayout extends NamespaceInfo {
  headerHeight: number
  labelWidth: number
}

function flattenNamespaces(namespaces: ClassNamespace[], parent?: NamespaceInfo, hierarchical = true): NamespaceInfo[] {
  const out: NamespaceInfo[] = []
  for (const ns of namespaces) {
    const path = parent ? `${parent.path}.${ns.name}` : ns.name
    const info: NamespaceInfo = {
      path,
      parentPath: hierarchical ? parent?.path : undefined,
      ns: !hierarchical && ns.label === undefined ? { ...ns, label: path } : ns,
      ancestors: hierarchical && parent ? [...parent.ancestors, path] : [path],
    }
    // Flattened siblings no longer convey their ancestry through containment.
    // Keep the full authored path visible unless an explicit label replaces it.
    if (hierarchical || ns.classIds.length > 0 || ns.label !== undefined || ns.children.length === 0) out.push(info)
    out.push(...flattenNamespaces(ns.children, info, hierarchical))
  }
  return out
}

/** Build ELK graph and size map from a class diagram. */
/** A namespace header band tall enough for `title`'s lines. */
function namespaceHeaderHeight(style: ResolvedRenderStyle, title: string | undefined): number {
  const lines = title === undefined ? 1 : title.split('\n').length
  return style.groupHeaderFontSize + 16 + (lines - 1) * style.groupHeaderFontSize * LINE_HEIGHT_RATIO
}

function measureClassCards(diagram: ClassDiagram, style: ResolvedRenderStyle): ClassSizeMap {
  const classSizes: ClassSizeMap = new Map()

  for (const cls of diagram.classes) {
    const labelBlock = classTextBlock(resolveLabelContent(cls.label, cls.labelContent), style, 'node')
    if (cls.isInterface) {
      const headerHeight = labelBlock.height + 2 * Math.max(16, style.nodePaddingY)
      classSizes.set(cls.id, { width: labelBlock.width + 2 * Math.max(16, style.nodePaddingX), height: headerHeight, headerHeight, attrHeight: 0, methodHeight: 0 })
      continue
    }
    const headerBaseHeight = Math.max(CLS.headerBaseHeight, labelBlock.height + style.nodePaddingY * 2)
    const headerHeight = cls.annotation !== undefined ? headerBaseHeight + CLS.annotationHeight : headerBaseHeight

    const attrHeight = cls.attributes.length > 0 ? cls.attributes.length * CLS.memberRowHeight + style.nodePaddingY : CLS.emptySectionHeight

    const methodHeight = cls.methods.length > 0 ? cls.methods.length * CLS.memberRowHeight + style.nodePaddingY : CLS.emptySectionHeight

    const annotationWidth = cls.annotation === undefined ? 0 : classAnnotationBlock(cls.annotation).width
    const headerTextW = Math.max(labelBlock.width, annotationWidth)
    const maxAttrW = maxMemberWidth(cls.attributes)
    const maxMethodW = maxMemberWidth(cls.methods)
    const width = Math.max(CLS.minWidth, headerTextW + style.nodePaddingX * 2, maxAttrW + style.nodePaddingX * 2, maxMethodW + style.nodePaddingX * 2)
    const height = headerHeight + attrHeight + methodHeight

    classSizes.set(cls.id, { width, height, headerHeight, attrHeight, methodHeight })
  }

  return classSizes
}

function classTerminalLead(diagram: ClassDiagram, style: ResolvedRenderStyle): number {
  let lead = 0
  for (const rel of diagram.relationships) {
    const terminal = classRelationshipTerminalClearance(rel, style)
    lead = Math.max(lead, terminal.start, terminal.end)
  }
  return lead ? lead + style.edgeBendRadius : 0
}

function hasClassHierarchyFan(diagram: ClassDiagram): boolean {
  const firstChild = new Map<string, string>()
  for (const rel of diagram.relationships) {
    if ((rel.type !== 'inheritance' && rel.type !== 'realization') || (rel.markerAt !== 'from' && rel.markerAt !== 'to')) continue
    const parent = rel.markerAt === 'from' ? rel.from : rel.to, child = rel.markerAt === 'from' ? rel.to : rel.from
    if (parent === child) continue
    const first = firstChild.get(parent)
    if (first !== undefined && first !== child) return true
    firstChild.set(parent, child)
  }
  return false
}

function buildClassElkGraph(diagram: ClassDiagram, options: RenderOptions, classSizes: ClassSizeMap, styleFace?: Readonly<InternalStyleFace>, titles: ReadonlyMap<string, string> = new Map(), headerInsets: ReadonlyMap<string, number> = new Map()): { elkGraph: ElkNode; namespaceLayouts: ReadonlyMap<string, NamespaceLayout> } {
  const style = resolveRenderStyle(options, CLASS_STYLE_DEFAULTS, styleFace)
  const nodeSpacing = options.nodeSpacing ?? CLS.nodeSpacing
  const layerSpacing = options.layerSpacing ?? CLS.layerSpacing

  const hierarchicalNamespaces = options.class?.hierarchicalNamespaces !== false
  const namespaces = flattenNamespaces(diagram.namespaces, undefined, hierarchicalNamespaces)
  const hasNamespaces = namespaces.length > 0

  const terminalLead = classTerminalLead(diagram, style)
  const rootOptions: LayoutOptions = {
    'elk.spacing.edgeNode': String(terminalLead),
    'elk.layered.spacing.edgeNodeBetweenLayers': String(terminalLead),
    'elk.algorithm': 'layered',
    'elk.direction': directionToElk(diagram.direction ?? 'TB'),
    'elk.spacing.nodeNode': String(nodeSpacing),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
    'elk.padding': `[top=${CLS.padding},left=${CLS.padding},bottom=${CLS.padding},right=${CLS.padding}]`,
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.edgeLabels.placement': 'CENTER',
  }
  // A hierarchy fan needs a balanced parent, while association-only graphs
  // retain compact placement instead of paying extra bends for symmetry.
  if (hasClassHierarchyFan(diagram)) rootOptions['elk.layered.nodePlacement.bk.fixedAlignment'] = 'BALANCED'
  // Compound layout only when namespaces exist: INCLUDE_CHILDREN lets ELK
  // route relationship edges across namespace boundaries without ports
  // (the flowchart subgraph pattern for direction-override-free graphs).
  if (hasNamespaces) rootOptions['elk.hierarchyHandling'] = 'INCLUDE_CHILDREN'

  const elkGraph: ElkNode = {
    id: 'root',
    layoutOptions: rootOptions,
    children: [],
    edges: [],
  }

  // Resolve each class to at most one namespace compound (parser guarantees
  // single-claim membership; guard again here so layout can't double-place).
  const namespaceOfClass = new Map<string, NamespaceInfo>()
  for (const info of namespaces) {
    for (const id of info.ns.classIds) {
      if (!namespaceOfClass.has(id)) namespaceOfClass.set(id, info)
    }
  }

  // Compound nodes for namespaces, parent-first so parents exist when
  // children attach. Reserve authored card identities before assigning any
  // compound identity; role comes from this map, never an authored id prefix.
  const generated = generatedIds(diagram.classes.map(cls => cls.id))
  const namespaceLayouts = new Map<string, NamespaceLayout>()
  const elkByPath = new Map<string, ElkNode>()
  for (const info of namespaces) {
    const block = classTextBlock(resolveLabelContent(info.ns.label ?? info.ns.name, info.ns.labelContent), style, 'group')
    const headerHeight = namespaceHeaderHeight(style, titles.get(info.path) ?? block.text)
    const compound: ElkNode = {
      id: generated(NS_PREFIX + info.path, ['class', 'elk-namespace', info.path]),
      layoutOptions: {
        'elk.padding': `[top=${headerHeight + Math.max(style.groupPaddingY, headerInsets.get(info.path) ?? 0)},left=${style.groupPaddingX + 8},bottom=${style.groupPaddingY + 8},right=${style.groupPaddingX + 8}]`,
        'elk.spacing.nodeNode': String(nodeSpacing),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.spacing.edgeNode': String(terminalLead),
        'elk.layered.spacing.edgeNodeBetweenLayers': String(terminalLead),
        'elk.edgeLabels.placement': 'CENTER',
      },
      children: [],
      edges: [],
    }
    namespaceLayouts.set(compound.id, { ...info, headerHeight, labelWidth: block.width })
    elkByPath.set(info.path, compound)
    const parent = info.parentPath ? elkByPath.get(info.parentPath)! : elkGraph
    parent.children!.push(compound)
  }

  for (const cls of diagram.classes) {
    const size = classSizes.get(cls.id)!
    const leaf: ElkNode = { id: cls.id, width: size.width, height: size.height }
    const host = namespaceOfClass.get(cls.id)
    ;(host ? elkByPath.get(host.path)! : elkGraph).children!.push(leaf)
  }

  // ELK treats a compound with no children as a leaf and ignores its padding.
  // Supply the measured frame instead of losing an authored empty namespace.
  for (const info of namespaceLayouts.values()) {
    const compound = elkByPath.get(info.path)!
    if (compound.children!.length) continue
    compound.width = info.labelWidth + 2 * Math.max(style.groupLabelPaddingX, style.groupPaddingX + 8)
    compound.height = info.headerHeight + 2 * style.groupPaddingY + 8
  }

  // Host each relationship on the lowest common ancestor compound so its
  // section coordinates come back in that compound's frame (extraction adds
  // the compound's absolute offset — the flowchart INCLUDE_CHILDREN pattern).
  for (let i = 0; i < diagram.relationships.length; i++) {
    const rel = diagram.relationships[i]!
    const edge: ElkExtendedEdge = { id: `e${i}`, sources: [rel.from], targets: [rel.to] }
    if (rel.label) {
      const metrics = classTextBlock(resolveLabelContent(rel.label, rel.labelContent), style, 'edge')
      // Empty formatted text has no painted label. ELK can leave its label
      // box at the origin, which would invent off-canvas text geometry.
      if (metrics.lineBlocks.some(line => line.runs.some(run => run.text.trim().length > 0))) {
        edge.labels = [{ text: metrics.text, width: metrics.width + 8, height: metrics.height + RELATION_LABEL_HALO_WIDTH }]
      }
    }
    const fromChain = namespaceOfClass.get(rel.from)?.ancestors ?? []
    const toChain = namespaceOfClass.get(rel.to)?.ancestors ?? []
    let lca: string | undefined
    for (let k = 0; k < Math.min(fromChain.length, toChain.length); k++) {
      if (fromChain[k] === toChain[k]) lca = fromChain[k]
      else break
    }
    ;(lca ? elkByPath.get(lca)! : elkGraph).edges!.push(edge)
  }

  return { elkGraph, namespaceLayouts }
}

interface ClassPlacement {
  width?: number
  height?: number
  nodes: { id: string; x: number; y: number; width?: number; height?: number; namespacePath?: string }[]
  routes: Map<number, { points: Point[]; labelPosition?: Point }>
  /** Same-pass ELK identity and measured namespace metadata. */
  namespaceLayouts: ReadonlyMap<string, NamespaceLayout>
}

function projectClassElkPlacement(result: ElkNode, namespaceLayouts: ReadonlyMap<string, NamespaceLayout>): ClassPlacement {
  const nodes: ClassPlacement['nodes'] = [],
    routes: ClassPlacement['routes'] = new Map()
  const walk = (node: ElkNode, offsetX: number, offsetY: number): void => {
    for (const elkEdge of node.edges ?? []) {
      const points: Point[] = []
      if (elkEdge.sections && elkEdge.sections.length > 0) {
        const section = elkEdge.sections[0]!
        points.push({ x: section.startPoint.x + offsetX, y: section.startPoint.y + offsetY })
        for (const bp of section.bendPoints ?? []) {
          points.push({ x: bp.x + offsetX, y: bp.y + offsetY })
        }
        points.push({ x: section.endPoint.x + offsetX, y: section.endPoint.y + offsetY })
      }
      let labelPosition: Point | undefined
      const label = elkEdge.labels?.[0]
      if (label && label.x != null && label.y != null) {
        labelPosition = {
          x: label.x + (label.width ?? 0) / 2 + offsetX,
          y: label.y + (label.height ?? 0) / 2 + offsetY,
        }
      }
      routes.set(Number(elkEdge.id.slice(1)), { points: alignElkRoundoff(points), labelPosition })
    }

    for (const child of node.children ?? []) {
      const x = (child.x ?? 0) + offsetX,
        y = (child.y ?? 0) + offsetY
      const namespacePath = namespaceLayouts.get(child.id)?.path
      nodes.push({ id: child.id, x, y, width: child.width, height: child.height, ...(namespacePath !== undefined ? { namespacePath } : {}) })
      if (namespacePath !== undefined) walk(child, x, y)
    }
  }
  walk(result, 0, 0)
  return { width: result.width, height: result.height, nodes, routes, namespaceLayouts }
}

/** Renderer class cards inherit default paint, their ordered assigned classes,
 * then inline paint. Single-class and unstyled cards need no class-list draft.
 * Generated interface occurrences use their separate circle/label renderer. */
function classNodePaint(diagram: ClassDiagram, cls: ClassNode): Record<string, string> | undefined {
  if (!diagram.classDefs.size && !cls.inlineStyle) return undefined
  const defaults = cls.isInterface ? undefined : diagram.classDefs.get('default')
  let named = cls.className ? diagram.classDefs.get(cls.className) : undefined
  if (cls.className && !named && /\s/.test(cls.className)) {
    for (const name of graphClassNames(cls.className)) {
      const next = checkedAuthoredStyle(diagram.classDefs.get(name), `classDef ${name}`)
      if (next) named = named ? mergeStyleProps(named, next) : next
    }
  }
  if (!defaults && !named && !cls.inlineStyle) return undefined
  return {
    ...checkedAuthoredStyle(defaults, 'classDef default'),
    ...checkedAuthoredStyle(named, `classDef ${cls.className}`),
    ...checkedAuthoredStyle(cls.inlineStyle, `style ${cls.id}`),
  }
}

function extractClassLayout(result: ClassPlacement, diagram: ClassDiagram, classSizes: ClassSizeMap, style: ResolvedRenderStyle, titles: ReadonlyMap<string, string> = new Map()): PositionedClassDiagram {
  const classLookup = new Map<string, ClassNode>()
  for (const cls of diagram.classes) classLookup.set(cls.id, cls)

  const positionedClasses: PositionedClassNode[] = []
  const positionedNamespaces: PositionedClassNamespace[] = []
  const edgeSections = result.routes

  for (const child of result.nodes) {
    const { x, y } = child
    if (child.namespacePath !== undefined) {
      const path = child.namespacePath
      const layout = result.namespaceLayouts.get(child.id)!
      positionedNamespaces.push({
        id: path,
        name: layout.ns.name,
        label: layout.ns.label ?? layout.ns.name,
        ...(layout.ns.labelContent ? { labelContent: layout.ns.labelContent } : {}),
        parentId: layout.parentPath,
        classIds: [...layout.ns.classIds],
        x,
        y,
        width: child.width ?? 0,
        height: child.height ?? 0,
        headerHeight: layout.headerHeight,
        ...(titles.has(path) ? { title: titles.get(path)! } : {}),
      })
      continue
    }
    const cls = classLookup.get(child.id)
    if (cls) {
      const size = classSizes.get(cls.id)!, local = classNodePaint(diagram, cls)
      positionedClasses.push({
        id: cls.id,
        ...(cls.isInterface ? { isInterface: true } : {}),
        label: cls.label,
        ...(cls.labelContent ? { labelContent: cls.labelContent } : {}),
        annotation: cls.annotation,
        attributes: cls.attributes,
        methods: cls.methods,
        x,
        y,
        width: child.width ?? size.width,
        height: child.height ?? size.height,
        headerHeight: size.headerHeight,
        attrHeight: size.attrHeight,
        methodHeight: size.methodHeight + Math.max(0, (child.height ?? size.height) - size.height),
        ...(cls.className ? { className: cls.className } : {}),
        ...(cls.href ? { href: cls.href } : {}),
        ...(cls.tooltip !== undefined ? { tooltip: cls.tooltip } : {}),
        ...(local ? { inlineStyle: local } : {}),
      })
    }
  }

  const relationships: PositionedClassRelationship[] = []
  for (let i = 0; i < diagram.relationships.length; i++) {
    const rel = diagram.relationships[i]!
    const section = edgeSections.get(i)
    relationships.push({
      from: rel.from,
      to: rel.to,
      type: rel.type,
      lineStyle: rel.lineStyle,
      markerAt: rel.markerAt,
      fromType: rel.fromType,
      toType: rel.toType,
      label: rel.label,
      ...(rel.labelContent ? { labelContent: rel.labelContent } : {}),
      fromCardinality: rel.fromCardinality,
      ...(rel.fromCardinalityContent ? { fromCardinalityContent: rel.fromCardinalityContent } : {}),
      toCardinality: rel.toCardinality,
      ...(rel.toCardinalityContent ? { toCardinalityContent: rel.toCardinalityContent } : {}),
      points: section?.points ?? [],
      labelPosition: section?.labelPosition,
    })
  }

  let width = result.width ?? 600
  let height = result.height ?? 400
  placeClassCardinalityLabels(relationships, positionedClasses, style, width, height)

  // A note placement is output (spread into the positioned note); only its
  // rectangle takes part in the overlap test.
  type NotePlacement = { x: number; y: number; width: number; height: number }
  const occupied: Rectangle[] = positionedClasses.map(cls => rectangleFromSize(cls.x, cls.y, cls.width, cls.height))
  const notePlacementRectangle = (note: NotePlacement): Rectangle => rectangleFromSize(note.x, note.y, note.width, note.height)
  const overlaps = (a: Rectangle, b: Rectangle, gap = 8): boolean => a.x < b.right + gap && a.right + gap > b.x && a.y < b.bottom + gap && a.bottom + gap > b.y
  let freestandingY = Math.max(height + 16, CLS.padding)
  const notes = diagram.notes.map(note => {
    const metrics = preparePixelText(resolveLabelContent(note.text, note.textContent), { fontSize: 12, fontWeight: 400 })
    const noteWidth = Math.max(90, metrics.width + 24)
    const noteHeight = Math.max(40, metrics.height + 18)
    const target = note.for ? positionedClasses.find(cls => cls.id === note.for) : undefined
    let placement: NotePlacement & { targetX?: number; targetY?: number; noteX?: number; noteY?: number }
    if (target) {
      const candidates: Array<NotePlacement & { targetX: number; targetY: number; noteX: number; noteY: number }> = []
      for (let lane = 0; lane < Math.max(4, diagram.notes.length + 1); lane++) {
        const offset = lane * (noteHeight + 12)
        candidates.push(
          { x: target.x + target.width + 24, y: target.y + offset, width: noteWidth, height: noteHeight, targetX: target.x + target.width, targetY: target.y + target.height / 2, noteX: target.x + target.width + 24, noteY: target.y + offset + noteHeight / 2 },
          { x: target.x - noteWidth - 24, y: target.y + offset, width: noteWidth, height: noteHeight, targetX: target.x, targetY: target.y + target.height / 2, noteX: target.x - 24, noteY: target.y + offset + noteHeight / 2 },
          { x: target.x, y: target.y + target.height + 24 + offset, width: noteWidth, height: noteHeight, targetX: target.x + target.width / 2, targetY: target.y + target.height, noteX: target.x + noteWidth / 2, noteY: target.y + target.height + 24 + offset },
        )
      }
      placement = candidates.find(candidate => {
        const box = notePlacementRectangle(candidate)
        return candidate.x >= CLS.padding && candidate.y >= CLS.padding && !occupied.some(other => overlaps(box, other))
      }) ?? {
        x: width + 24,
        y: target.y,
        width: noteWidth,
        height: noteHeight,
        targetX: target.x + target.width,
        targetY: target.y + target.height / 2,
        noteX: width + 24,
        noteY: target.y + noteHeight / 2,
      }
    } else {
      placement = { x: CLS.padding, y: freestandingY, width: noteWidth, height: noteHeight }
      freestandingY += noteHeight + 12
    }
    occupied.push(notePlacementRectangle(placement))
    width = Math.max(width, placement.x + noteWidth + CLS.padding)
    height = Math.max(height, placement.y + noteHeight + CLS.padding)
    return { text: note.text, ...(note.textContent ? { textContent: note.textContent } : {}), ...(note.for ? { for: note.for } : {}), ...placement }
  })

  return {
    width,
    height,
    accessibilityTitle: diagram.accessibilityTitle,
    accessibilityDescription: diagram.accessibilityDescription,
    classes: positionedClasses,
    relationships,
    notes,
    namespaces: positionedNamespaces,
  }
}

/** Deterministically allocate endpoint text around routes. The renderer only
 * consumes these positions; overlap freedom is a layout invariant rather than
 * an SVG-time best effort. */
function placeClassCardinalityLabels(relationships: PositionedClassRelationship[], classes: PositionedClassNode[], style: ResolvedRenderStyle, width: number, height: number, extraObstacles: readonly Rectangle[] = [], preserveExisting = false): void {
  if (!relationships.some(relationship => relationship.fromCardinality || relationship.toCardinality)) return
  // Not rectanglesOverlap: a namespace band can have zero height, and this form
  // never counts a degenerate box as overlapping.
  const strictIntersects = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)
  const intersects = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5
  const obstacles: Rectangle[] = classes.map(item => rectangleFromEdges(
    item.x - 1,
    item.y - 1,
    item.x + item.width + 1,
    item.y + item.height + 1,
  ))
  for (const relationship of relationships) {
    if (!relationship.label || !relationship.labelPosition) continue
    const metrics = classTextBlock(resolveLabelContent(relationship.label, relationship.labelContent), style, 'edge')
    obstacles.push(rectangleFromEdges(
      relationship.labelPosition.x - metrics.width / 2 - 2,
      relationship.labelPosition.y - 8 - metrics.height / 2 - 2,
      relationship.labelPosition.x + metrics.width / 2 + 2,
      relationship.labelPosition.y - 8 + metrics.height / 2 + 2,
    ))
  }

  const allocate = (text: DisplayTextInput, endpoint: Point, toward: Point, preferred?: Point): Point => {
    const metrics = preparePixelText(text, { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing })
    const halfW = metrics.width / 2 + 2
    const halfH = metrics.height / 2 + 2
    const accepted = (box: Rectangle): boolean => box.x >= 0 && box.y >= 0 && box.right <= width && box.bottom <= height && obstacles.every(obstacle => !intersects(box, obstacle)) && extraObstacles.every(obstacle => !strictIntersects(box, obstacle))
    if (preserveExisting && preferred) {
      const box = rectangleFromEdges(preferred.x - halfW, preferred.y - halfH, preferred.x + halfW, preferred.y + halfH)
      if (accepted(box)) {
        obstacles.push(box)
        return preferred
      }
    }
    const candidates: Array<{ point: Point; box: Rectangle }> = []
    for (const point of classEndpointTextCandidates(endpoint, toward)) {
      const box = rectangleFromEdges(point.x - halfW, point.y - halfH, point.x + halfW, point.y + halfH)
      candidates.push({ point, box })
      if (accepted(box)) {
        obstacles.push(box)
        return point
      }
    }
    // Extremely small canvases may have no perfect slot. Choose the stable
    // candidate with the fewest collisions; normal and stress layouts never
    // reach this fallback, but it keeps malformed/degenerate input renderable.
    if (preserveExisting) throw new LayoutCertificationError([{ strategy: 'class-owned-cardinality', violations: ['No collision-free endpoint text seat in the existing bounded candidates'] }])
    const fallback = candidates.map(candidate => ({ ...candidate, collisions: obstacles.filter(obstacle => intersects(candidate.box, obstacle)).length })).sort((a, b) => a.collisions - b.collisions || a.point.y - b.point.y || a.point.x - b.point.x)[0] ?? {
      point: endpoint,
      box: rectangleFromEdges(endpoint.x, endpoint.y, endpoint.x, endpoint.y),
    }
    obstacles.push(fallback.box)
    return fallback.point
  }

  for (const relationship of relationships) {
    if (relationship.points.length < 2) continue
    if (relationship.fromCardinality) {
      relationship.fromCardinalityPosition = allocate(resolveLabelContent(relationship.fromCardinality, relationship.fromCardinalityContent), relationship.points[0]!, relationship.points[1]!, relationship.fromCardinalityPosition)
    }
    if (relationship.toCardinality) {
      const last = relationship.points.length - 1
      relationship.toCardinalityPosition = allocate(resolveLabelContent(relationship.toCardinality, relationship.toCardinalityContent), relationship.points[last]!, relationship.points[last - 1]!, relationship.toCardinalityPosition)
    }
  }
}

/** Class pairs that must be drawn bent before ELK placement is refused. */
const CLASS_ELK_BENT_PAIR_LIMIT = 400

/**
 * Refuse, before ELK places anything, a relationship graph too dense for the
 * final sharp-contact admission (assertFinalClassSharpContacts). That check
 * projects and validates every route point against the request's shared
 * 400000-operation ledger; dense ELK tables spend 850-1350 operations per
 * relationship there, so 400 bent pairs (which imply 604 or more pairs) cannot
 * be admitted; the densest table that renders, 19 x 19, has 145. A straight route is one axis-parallel segment: no two vertical
 * ones cross, nor two horizontal ones, so the pairs joined straight form two
 * plane graphs, at most 2(3V - 6) pairs over V classes. Every other related
 * pair is drawn bent. Rounded routes skip that admission and are not counted.
 */
function assertClassElkRouteWork(diagram: ClassDiagram, style: ResolvedRenderStyle): void {
  if (style.edgeBendRadius !== 0) return
  const partners = new Map<string, Set<string>>()
  let pairs = 0
  for (const { from, to } of diagram.relationships) {
    if (from === to) continue
    const [low, high] = from < to ? [from, to] : [to, from]
    let seen = partners.get(low)
    if (!seen) partners.set(low, seen = new Set())
    if (!partners.has(high)) partners.set(high, new Set())
    if (!seen.has(high)) { seen.add(high); pairs++ }
  }
  if (partners.size >= 3 && pairs - (6 * partners.size - 12) >= CLASS_ELK_BENT_PAIR_LIMIT) throw new ClassLayoutWorkLimitError()
}

/**
 * Lay out measured Class cards with ELK.
 */
export function layoutClassDiagram(diagram: ClassDiagram, options: RenderOptions = {}, styleFace?: Readonly<InternalStyleFace>, paintBackendId?: string): PositionedClassDiagram {
  assertClassDiagramWork(diagram)
  // Every admission check charges this one ledger. A refusal raised once
  // it is spent reports the size
  // limit the diagram exceeded, not a failed certification.
  const inkWork = createClassMarkerAdmissionWork()
  try {
    return layoutClassDiagramWithin(inkWork, diagram, options, styleFace, paintBackendId)
  } catch (error) {
    const failure = publicClassCertificationError(error)
    if (failure instanceof LayoutCertificationError && inkWork.exhausted) throw new ClassLayoutWorkLimitError({ cause: failure })
    throw failure
  } finally {
    observeWork('class-layout-admission', inkWork.operations)
  }
}

function publicClassCertificationError(error: unknown): unknown {
  return error instanceof ClassHeaderRouteCapacityError ? new LayoutCertificationError(error.attempts) : error
}

function layoutClassDiagramWithin(inkWork: ClassMarkerAdmissionWork, diagram: ClassDiagram, options: RenderOptions, styleFace?: Readonly<InternalStyleFace>, paintBackendId?: string): PositionedClassDiagram {
  const style = resolveRenderStyle(options, CLASS_STYLE_DEFAULTS, styleFace)
  // Marker overlays from the default backends are canonical. Sketch notes can
  // extend outside the crisp note envelope, so they cannot prove final non-restoration.
  const canonicalMarkers = paintBackendId === undefined || paintBackendId === 'backend:default' || ((paintBackendId === 'backend:rough' || paintBackendId === 'backend:hybrid') && diagram.notes.length === 0)
  // Resolve once from the canonical request options.
  const hasMarkers = diagram.relationships.some(rel => rel.markerAt !== 'none')
  const markerAdmission = canonicalMarkers && hasMarkers ? { colors: Object.freeze(resolveDiagramColors(options, options.mermaidConfig ?? {})), work: inkWork } : undefined
  if (diagram.classes.length === 0 && !diagram.namespaces.length && !diagram.notes.length) {
    const empty = (): PositionedClassDiagram => withClassTitle({ width: 0, height: 0, accessibilityTitle: diagram.accessibilityTitle, accessibilityDescription: diagram.accessibilityDescription, classes: [], relationships: [], notes: [], namespaces: [] }, diagram.title, style)
    return runElkGraphBackend(options, empty)
  }
  const classSizes = measureClassCards(diagram, style)
  let titles: Map<string, string> = new Map()
  return runElkGraphBackend(
    options,
    () => {
      assertClassElkRouteWork(diagram, style)
      // Wrapped namespace headers retain the existing bounded ELK sizing loop.
      let result: PositionedClassDiagram | undefined
      let headerInsets: ReadonlyMap<string, number> = new Map()
      let elkSizes = classSizes
      let headerFailures: LayoutCertificationError[] | undefined
      try {
        for (let pass = 0; pass < 3; pass++) {
          const { elkGraph, namespaceLayouts } = buildClassElkGraph(diagram, options, elkSizes, styleFace, titles, headerInsets)
          // Freestanding notes need no engine work when there is no graph to place.
          const elkResult = elkGraph.children?.length || elkGraph.edges?.length ? elkLayoutSync(elkGraph) : { ...elkGraph, width: 0, height: 0 }
          result = extractClassLayout(projectClassElkPlacement(elkResult, namespaceLayouts), diagram, elkSizes, style, titles)
          const wrapped = wrappedNamespaceTitles(result.namespaces, diagram.relationships, style)
          const nextInsets = result.namespaces.length ? classMarkerHeaderInsets(result, style, headerInsets, inkWork) : headerInsets
          const minimums = markerAdmission ? classElkMarkerMinimums(result, style, markerAdmission.work) : new Map()
          let nextSizes = elkSizes
          for (const [id, minimum] of minimums) {
            const size = elkSizes.get(id)!
            const width = Math.max(size.width, minimum.width),
              height = Math.max(size.height, minimum.height)
            if (width === size.width && height === size.height) continue
            if (nextSizes === elkSizes) nextSizes = new Map(elkSizes)
            nextSizes.set(id, { ...size, width, height, methodHeight: size.methodHeight + height - size.height })
          }
          if (nextSizes === elkSizes && wrapped.size === titles.size && [...wrapped].every(([path, title]) => titles.get(path) === title) && nextInsets.size === headerInsets.size && [...nextInsets].every(([id, inset]) => headerInsets.get(id) === inset)) {
            if (pass === 2) break
            try {
              return finishClassLayout(result, diagram, style, markerAdmission, inkWork, paintBackendId === undefined || paintBackendId === 'backend:default')
            } catch (error) {
              // Only an actual remaining header crossing may spend another
              // pass from this request's existing three-pass allowance.
              if (inkWork.exhausted || !(error instanceof ClassHeaderRouteCapacityError)) throw error
              // Finishing mutates its private routes. Reproject the same ELK
              // result so capacity counts the original authored incidences.
              ;(headerFailures ??= []).push(error)
              const original = extractClassLayout(projectClassElkPlacement(elkResult, namespaceLayouts), diagram, elkSizes, style, titles)
              const retryInsets = classMarkerHeaderInsets(original, style, headerInsets, inkWork, true)
              if (![...retryInsets].some(([id, inset]) => inset > (headerInsets.get(id) ?? style.groupPaddingY))) throw error
              headerInsets = retryInsets
              continue
            }
          }
          titles = wrapped
          headerInsets = nextInsets
          elkSizes = nextSizes
        }
        return finishClassLayout(result!, diagram, style, markerAdmission, inkWork, paintBackendId === undefined || paintBackendId === 'backend:default')
      } catch (error) {
        const prior = headerFailures?.filter(previous => previous !== error)
        if (prior?.length && error instanceof LayoutCertificationError) {
          const failure = new LayoutCertificationError([...prior.flatMap(previous => previous.attempts), ...error.attempts])
          failure.cause = publicClassCertificationError(error)
          throw failure
        }
        throw error
      }
    },
  )
}

function finishClassLayout(positioned: PositionedClassDiagram, diagram: ClassDiagram, style: ResolvedRenderStyle, markerAdmission?: { colors: ReturnType<typeof resolveDiagramColors>; work: ClassMarkerAdmissionWork }, inkWork?: ClassMarkerAdmissionWork, literalRectangles = false): PositionedClassDiagram {
  for (const cls of positioned!.classes) {
    cls.labelBlock = classTextBlock(resolveLabelContent(cls.label, cls.labelContent), style, 'node')
    cls.attributeBlocks = cls.attributes.map(classMemberBlock)
    cls.methodBlocks = cls.methods.map(classMemberBlock)
    if (cls.annotation !== undefined) cls.annotationBlock = classAnnotationBlock(cls.annotation)
  }
  for (const ns of positioned!.namespaces) ns.labelBlock = namespaceTitleBlock(ns, positioned!.namespaces, diagram.relationships, style)
  for (const note of positioned!.notes) note.textBlock = preparePixelText(resolveLabelContent(note.text, note.textContent), { fontSize: 12, fontWeight: 400 })
  for (const rel of positioned!.relationships) {
    if (rel.label !== undefined) rel.labelBlock = classTextBlock(resolveLabelContent(rel.label, rel.labelContent), style, 'edge')
    for (const side of ['from', 'to'] as const) {
      const text = rel[`${side}Cardinality`]
      if (text !== undefined) rel[`${side}CardinalityBlock`] = preparePixelText(resolveLabelContent(text, rel[`${side}CardinalityContent`]), { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing })
    }
  }
  const endpointChanges = literalRectangles && inkWork ? constructClassElkSelfContacts(positioned, style, inkWork) : undefined
  const contacts = retainClassRectangleContacts(positioned, inkWork)
  const result = withClassTitle(positioned!, diagram.title, style)
  if (result.classes.some(node => node.isInterface)) {
    const interfaces = new Map(result.classes.filter(node => node.isInterface).map(node => [node.id, node]))
    // Public nodes report the visible glyph, not its invisible label anchor.
    // Use the same descriptor and connector geometry authority as the Scene;
    // like class frames, node boxes exclude their border stroke.
    const marker = { ...classInterfaceMarker('none'), paint: { fill: 'none', stroke: 'none', strokeWidth: '0' } }
    for (const relation of result.relationships) {
      const source = interfaces.get(relation.from),
        target = interfaces.get(relation.to)
      if (!source && !target) continue
      const mark = connector({ id: 'interface-projection', role: 'relationship', geometry: { kind: 'polyline', points: relation.points }, lineStyle: 'solid', paint: { strokeWidth: String(style.lineWidth) }, markers: { ...(source ? { start: marker } : {}), ...(target ? { end: marker } : {}) } })
      for (const region of connectorMarkerPaintRegions(mark)) {
        const node = region.position === 'start' ? source : target,
          box = region.bounds
        if (node && box) node.interfaceBox = { x: box.x, y: box.y, width: box.right - box.x, height: box.bottom - box.y }
      }
    }
  }
  finalizeClassSurfaces(result, style, inkWork, contacts, true, endpointChanges)
  if (markerAdmission) assertClassMarkerMeaning(result, style, markerAdmission.colors, markerAdmission.work)
  return result
}

/** Final geometric admission for Class layout and owned drawing. */
export function finalizeClassOwnedSurfaces(result: PositionedClassDiagram, style: ResolvedRenderStyle, inkWork?: ClassMarkerAdmissionWork, contacts?: readonly ClassRectangleContact[]): void {
  try {
    finalizeClassSurfaces(result, style, inkWork, contacts)
  } catch (error) {
    throw publicClassCertificationError(error)
  }
}

function finalizeClassSurfaces(result: PositionedClassDiagram, style: ResolvedRenderStyle, inkWork?: ClassMarkerAdmissionWork, contacts?: readonly ClassRectangleContact[], stableGeometry = false, endpointChanges?: ReadonlySet<number>): void {
  if (contacts) projectClassRectangleContacts(contacts, inkWork)
  const peerWork=inkWork??createClassMarkerAdmissionWork()
  let numeric:ClassHeaderNumericCapture|undefined
  if(stableGeometry&&style.edgeBendRadius===0&&result.namespaces.length&&result.relationships.length){
    if(!chargeClassMarkerAdmissionWork(peerWork))throw new LayoutCertificationError([{strategy:'class-final-sharp-contacts',violations:['Class final contact capture work limit']}])
    numeric={}
  }
  const seated = seatClassArrivalsBesideTitles(result, style)
  const changed = repairClassHeaderRoutes(result, style, inkWork,numeric)
  for (const ri of seated) changed.add(ri)
  const extra = [...result.namespaces.map(ns => rectangleFromEdges(ns.x, ns.y, ns.x + ns.width, ns.y + ns.headerHeight)), ...result.notes.map(n => rectangleFromEdges(n.x, n.y, n.x + n.width, n.y + n.height))]
  if (result.relationships.some(rel => rel.markerAt !== 'none')) {
    const oldLeft = result.classes[0]?.x, oldTop = result.classes[0]?.y
    repairClassNoteSeats(result, style, CLS.padding, inkWork)
    if (contacts && (result.classes[0]?.x !== oldLeft || result.classes[0]?.y !== oldTop)) projectClassRectangleContacts(contacts, inkWork)
    repairClassAnnotationSeats(result, style, inkWork ?? createClassMarkerAdmissionWork(), changed)
  } else {
    placeClassCardinalityLabels(result.relationships, result.classes, style, result.width, result.height, extra, true)
    const oldLeft = result.classes[0]?.x, oldTop = result.classes[0]?.y
    repairClassNoteSeats(result, style, CLS.padding, inkWork)
    if (contacts && (result.classes[0]?.x !== oldLeft || result.classes[0]?.y !== oldTop)) projectClassRectangleContacts(contacts, inkWork)
  }
  if (!result.relationships.some(rel => rel.markerAt !== 'none') && changed.size) repairClassAnnotationSeats(result, style, inkWork ?? createClassMarkerAdmissionWork(), changed)
  assertClassElkSelfContactsClear(result,style,endpointChanges,peerWork)
  classOwnedSurfaceViolations(result, style, true)
  // The private snapshot has one complete sharp authority. General/live and
  // rounded callers keep their original fresh header-peer validation.
  if(!stableGeometry||style.edgeBendRadius!==0)assertClassHeaderPeersClear(result,changed,style,()=>chargeClassMarkerAdmissionWork(peerWork))
  let seed:OwnedMeasuredRouteNumericSeed|undefined
  if(numeric){
    if(!chargeClassMarkerAdmissionWork(peerWork))throw new LayoutCertificationError([{strategy:'class-final-sharp-contacts',violations:['Class final contact capture work limit']}])
    seed=finalClassHeaderNumericSeed(numeric,result.relationships,style,()=>chargeClassMarkerAdmissionWork(peerWork))
  }
  assertFinalClassSharpContacts(result, style, peerWork, stableGeometry,changed.size>0||!!endpointChanges?.size,seed)
}

/** Title bands and leading note seats translate Number coordinates after the
 * root producer proof. Canonical SVG spelling is not translation-invariant;
 * recheck every final sharp pair against the SAME request's remaining work. */
function assertFinalClassSharpContacts(result: PositionedClassDiagram, style: ResolvedRenderStyle, work: ClassMarkerAdmissionWork, stableGeometry: boolean,validateSegments=false,seed?:OwnedMeasuredRouteNumericSeed): void {
  if (style.edgeBendRadius !== 0 || result.relationships.length < 2&&!(stableGeometry&&validateSegments)) return
  const refuse = (message: string): never => { throw new LayoutCertificationError([{ strategy: 'class-final-sharp-contacts', violations: [message] }]) }
  const pay = (amount = 1): void => {
    for (let i = 0; i < amount; i++) if (!chargeClassMarkerAdmissionWork(work)) refuse('Class final sharp contact work limit')
  }
  // Map/arrays/records and callbacks are local to this immutable final snapshot.
  pay(2 * result.classes.length + 3 * result.relationships.length + 8)
  const indices = new Map(result.classes.map((node, index) => [node.id, index]))
  const input: MeasuredRouteGraph = {
    edges: result.relationships.map(rel => {
      const source = indices.get(rel.from), target = indices.get(rel.to)
      if (source === undefined || target === undefined) refuse('Undeclared final Class endpoint')
      return { source: source!, target: target! }
    }),
    maximumEdgeStrokeWidth: style.lineWidth, maximumEdgeBendRadius: 0,
  }
  const routes = result.relationships.map(rel => ({ points: rel.points, style: 'solid' }))
  pay()
  if(stableGeometry){
    const prepared=createOwnedMeasuredRouteContactValidator(routes,input,pay,pay,validateSegments,seed)
    if(prepared===false)refuse('Final Class routes have unsupported cardinal support')
    const validate=typeof prepared==='function'?prepared:refuse('Class final sharp contact work limit')
    for(let index=0;index+1<routes.length;index++){
      if(!validate(index))refuse('Final Class routes have an uncertified shared contact')
      routes[index]!.style='invisible'
    }
    return
  }
  const pairBudget = measuredRouteContactPairBudget(input)
  let remaining = 0
  for (const route of routes) { pay(); remaining += Math.max(0, route.points.length - 1) }
  for (let index = 0; index + 1 < routes.length; index++) {
    const route = routes[index]!, segments = Math.max(0, route.points.length - 1)
    remaining -= segments
    // Reserve the shared support-separation visit; the scorer charges the
    // remaining predicates only for pairs not proved disjoint.
    pay(pairBudget * segments * remaining + route.points.length + remaining + routes.length)
    if (scoreMeasuredRouteCrossings(route.points, index, routes, input, pay, pay, undefined, pairBudget, stableGeometry) === undefined) refuse('Final Class routes have an uncertified shared contact')
    // Symmetric finite orthogonal pairs were just checked against every later
    // route. No geometry or source field changes during this local traversal.
    route.style = 'invisible'
  }
}

/** The diagram's title takes a band above everything the layout placed. */
function withClassTitle(positioned: PositionedClassDiagram, title: string | undefined, style: ResolvedRenderStyle): PositionedClassDiagram {
  const band = diagramTitleBand(title, style)
  if (!band) return positioned
  if (positioned.width === 0 && positioned.height === 0) return { ...positioned, ...titleOnlyCanvas(band, CLS.padding) }
  const dy = band.height
  for (const cls of positioned.classes) cls.y += dy
  for (const ns of positioned.namespaces) ns.y += dy
  for (const note of positioned.notes) {
    note.y += dy
    if (note.targetY !== undefined) note.targetY += dy
    if (note.noteY !== undefined) note.noteY += dy
  }
  for (const rel of positioned.relationships) {
    for (const point of rel.points) point.y += dy
    for (const position of [rel.labelPosition, rel.fromCardinalityPosition, rel.toCardinalityPosition]) {
      if (position) position.y += dy
    }
  }
  const width = Math.max(positioned.width, band.width + 2 * CLS.padding)
  return { ...positioned, width, height: positioned.height + dy, title: positionDiagramTitle(band, width, CLS.padding) }
}

/** The header text a namespace draws, wrapped to the frame's inner width.
 * When a relationship joins a member to a class outside the namespace, a
 * dotted path also breaks at each dot, as narrow as its widest part: the band
 * beside that title stays free, where the route crosses the header straight
 * to its member (crossesHeaderBesideTitle) instead of running under the
 * title (official Class #21). */
export function namespaceTitleBlock(ns: PositionedClassNamespace, namespaces: readonly PositionedClassNamespace[], relationships: readonly Pick<ClassRelationship, 'from' | 'to'>[], style: ResolvedRenderStyle): PixelTextBlock {
  const room = ns.width - 2 * style.groupLabelPaddingX
  const parts = ns.labelContent ? [] : ns.label.split(/(?<=\.)(?=.)/)
  if (parts.length > 1) {
    const members = new Set<string>()
    const collect = (path: string): void => {
      for (const each of namespaces) {
        if (each.id === path) each.classIds.forEach(id => members.add(id))
        if (each.parentId === path) collect(each.id)
      }
    }
    collect(ns.id)
    if (relationships.some(rel => members.has(rel.from) !== members.has(rel.to))) {
      const widest = Math.max(...parts.map(part => classTextBlock(part, style, 'group').width))
      return classTextBlock(parts.join('​'), style, 'group', Math.min(room, Math.ceil(widest)))
    }
  }
  return classTextBlock(resolveLabelContent(ns.label, ns.labelContent), style, 'group', room)
}

/** Titles of the namespaces whose header text (namespaceTitleBlock) is not
 * their label on one line. */
function wrappedNamespaceTitles(namespaces: readonly PositionedClassNamespace[], relationships: readonly ClassRelationship[], style: ResolvedRenderStyle): Map<string, string> {
  const titles = new Map<string, string>()
  for (const ns of namespaces) {
    const block = namespaceTitleBlock(ns, namespaces, relationships, style)
    const unwrapped = classTextBlock(resolveLabelContent(ns.label, ns.labelContent), style, 'group')
    if (block.text !== unwrapped.text) titles.set(ns.id, block.text)
  }
  return titles
}

/** Calculate the max width of a list of class members (uses mono metrics) */
function maxMemberWidth(members: ClassMember[]): number {
  if (members.length === 0) return 0
  let maxW = 0
  for (const m of members) {
    const w = classMemberBlock(m).width
    if (w > maxW) maxW = w
  }
  return maxW
}
