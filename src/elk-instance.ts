import { flattenElkResult, materializeElkResult, type FlatElkResult } from './basalt/graph/place/cache.ts'
import { estimatedResidency } from './experimental/cache-residency.ts'
import { WeightedLru } from './experimental/weighted-lru.ts'
/** Shared synchronous ELK Layered boundary and its existing weighted result cache. */

import type { LayerReuse } from './elk-layered/kernel/graph.ts'
import type { ElkNode } from 'elkjs'
import { assertLayoutGraphWork } from './shared/diagram-limits.ts'
import { measureRenderStage } from './render-stages.ts'
import { elkSolver } from './elk-solver.ts'
import { observeCache } from './performance-observations.ts'
import { fitSizeToLayoutGrid, snapToLayoutGrid } from './shared/layout-grid.ts'

export type ElkPlacementKind = 'cache-hit' | 'cache-miss' | 'cache-disabled' | 'single-node'
export interface ElkPlacementObservation { readonly kind: ElkPlacementKind; readonly graph: ElkNode }
type ElkPlacementObserver = (event: ElkPlacementObservation) => void
let placementObserver: ElkPlacementObserver | undefined

/** Diagnostic-only synchronous scope. Copy geometry in the callback; no live
 * layout object or observer survives the scope, including failures/reentrancy. */
export function withElkPlacementObserver<T>(observer: ElkPlacementObserver, run: () => T): T {
  const previous = placementObserver
  placementObserver = observer
  try {
    const result = run()
    if (result !== null && typeof result === 'object' && 'then' in result && typeof result.then === 'function') {
      void Promise.resolve(result).catch(() => {})
      throw new TypeError('ELK placement observation scopes must be synchronous')
    }
    return result
  } finally { placementObserver = previous }
}

/** Called only after the boundary has snapped all boxes, ports and routes. */
export function observeElkPlacement(graph: ElkNode, kind: ElkPlacementKind): void {
  const observer = placementObserver
  if (!observer) return
  placementObserver = undefined
  try { observer({ graph, kind }) } finally { placementObserver = observer }
}

export function elkLayoutSync(graph: ElkNode, reuse?: LayerReuse): ElkNode {
  return measureRenderStage('elk', () => cachedElkLayout(fitElkSizesToLayoutGrid(graph), reuse))
}

// The layout grid (src/shared/layout-grid.ts) is owned here, where every
// graph family's positioned geometry leaves the engine, ahead of the
// family's own repairs and certification. Sizes handed to ELK round up before
// placement; every coordinate ELK returns snaps to the grid after it. A face
// (position + size) is then an exact grid sum, so the face the SVG writer
// spells is the written sum of the box's written fields.
type ElkBox = { x?: number; y?: number; width?: number; height?: number }
type ElkPoint = { x: number; y: number }

/** ELK returns its mutated input, so this fits the same graph ELK edits. */
export function fitElkSizesToLayoutGrid(graph: ElkNode): ElkNode {
  const fitBox = (box: ElkBox): void => {
    if (box.width !== undefined) box.width = fitSizeToLayoutGrid(box.width)
    if (box.height !== undefined) box.height = fitSizeToLayoutGrid(box.height)
  }
  const visit = (node: ElkNode): void => {
    fitBox(node)
    for (const label of node.labels ?? []) fitBox(label)
    for (const port of node.ports ?? []) fitBox(port)
    for (const edge of node.edges ?? []) for (const label of edge.labels ?? []) fitBox(label)
    for (const child of node.children ?? []) visit(child)
  }
  visit(graph)
  return graph
}

/** A box whose size ELK computed (the root and every compound) snaps by its
 * edges, so its faces stay where ELK routed against them; a box whose fitted
 * size ELK was given keeps that size and moves to the nearest grid position.
 * ELK writes each box, label, port and edge point relative to its container,
 * so values snap in absolute coordinates and are written back relative to the
 * container's snapped origin: a point and the face it touches snap alike
 * whichever frames hold them. A producer that places an ELK graph without the
 * solver snaps it here too. */
