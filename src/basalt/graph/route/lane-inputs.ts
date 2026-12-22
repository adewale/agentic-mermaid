import type { Direction, MermaidGraph, Point, PositionedGroup, RouteCertificate, RouteClass } from '../../../types.ts'
import { classifyRoutes } from '../../../layout/route-classification.ts'
import type { LabelMetricsStyle } from '../../../layout/route-geometry.ts'
import { isImmutablePixelTextPart, isRetainedPixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import type { RouteCheckpoint, RouteEdge, RouteGroup, RouteLayoutEdge, RouteLayoutInputs, RouteLayoutNode, RouteNode } from './model.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import { captureRoutePaintMetadata } from './paint-metadata.ts'

import type { BundleRouteGeometry } from '../../../layout/bundle-routes.ts'

/** Mutable authority is internal and separate from authenticated readonly facts. */
export interface RouteProducerAccess {
  /** Bound to the constructor's genuine working contraction; no caller flag. */
  publishJunctionExpansion(): void
  setRoute(at: number, values: readonly Point[]): void
  setLabel(at: number, value: Point | undefined): void
  setRouteCertificate(at: number, certificate: RouteCertificate): void
  clearRouteCertificate(at: number): void
  bundleBeforeRewrite(at: number): BundleRouteGeometry | undefined
  retainBundleAfterRewrite(at: number, before: BundleRouteGeometry | undefined): void
  beginSourceValueCopy(): { publish(pointsChanged: (at: number) => boolean, labelChanged: (at: number) => boolean): void }
  captureSourceAnchorDecisions(): () => void
  /** Source12/13's unregistered, points-only private copy. Nothing is
   * published outside this synchronous scope, including on failure. */
  withPointCopy<T>(run: () => T, stage?: () => void): T
  checkpoint(): RouteCheckpoint
  commit(frame: RouteCheckpoint): void
  rollback(frame: RouteCheckpoint): void
}

type Field = { readonly owner?: object; readonly value: unknown; readonly present: boolean }
type Data = (value: object, key: PropertyKey) => Field
type Retain = (value: object, keys: readonly PropertyKey[], exactKeys?: boolean) => () => void
export interface RouteLaneGroup {
  readonly owner: number
  readonly box: number
  readonly id: string
  readonly headerHeight: number
  readonly labelBlock: PixelTextBlock
  readonly concurrencyRegion?: true
  readonly children: readonly number[]
  /** Actual pre-pipeline metadata projection, including inherited data/absence. */
  readonly nodeIds?: readonly string[]
  readonly sideHeader?: PositionedGroup['sideHeader']
  readonly inlineStyle?: Readonly<Record<string, string>>
}
export interface RouteLaneNode extends RouteLayoutNode { readonly labelBlock?: PixelTextBlock }
export interface RouteLaneEdge extends RouteLayoutEdge { readonly presentation: Readonly<RouteEdge['presentation']> }
/** Authenticated facts for the actual lane producer/auditor. Geometry and
 * claims stay live; these rows contain only metadata and primitive handles. */
export interface RouteLaneInputs extends Omit<RouteLayoutInputs, 'edges' | 'nodes'> {
  readonly nodes: readonly RouteLaneNode[]
  readonly edges: readonly RouteLaneEdge[]
  readonly groups: readonly RouteLaneGroup[]
  readonly groupRoots: readonly number[]
  readonly style: Readonly<LabelMetricsStyle & Partial<Pick<ResolvedRenderStyle, 'nodeFillColor' | 'nodeBorderColor' | 'groupLineWidth' | 'cornerRadius'>> & { groupLabelPaddingX?: number }>
  readonly direction: Direction
  readonly mergeEdges: boolean
  /** Actual semantic classifier result; the audit uses final claims instead. */
  readonly producerClasses: readonly RouteClass[]
  point(at: number): Point
  pathPoints(path: number): Point[]
  sourceReferences(at: number): Readonly<{ points: object; vertices: readonly object[]; label?: object }>
  hasConstructed(at: number): boolean
  isBundled(at: number): boolean
  ownsInputs(): boolean
  metadataStable(): boolean
  verify(): void
}
/** Immutable own facts captured only at an actual private presentation birth.
 * Nested values and inherited/missing properties remain live facts. */
export interface RoutePresentationOwnData {
  readonly presentation: RouteEdge['presentation']
  readonly keys: readonly PropertyKey[]
  readonly enumerable: readonly PropertyKey[]
  readonly fields: readonly Readonly<{ key: PropertyKey; value: unknown }>[]
}
interface LaneCapture {
  readonly base: RouteLayoutInputs
  readonly graph: MermaidGraph
  readonly nodes: readonly RouteNode[]
  readonly edges: readonly RouteEdge[]
  readonly groups: readonly RouteGroup[]
  readonly roots: readonly number[]
  readonly style: RouteLaneInputs['style']
  readonly direction: Direction
  readonly mergeEdges: boolean
  readonly data: Data
  readonly retain: Retain
  readonly verifyBase: () => void
  readonly presentationOwnData: (at: number) => RoutePresentationOwnData | undefined
  readonly point: RouteLaneInputs['point']
  readonly pathPoints: RouteLaneInputs['pathPoints']
  readonly sourceReferences: RouteLaneInputs['sourceReferences']
  readonly hasConstructed: (at: number) => boolean
  readonly isBundled: (at: number) => boolean
  readonly ownsInputs: () => boolean
}
const terminalFields = ['id', 'source', 'target', 'edgeIndex', 'style', 'label', 'labelContent', 'curve', 'animate', 'animation', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'inlineStyle', 'classNames'] as const
const styleFields = ['edgeLabelFontSize', 'edgeLabelFontWeight', 'edgeTextTransform', 'edgeLetterSpacing', 'lineWidth', 'nodeLineWidth', 'edgeStrokeColor', 'edgeBendRadius', 'groupLabelPaddingX', 'nodeFillColor', 'nodeBorderColor', 'groupLineWidth', 'cornerRadius'] as const
function unknownFacts(): never { throw new TypeError('Complete route lane facts are unavailable or changed') }
function prepared(block: PixelTextBlock | undefined): block is PixelTextBlock {
  if (!block || !isImmutablePixelTextPart(block) || !isRetainedPixelText(block)) return false
  const unit = Object.getOwnPropertyDescriptor(block, 'unit'), width = Object.getOwnPropertyDescriptor(block, 'width'), height = Object.getOwnPropertyDescriptor(block, 'height')
  return !!unit && 'value' in unit && unit.value === 'px' && !!width && 'value' in width && typeof width.value === 'number' && Number.isFinite(width.value) && width.value >= 0
    && !!height && 'value' in height && typeof height.value === 'number' && Number.isFinite(height.value) && height.value >= 0
}
const enumerable = (value: object): string[] => { const keys: string[] = []; for (const key in value) keys.push(key); return keys }

/** Called only by the constructor's actual publication seal. Unsupported
 * complete facts never prevent use of the established partial layout reader. */
export function captureRouteLaneInputs(input: LaneCapture): RouteLaneInputs {
  if (typeof input.mergeEdges !== 'boolean') unknownFacts()
  const { data, retain, base } = input, guards: Array<() => void> = []
  const field = <T extends object, K extends keyof T & string>(value: T, key: K): T[K] => data(value, key).value as T[K]
  const nodeCount = input.nodes.length, edgeCount = input.edges.length, groupCount = input.groups.length
  guards.push(retain(input.graph, ['edges', 'subgraphs']))
  // Admit the exact authored topology before invoking its unchanged semantic
  // classifier. The roster and its iteration cannot run authored accessors.
  const array = (value: unknown, methods: readonly ('map' | 'flatMap')[] = []): unknown[] => {
    if (!Array.isArray(value)) unknownFacts()
    const keys: PropertyKey[] = [...Object.getOwnPropertyNames(value), ...Array.from({ length: value.length }, (_, at) => String(at)), Symbol.iterator]
    for (const key of [Symbol.iterator, ...methods, ...(methods.length ? ['constructor'] : [])]) {
      const expected = key === Symbol.iterator ? Array.prototype[Symbol.iterator] : key === 'constructor' ? Array : Array.prototype[key as 'map' | 'flatMap']
      if (data(value, key).value !== expected) unknownFacts()
      keys.push(key)
    }
    guards.push(retain(value, keys, true))
    return value
  }
  const authored = array(data(input.graph, 'edges').value, ['map', 'flatMap'])
  for (let at = 0; at < authored.length; at++) {
    const edge = data(authored, String(at)).value
    if (!edge || typeof edge !== 'object') unknownFacts()
    guards.push(retain(edge, ['source', 'target']))
  }
  const scopes = new Set<object>()
  const scope = (values: unknown): void => {
    const groups = array(values)
    if (scopes.has(groups)) unknownFacts()
    scopes.add(groups)
    for (let at = 0; at < groups.length; at++) {
      const group = data(groups, String(at)).value
      if (!group || typeof group !== 'object') unknownFacts()
      guards.push(retain(group, ['id', 'nodeIds', 'children']))
      const members = array(data(group, 'nodeIds').value)
      for (let index = 0; index < members.length; index++) if (typeof data(members, String(index)).value !== 'string') unknownFacts()
      scope(data(group, 'children').value)
    }
    scopes.delete(groups)
  }
  scope(data(input.graph, 'subgraphs').value)
  const producerClasses = Object.freeze(classifyRoutes(input.graph))
  if (!Object.isFrozen(input.style)) unknownFacts()
  guards.push(retain(input.style, [...new Set([...Object.getOwnPropertyNames(input.style), ...styleFields])], true))
  const nodes: readonly RouteLaneNode[] = Object.freeze(input.nodes.map((node, at) => {
    if (node.inlineStyle) guards.push(retain(node.inlineStyle, ['fill', 'stroke', 'stroke-width']))
    if (node.labelBlock !== undefined && !prepared(node.labelBlock) || node.iconFallbackBlock !== undefined && !prepared(node.iconFallbackBlock)) unknownFacts()
    return Object.freeze({ ...base.nodes[at]!, ...(node.labelBlock !== undefined ? { labelBlock: node.labelBlock } : {}), ...(node.inlineStyle ? { inlineStyle: node.inlineStyle } : {}) })
  }))
  const styles = [...new Set(input.edges.flatMap(edge => field(edge.presentation, 'inlineStyle') ? [field(edge.presentation, 'inlineStyle')!] : []))]
  const styleKeys = [...new Set(styles.flatMap(style => enumerable(style)))]
  for (const style of styles) {
    const keys = enumerable(style), keep = retain(style, [...new Set([...Object.getOwnPropertyNames(style), ...styleKeys, 'stroke', 'stroke-width'])], true)
    // paintsAlike uses both for..in order and `key in otherStyle`; retain
    // missing cross-style keys too, including non-enumerable inherited data.
    guards.push(() => { keep(); const current = enumerable(style); if (current.length !== keys.length || current.some((key, at) => key !== keys[at])) unknownFacts() })
  }
  const edges: readonly RouteLaneEdge[] = Object.freeze(input.edges.map((row, at) => {
    const presentation = row.presentation, prototype = Object.getPrototypeOf(presentation)
    const keys = [...new Set([...Reflect.ownKeys(presentation).filter(key => key !== 'routeCertificate'), ...terminalFields])]
    const fields = keys.map(key => [key, data(presentation, key)] as const)
    const ownKeys = Reflect.ownKeys(presentation).filter(key => key !== 'routeCertificate')
    const ownEnumerable = Reflect.ownKeys(presentation).filter(key => key !== 'routeCertificate' && Object.getOwnPropertyDescriptor(presentation, key)!.enumerable)
    const source = base.edges[at]!
    if (field(presentation, 'label') && !prepared(source.labelBlock)) unknownFacts()
    const classes = field(presentation, 'classNames')
    if (classes) {
      if (!Array.isArray(classes)) unknownFacts()
      guards.push(retain(classes, [...new Set([...Object.getOwnPropertyNames(classes), 'length', ...Array.from({ length: classes.length }, (_, index) => String(index))])], true))
    }
    let checkedOwn: RoutePresentationOwnData | undefined
    let inherited: readonly (readonly [PropertyKey, Field])[] = []
    let ownClaim = false
    const verify = () => {
      const current = input.edges[at]
      if (!current || current.owner !== row.owner || current.path !== row.path || current.sourceIndex !== row.sourceIndex || Object.getPrototypeOf(current.presentation) !== prototype) unknownFacts()
      const own = input.presentationOwnData(at)
      if (own && own.presentation === current.presentation) {
        // Use this lane's captured occurrence getter as well as the current
        // private tuple, so append/rollback ABA cannot substitute a new row.
        void source.label
        if (checkedOwn !== own) {
          const currentKeys = own.keys.filter(key => key !== 'routeCertificate'), currentEnumerable = own.enumerable.filter(key => key !== 'routeCertificate')
          if (currentKeys.length !== ownKeys.length || currentKeys.some((key, index) => key !== ownKeys[index]) || currentEnumerable.length !== ownEnumerable.length || currentEnumerable.some((key, index) => key !== ownEnumerable[index])) unknownFacts()
          const live: Array<readonly [PropertyKey, Field]> = []
          for (const [key, before] of fields) {
            const fixed = own.fields.find(field => field.key === key)
            if (!fixed) { live.push([key, before]); continue }
            const owner = before.owner === presentation ? current.presentation : before.owner
            if (!before.present || owner !== current.presentation || fixed.value !== before.value) unknownFacts()
          }
          inherited = live
          ownClaim = own.fields.some(field => field.key === 'routeCertificate')
          checkedOwn = own
        }
        // A frozen literal fixes its OWN data/key programme only. Missing and
        // inherited facts still resolve their actual mutable prototype chain.
        for (const [key, before] of inherited) {
          const actual = data(current.presentation, key), owner = before.owner === presentation ? current.presentation : before.owner
          if (actual.present !== before.present || actual.owner !== owner || actual.value !== before.value) unknownFacts()
        }
        if (!ownClaim) data(current.presentation, 'routeCertificate')
        return
      }
      const currentKeys = Reflect.ownKeys(current.presentation).filter(key => key !== 'routeCertificate'), currentEnumerable = Reflect.ownKeys(current.presentation).filter(key => key !== 'routeCertificate' && Object.getOwnPropertyDescriptor(current.presentation, key)!.enumerable)
      if (currentKeys.length !== ownKeys.length || currentKeys.some((key, index) => key !== ownKeys[index]) || currentEnumerable.length !== ownEnumerable.length || currentEnumerable.some((key, index) => key !== ownEnumerable[index])) unknownFacts()
      for (const [key, before] of fields) {
        const actual = data(current.presentation, key), owner = before.owner === presentation ? current.presentation : before.owner
        if (actual.present !== before.present || actual.owner !== owner || actual.value !== before.value) unknownFacts()
      }
      data(current.presentation, 'routeCertificate')
    }
    guards.push(verify)
    return Object.freeze({ owner: source.owner, from: source.from, to: source.to, path: source.path, sourceIndex: source.sourceIndex,
      get presentation() { verify(); return input.edges[at]!.presentation },
      ...(source.labelBlock ? { labelBlock: source.labelBlock } : {}), get label() { return source.label },
      get routeCertificate() { return source.routeCertificate }, ...(source.inlineStrokeWidth !== undefined ? { inlineStrokeWidth: source.inlineStrokeWidth } : {}),
    })
  }))
  const metadata = captureRoutePaintMetadata({ nodes: input.nodes, edges: input.edges, groups: input.groups, roots: input.roots, style: input.style, data, retain, guards })
  const groups: readonly RouteLaneGroup[] = Object.freeze(input.groups.map((row, at) => {
    const sourceMetadata = metadata.group(at), phaseFields: PropertyDescriptorMap = {}
    guards.push(retain(sourceMetadata, ['nodeIds', 'sideHeader']))
    const members = data(sourceMetadata, 'nodeIds'), sideHeader = data(sourceMetadata, 'sideHeader')
    if (members.value !== undefined) {
      if (!Array.isArray(members.value)) unknownFacts()
      const values = members.value
      if (data(values, 'includes').value !== Array.prototype.includes || data(values, 'flatMap').value !== Array.prototype.flatMap || data(values, 'constructor').value !== Array) unknownFacts()
      guards.push(retain(values, [...Reflect.ownKeys(values), 'includes', 'flatMap', 'constructor'], true))
      for (let index = 0; index < values.length; index++) if (typeof data(values, String(index)).value !== 'string') unknownFacts()
    }
    if (sideHeader.value !== undefined) {
      const header = sideHeader.value
      if (!header || typeof header !== 'object') unknownFacts()
      guards.push(retain(header, ['side', 'width']))
      const side = data(header, 'side').value, width = data(header, 'width').value
      if (side !== 'left' && side !== 'right' || typeof width !== 'number' || !Number.isFinite(width) || width < 0) unknownFacts()
    }
    for (const key of ['nodeIds', 'sideHeader']) { const descriptor = Object.getOwnPropertyDescriptor(sourceMetadata, key); if (descriptor) phaseFields[key] = descriptor }
    if (!Object.isFrozen(row.children) || !prepared(row.labelBlock)) unknownFacts()
    const source = row.source, keep = retain(source, ['id', 'concurrencyRegion'])
    if (row.inlineStyle) guards.push(retain(row.inlineStyle, ['stroke', 'stroke-width']))
    const value: RouteLaneGroup = Object.freeze(Object.create(Object.getPrototypeOf(sourceMetadata), { ...Object.getOwnPropertyDescriptors({ owner: row.owner, box: row.box, id: field(source, 'id'), headerHeight: row.headerHeight, labelBlock: row.labelBlock,
      ...(field(source, 'concurrencyRegion') !== undefined ? { concurrencyRegion: field(source, 'concurrencyRegion') } : {}), children: row.children,
      ...(row.inlineStyle ? { inlineStyle: row.inlineStyle } : {}) }), ...phaseFields }))
    guards.push(() => { keep(); if (base.geometry.boxes.owner[row.box] !== row.owner || base.geometry.boxes.role[row.box] !== 'group') unknownFacts() })
    return value
  }))
  const roots = Object.freeze([...input.roots])
  const verify = () => {
    input.verifyBase()
    if (input.nodes.length !== nodeCount || input.edges.length !== edgeCount || input.groups.length !== groupCount || input.roots.length !== roots.length || roots.some((at, index) => at !== input.roots[index])) unknownFacts()
    for (const keep of guards) keep()
  }
  const occurrence = (at: number): void => { if (!Number.isSafeInteger(at) || at < 0 || at >= edgeCount) unknownFacts(); void edges[at]!.routeCertificate }
  verify()
  return Object.freeze({ geometry: base.geometry, index: base.index, identities: base.identities, nodes, edges, groups, groupRoots: roots, style: input.style, direction: input.direction, mergeEdges: input.mergeEdges, producerClasses,
    point: input.point, pathPoints: input.pathPoints, sourceReferences: input.sourceReferences,
    hasConstructed(at: number) { occurrence(at); return input.hasConstructed(at) },
    isBundled(at: number) { occurrence(at); return input.isBundled(at) },
    ownsInputs: input.ownsInputs, metadataStable() { verify(); return metadata.stable() }, verify,
  })
}
