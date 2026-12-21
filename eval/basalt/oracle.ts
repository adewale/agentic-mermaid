import { execFileSync } from 'node:child_process'
import { isAbsolute, relative, resolve } from 'node:path'
import type { ElkNode } from 'elkjs'
import type { DirectPlacement } from '../../src/basalt/graph/place/direct.ts'
import type { RealDiagram } from '../quality/real-diagrams.ts'
import type { LayoutPassContext } from '../../src/layout-engine.ts'
import type { RenderOptions } from '../../src/types.ts'

export type Value = null | boolean | number | string | Value[] | { [key: string]: Value }
export interface PassSnapshot { attempt: number; pass: string; geometry: Value }
export interface PlacementSnapshot { kind: string; geometry: Value }
export interface Capture {
  id: string
  family?: string
  passes: PassSnapshot[]
  placements: PlacementSnapshot[]
  final?: Value
  view?: Value
  error?: string
}
export interface OracleAdapter {
  /** Copy each checkpoint synchronously; never return live slab/positioned views. */
  capture(diagram: RealDiagram, options: RenderOptions): Capture
}

/** Exact numeric values, deterministic object keys, no silent JSON loss.
 * Geometry is never rounded: off-grid coordinates must remain visible. */
export function snapshot(value: unknown): Value {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Non-finite snapshot coordinate: ${value}`)
    return value === 0 ? 0 : value
  }
  if (Array.isArray(value)) return value.map(snapshot)
  if (value instanceof Map) return { $map: [...value].map(([key, item]) => [snapshot(key), snapshot(item)]) }
  if (value instanceof Set) return { $set: [...value].map(snapshot) }
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Array.from(value as unknown as ArrayLike<number>, snapshot)
  if (typeof value === 'object') {
    const result: Record<string, Value> = {}
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key]
      if (item !== undefined) Object.defineProperty(result, key, { value: snapshot(item), enumerable: true })
    }
    return result
  }
  throw new Error(`Unsupported snapshot value: ${typeof value}`)
}

/** The exact post-snap kernel boundary, before family repairs/extraction. Source
 * rosters retain order and identities; ports/labels cannot disappear behind a
 * final positioned graph. Cache disposition is recorded alongside geometry. */
export function placementGeometry(graph: ElkNode): Value {
  const shape = (value: object): Record<string, unknown> => {
    const result: Record<string, unknown> = {}
    if ('id' in value) result.id = value.id
    for (const key of ['x', 'y', 'width', 'height']) result[key] = (value as Record<string, unknown>)[key] ?? 0
    return result
  }
  const labels = (values: ElkNode['labels']) => (values ?? []).map(value => ({ ...shape(value), text: value.text }))
  const node = (value: ElkNode): unknown => ({
    ...shape(value), labels: labels(value.labels),
    ports: (value.ports ?? []).map(port => ({ ...shape(port), labels: labels(port.labels) })),
    edges: (value.edges ?? []).map(edge => ({
      id: edge.id, sources: edge.sources, targets: edge.targets, container: edge.container,
      labels: labels(edge.labels), sections: edge.sections, junctionPoints: edge.junctionPoints,
    })),
    children: (value.children ?? []).map(node),
  })
  return snapshot(node(graph))
}

/** Diagnostic projection of actual retained direct placement. Geometry comes
 * only from the slab; source rosters supply identity and authored iteration. */
export function directPlacementGeometry(placed: DirectPlacement): Value {
  const { boxes, points, paths } = placed.geometry
  const frame = (at: number | undefined): { x: number; y: number } => at === undefined ? { x: 0, y: 0 } : { x: boxes.x[placed.nodes[at]!.box]! / 128, y: boxes.y[placed.nodes[at]!.box]! / 128 }
  const shape = (at: number, parent: number | undefined) => {
    const origin = frame(parent)
    return { x: boxes.x[at]! / 128 - origin.x, y: boxes.y[at]! / 128 - origin.y, width: boxes.width[at]! / 128, height: boxes.height[at]! / 128 }
  }
  const label = (at: number) => {
    const value = placed.labels[at]!
    return { ...(value.id !== undefined ? { id: value.id } : {}), ...shape(value.box, value.frame), ...(value.text !== undefined ? { text: value.text } : {}) }
  }
  const shapeId = (handle: number | undefined): string | undefined => handle === undefined ? undefined : handle < placed.nodes.length ? placed.nodes[handle]!.id : placed.ports[handle - placed.nodes.length]!.id
  const edge = (at: number) => {
    const value = placed.edges[at]!, origin = frame(value.host)
    const point = (index: number) => ({ x: points.x[index]! / 128 - origin.x, y: points.y[index]! / 128 - origin.y })
    let sections: unknown[] | undefined
    if (value.path !== undefined) {
      const start = paths.pointStart[value.path]!, count = paths.pointCount[value.path]!
      sections = [{ id: value.id + '_s0', startPoint: point(start), endPoint: point(start + count - 1), incomingShape: shapeId(value.incomingShape), outgoingShape: shapeId(value.outgoingShape),
        ...(count > 2 ? { bendPoints: Array.from({ length: count - 2 }, (_, i) => point(start + i + 1)) } : {}),
      }]
    }
    return { id: value.id, sources: value.sources.map(shapeId), targets: value.targets.map(shapeId), container: placed.nodes[value.container]!.id, labels: value.labels.map(label), sections,
      ...(value.junctions.length ? { junctionPoints: value.junctions.map(point) } : {}),
    }
  }
  const node = (at: number): unknown => {
    const value = placed.nodes[at]!
    return { id: value.id, ...shape(value.box, value.parent), labels: value.labels.map(label),
      ports: value.ports.map(at => { const port = placed.ports[at]!; return { id: port.id, ...shape(port.box, port.node), labels: port.labels.map(label) } }),
      edges: (value.edges ?? []).map(edge), children: (value.children ?? []).map(node),
    }
  }
  return snapshot(node(placed.root))
}

/** The precise producer revision, not the revision of the harness invoking it. */
export function revision(root: string): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
}

export function trackedChanges(root: string): string[] {
  return execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
}

/** An external or untracked adapter can be explored, but cannot claim that
 * the candidate commit identifies the implementation that was executed. */
export function adapterIsTracked(root: string, adapter: string): boolean {
  const path = relative(root, resolve(adapter))
  if (path === '..' || path.startsWith('../') || isAbsolute(path)) return false
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch { return false }
}

/** Load every production module from the selected checkout. This permits the
 * same harness to compare a frozen oracle and a candidate without aliasing
 * their module-local caches or observation scopes. */
export async function currentAdapter(root: string, onPlacement?: (checkpoint: PlacementSnapshot) => void, onPass?: (checkpoint: PassSnapshot, context: Readonly<LayoutPassContext>) => void): Promise<OracleAdapter> {
  const core = await import(resolve(root, 'src/agent/core.ts')) as typeof import('../../src/agent/core.ts')
  const family = await import(resolve(root, 'src/agent/family-layouts.ts')) as typeof import('../../src/agent/family-layouts.ts')
  const placement = await import(resolve(root, 'src/elk-instance.ts')) as typeof import('../../src/elk-instance.ts')
  if (typeof placement.withElkPlacementObserver !== 'function') throw new Error(`Checkout ${root} has no kernel-grid observation hook; use a revision containing schema 2 placement capture`)
  const passes = await import(resolve(root, 'src/layout/pass.ts')) as typeof import('../../src/layout/pass.ts')
  if (typeof passes.withLayoutPassObserver !== 'function') throw new Error(`Checkout ${root} has no pass observation hook; use a revision containing the Basalt oracle hook`)
  return {
    capture(diagram, options) {
      const result: Capture = { id: diagram.id, family: diagram.family, passes: [], placements: [] }
      const attempts = new Map<object, number>()
      try {
        passes.withLayoutPassObserver((pass, context) => {
          if (!attempts.has(context)) attempts.set(context, attempts.size)
          const graph = context as LayoutPassContext
          const checkpoint = { attempt: attempts.get(context)!, pass, geometry: snapshot({
            nodes: graph.nodes, edges: graph.edges, groups: graph.groups, notes: graph.notes, frozen: graph.frozen,
          }) }
          result.passes.push(checkpoint)
          onPass?.(checkpoint, graph)
        }, () => placement.withElkPlacementObserver(event => {
          const checkpoint = { kind: event.kind, geometry: placementGeometry(event.graph) }
          result.placements.push(checkpoint)
          onPlacement?.(checkpoint)
        }, () => {
          const parsed = core.parseRegisteredMermaid(diagram.source)
          if (!parsed.ok) throw new Error(parsed.error.map(error => error.message).join('; '))
          result.family = parsed.value.kind
          const artifact = family.positionFamilyArtifact(parsed.value, { renderOptions: options, debug: true })
          if (!artifact) throw new Error(`Family ${parsed.value.kind} has no positioned artifact`)
          // Producer decisions and certificates are not geometry. Keep the raw
          // family payload (including prepared text and owned route metadata)
          // so a final-view-only match cannot hide omitted native primitives.
          const { certification, uncertifiedLayout, layoutCost, layoutDecision, ...geometry } = artifact.positioned as typeof artifact.positioned & Record<string, unknown>
          result.final = snapshot(geometry)
          const { paintCertification, certificates, ...view } = artifact.rendered
          result.view = snapshot(view)
        }))
      } catch (error) {
        result.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      }
      return result
    },
  }
}

export interface Difference { path: string; expected?: Value; actual?: Value }

/** First exact difference, retaining array order and distinguishing an absent
 * field from null. No tolerance can turn a small geometry change into a pass. */
export function difference(expected: Value | undefined, actual: Value | undefined, path = '$'): Difference | undefined {
  if (expected === actual) return undefined
  if (expected === undefined || actual === undefined || expected === null || actual === null || typeof expected !== 'object' || typeof actual !== 'object' || Array.isArray(expected) !== Array.isArray(actual)) return { path, expected, actual }
  const left = Object.keys(expected), right = Object.keys(actual)
  for (const key of [...new Set([...left, ...right])]) {
    const next = difference((expected as Record<string, Value>)[key], (actual as Record<string, Value>)[key], `${path}.${key}`)
    if (next) return next
  }
  return undefined
}

/** Only coordinate-bearing fields, not authored chart data or font sizes.
 * Reports raw off-grid values; never snaps them to manufacture equality. */
export function offGrid(value: Value, path = '$', result: { path: string; value: number }[] = []): { path: string; value: number }[] {
  if (value === null || typeof value !== 'object') return result
  for (const [key, item] of Object.entries(value)) {
    if (key === 'dataPosition') continue
    if (/^(x|y|w|h|width|height|headerHeight)$/.test(key) && typeof item === 'number' && !Number.isSafeInteger(item * 128)) result.push({ path: `${path}.${key}`, value: item })
    if (typeof item === 'object' && item !== null) offGrid(item, `${path}.${key}`, result)
  }
  return result
}