export function snapElkLayoutToGrid(graph: ElkNode): ElkNode {
  // ELK may also enlarge a given size; a size off the fitted grid is computed.
  const computed = (size: number | undefined, computedSize: boolean): size is number => size !== undefined && (computedSize || fitSizeToLayoutGrid(size) !== size)
  // A frame is a container's absolute origin as ELK placed it and as snapped.
  type Frame = { x: number; y: number; snappedX: number; snappedY: number }
  const box = (value: ElkBox, computedSize: boolean, frame: Frame): Frame => {
    const x = frame.x + (value.x ?? 0), y = frame.y + (value.y ?? 0), left = snapToLayoutGrid(x), top = snapToLayoutGrid(y)
    if (computed(value.width, computedSize)) value.width = snapToLayoutGrid(x + value.width) - left
    if (computed(value.height, computedSize)) value.height = snapToLayoutGrid(y + value.height) - top
    if (value.x !== undefined) value.x = left - frame.snappedX
    if (value.y !== undefined) value.y = top - frame.snappedY
    return { x, y, snappedX: left, snappedY: top }
  }
  const point = (value: ElkPoint, frame: Frame): void => {
    value.x = snapToLayoutGrid(frame.x + value.x) - frame.snappedX
    value.y = snapToLayoutGrid(frame.y + value.y) - frame.snappedY
  }
  const visit = (node: ElkNode, root: boolean, parent: Frame): void => {
    const frame = box(node, root || !!node.children?.length, parent)
    for (const label of node.labels ?? []) box(label, false, frame)
    for (const port of node.ports ?? []) box(port, false, frame)
    for (const edge of node.edges ?? []) {
      for (const label of edge.labels ?? []) box(label, false, frame)
      for (const section of edge.sections ?? []) {
        point(section.startPoint, frame)
        point(section.endPoint, frame)
        for (const bend of section.bendPoints ?? []) point(bend, frame)
      }
      for (const junction of edge.junctionPoints ?? []) point(junction, frame)
    }
    for (const child of node.children ?? []) visit(child, false, frame)
  }
  visit(graph, true, { x: 0, y: 0, snappedX: 0, snappedY: 0 })
  return graph
}

// ELK lays out identical input graphs identically, so a repeated render,
// verify or edit-loop step need not run it again. The key is the whole input
// graph, options included; undefined and non-finite values are spelled out
// because JSON would merge them with absent fields and null. Results are
// stored and returned as copies, since ELK returns its mutated input and
// callers adjust the geometry they receive. Least recently used results are
// evicted past 64 entries, 1 Mi key code units, or 8 MiB estimated residency.
// Every weight includes at least eight units per key code unit, so its 8 MiB
// quota also enforces the key bound. These are estimates, not engine heap limits.
// AGENTIC_MERMAID_ELK_CACHE=0
// in the environment, or as a global where there is no `process`, turns the
// cache off, which the benchmarks do so that repeated renders time ELK itself.
const host = globalThis as { process?: { env?: Record<string, string | undefined> }; AGENTIC_MERMAID_ELK_CACHE?: unknown }
export const ELK_CACHE_ENABLED = (host.process?.env?.AGENTIC_MERMAID_ELK_CACHE ?? host.AGENTIC_MERMAID_ELK_CACHE) !== '0'
export const ELK_CACHE_MAX_ENTRIES = 64
export const ELK_CACHE_MAX_KEY_UNITS = 1024 * 1024
export const ELK_CACHE_MAX_RESIDENCY = 8 * 1024 * 1024
const elkResults = new WeightedLru<string, FlatElkResult>(ELK_CACHE_MAX_ENTRIES, ELK_CACHE_MAX_RESIDENCY)

function cachedElkLayout(graph: ElkNode, reuse?: LayerReuse): ElkNode {
  assertLayoutGraphWork(graph)
  if (!ELK_CACHE_ENABLED) { observeCache('elk-layout', 'bypass', 'disabled'); const result = layoutElkGraph(graph, reuse); observeElkPlacement(result, 'cache-disabled'); return result }
  const key = elkGraphKey(graph)
  const cached = elkResults.get(key)
  if (cached) { observeCache('elk-layout', 'hit'); const result = materializeElkResult(cached); observeElkPlacement(result, 'cache-hit'); return result }
  observeCache('elk-layout', 'miss')
  const result = layoutElkGraph(graph, reuse)
  storeElkCache(key, () => flattenElkResult(structuredClone(result)), () => estimatedResidency(result, ELK_CACHE_MAX_RESIDENCY))
  observeElkPlacement(result, 'cache-miss')
  return result
}

/** Shared lower-cache ownership: one quota/recency policy and flat payload. */
export function readElkCache(key: string): FlatElkResult | undefined { return elkResults.get(key) }
export function storeElkCache(key: string, snapshot: () => FlatElkResult, residency: () => number): void {
  if (key.length <= ELK_CACHE_MAX_KEY_UNITS) {
    const weight = Math.max(key.length * 8, key.length * 2 + residency())
    if (weight <= ELK_CACHE_MAX_RESIDENCY) elkResults.set(key, snapshot(), weight)
    else observeCache('elk-layout', 'store-skipped', 'weight-limit')
  } else observeCache('elk-layout', 'store-skipped', 'key-limit')
}

export function elkGraphKey(graph: ElkNode): string {
  return JSON.stringify(graph, (_key, value: unknown) => elkCacheKeyValue(value))
}

/** Exact source scalar spelling, including the real-NUL string escape. */
export function elkCacheKeyValue(value: unknown): unknown {
  if (value === undefined) return '\u0000undefined'
  if (typeof value === 'number' && !Number.isFinite(value)) return `\u0000${value}`
  if (typeof value === 'string' && value.startsWith('\u0000')) return `\u0000${value}`
  return value
}

/** Forget cached ELK results, so a test or diagnostic can time or compare a cold layout. */
export function clearElkLayoutCache(): void {
  elkResults.clear()
}

function layoutElkGraph(graph: ElkNode, reuse?: LayerReuse): ElkNode {
  return snapElkLayoutToGrid(elkSolver()(graph, reuse))
}
