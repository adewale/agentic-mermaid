import { paintMetadataInputsStable } from '../../../layout/graph-paint-support.ts'
import { graphGroupMetadata, graphNodeMetadata } from '../../../layout/positioned-values.ts'
import type { RouteEdge, RouteGroup, RouteNode } from './model.ts'

type Data = (value: object, key: PropertyKey) => { readonly value: unknown }
type Retain = (value: object, keys: readonly PropertyKey[], exact?: boolean) => () => void

/** Constructor-only source projection. These are the maintained producer's
 * actual metadata records, with no node/frame/route coordinate fields. */
export function captureRoutePaintMetadata(input: {
  readonly nodes: readonly RouteNode[]; readonly edges: readonly RouteEdge[]; readonly groups: readonly RouteGroup[]; readonly roots: readonly number[]
  readonly style: object; readonly data: Data; readonly retain: Retain; readonly guards: Array<() => void>
}): { stable(): boolean; group(at: number): object } {
  const { data, retain, guards } = input
  const content = (value: unknown): void => {
    if (!value) return
    if (typeof value !== 'object') throw new TypeError('Complete route label metadata is unavailable')
    // ownedLabelContent spreads this wrapper and prepares its display input.
    // Admit descriptors before that maintained producer can read any of them.
    guards.push(retain(value, [...Reflect.ownKeys(value), 'prepared'], true))
    const plan = data(value, 'prepared').value
    if (!paintMetadataInputsStable([plan])) throw new TypeError('Complete route display metadata is unavailable')
  }
  const nodes = input.nodes.map(node => {
    const source = node.source
    guards.push(retain(source, ['label', 'labelContent', 'labelBlock', 'borders', 'floatingNoteId', 'semanticShape', 'icon', 'image', 'imageFrame', 'iconForm', 'href']))
    content(data(source, 'labelContent').value)
    if (node.classNames) guards.push(retain(node.classNames, Reflect.ownKeys(node.classNames), true))
    const metadata = graphNodeMetadata(source.id, source, node.inlineStyle, node.classNames)
    return { ...metadata.beforeGeometry, ...metadata.afterGeometry,
      ...(!source.labelBlock ? { labelBlock: node.labelBlock } : {}),
      ...(node.iconFallbackBlock ? { iconFallbackBlock: node.iconFallbackBlock } : {}),
    }
  })
  const records = new Map<number, object>(), byId = new Map<string, object>()
  const group = (at: number): object => {
    const prior = records.get(at)
    if (prior) return prior
    const row = input.groups[at]!, source = row.source
    guards.push(retain(source, ['label', 'labelContent', 'headerMinHeight', 'concurrencyRegion']))
    content(data(source, 'labelContent').value)
    const metadata = graphGroupMetadata(source.id, source, row.labelBlock, row.inlineStyle)
    const record = { ...metadata.beforeGeometry, children: row.children.map(group), ...metadata.afterGeometry, headerHeight: row.headerHeight }
    records.set(at, record)
    return record
  }
  const visit = (values: readonly number[]): void => { for (const at of values) { byId.set(input.groups[at]!.source.id, group(at)); visit(input.groups[at]!.children) } }
  visit(input.roots)
  // The self-loop source passes [...groupMap.values()], whose children point
  // to those same records. Preserve both its flattened order and its aliases.
  const groups = [...byId.values()]
  const stable = () => {
    const edges: object[] = []
    for (const row of input.edges) {
      const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(row.presentation)
      if (Reflect.ownKeys(descriptors).some(key => !('value' in descriptors[key]!))) return false
      if (row.labelBlock) descriptors.labelBlock = { value: row.labelBlock, enumerable: true }
      const edge = Object.create(Object.getPrototypeOf(row.presentation), descriptors)
      edges.push(edge)
    }
    return paintMetadataInputsStable([nodes, edges, groups, input.style])
  }
  return { stable, group(at) { const value = records.get(at); if (!value) throw new TypeError('Missing actual group metadata projection'); return value } }
}
