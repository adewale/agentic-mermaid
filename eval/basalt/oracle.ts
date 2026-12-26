// Exact geometry snapshots and producer provenance for evaluation tools
// (bench.ts, the route tests). The per-pass parity capture that also lived
// here (capture.ts, compare.ts) went with the old Flowchart/State layout
// (decision 78).
import { execFileSync } from 'node:child_process'
import type { RouteStorage } from '../../src/basalt/graph/route/model.ts'
import { ownedLabelContent } from '../../src/layout/positioned-metadata.ts'

export type Value = null | boolean | number | string | Value[] | { [key: string]: Value }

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

/** The precise producer revision, not the revision of the harness invoking it. */
export function revision(root: string): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
}

export function trackedChanges(root: string): string[] {
  return execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean)
}

/** Evaluation projection only. Runtime route consumers read slab primitives;
 * this does not create a positioned runtime or run any legacy route pass. */
export function routeGeometry(state: RouteStorage, nodesFrozen = false): Value {
  const { placement } = state
  const rectangle = (at: number) => { const { x, y, width, height } = state.box(at); return { x, y, width, height } }
  const group = (at: number): unknown => {
    const value = state.groups[at]!, source = value.source
    return { id: placement.nodes[value.placed]!.id, label: source.label ?? '', labelBlock: value.labelBlock,
      ...(source.labelContent ? { labelContent: ownedLabelContent(source.labelContent) } : {}), ...rectangle(value.box), children: value.children.map(group),
      ...(source.headerMinHeight !== undefined ? { headerMinHeight: source.headerMinHeight } : {}), ...(source.concurrencyRegion ? { concurrencyRegion: true } : {}),
      ...(value.inlineStyle ? { inlineStyle: value.inlineStyle } : {}), headerHeight: value.headerHeight,
    }
  }
  return snapshot({
    nodes: state.nodes.map(value => { const source = value.source; return { id: placement.nodes[value.placed]!.id, label: source.label,
      ...(source.labelContent ? { labelContent: ownedLabelContent(source.labelContent) } : {}), labelBlock: value.labelBlock, shape: source.shape,
      ...(source.borders !== undefined ? { borders: source.borders } : {}), ...(source.floatingNoteId !== undefined ? { floatingNoteId: source.floatingNoteId } : {}), ...(source.semanticShape !== undefined ? { semanticShape: source.semanticShape } : {}),
      ...rectangle(value.box), inlineStyle: value.inlineStyle, classNames: value.classNames,
      ...(source.icon ? { icon: source.icon } : {}), ...(source.image ? { image: source.image } : {}), ...(source.imageFrame ? { imageFrame: source.imageFrame } : {}), ...(source.iconForm ? { iconForm: source.iconForm } : {}), ...(source.href ? { href: source.href } : {}),
      ...(value.iconFallbackBlock ? { iconFallbackBlock: value.iconFallbackBlock } : {}),
    } }),
    edges: state.edges.map(value => ({ ...value.presentation, points: state.pathPoints(value.path), labelPosition: value.label === undefined ? undefined : state.point(value.label), ...(value.labelBlock ? { labelBlock: value.labelBlock } : {}) })),
    groups: state.groupRoots.map(group), notes: state.notes.map(note => ({ ...note.source, ...(note.across ? { across: true } : {}), textBlock: note.textBlock, ...rectangle(note.box) })), frozen: nodesFrozen,
  })
}
