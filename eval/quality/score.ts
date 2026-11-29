// The findings every quality tool reports for one layout, scored by this
// checkout's measureQuality so two revisions are judged by one scorer.

import { measureQuality } from '../../src/agent/index.ts'
import type { RenderedLayout } from '../../src/agent/types.ts'

/** Misleading-route classes and caption conflicts: each is a reader-visible
 * defect on a real diagram (docs/contributing/diagram-quality.md, "What we detect"). */
export const FINDINGS = ['touches', 'sharedRuns', 'nearRuns', 'borderRuns', 'shortShafts', 'cornerEnds', 'captionConflicts', 'detachedCaptions'] as const
export type Finding = typeof FINDINGS[number]

export interface Score extends Record<Finding, number> { crossings: number; bends: number; area: number }

/** Route clearance (px): unrelated routes this close along a run read as one. */
const CLEARANCE = 4
/** Minimum shared extent (px) for two runs to read as running together. */
const NEAR_RUN_EXTENT = 20

/** Pairs of parallel runs of unrelated visible routes (no shared endpoint)
 * closer than the route clearance but not touching, along at least
 * NEAR_RUN_EXTENT px: a near-contact a reader cannot tell apart. */
export function nearRuns(layout: RenderedLayout): number {
  type Run = { from: string; to: string; fixed: number; lo: number; hi: number; vertical: boolean }
  const runs: Run[] = []
  for (const e of layout.edges) {
    if (e.visibility === 'hidden') continue
    for (let i = 1; i < e.path.length; i++) {
      const [ax, ay] = e.path[i - 1]!, [bx, by] = e.path[i]!
      if (ax === bx && ay !== by) runs.push({ from: e.from, to: e.to, fixed: ax, lo: Math.min(ay, by), hi: Math.max(ay, by), vertical: true })
      else if (ay === by && ax !== bx) runs.push({ from: e.from, to: e.to, fixed: ay, lo: Math.min(ax, bx), hi: Math.max(ax, bx), vertical: false })
    }
  }
  let count = 0
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const a = runs[i]!, b = runs[j]!
    if (a.vertical !== b.vertical || a.from === b.from || a.to === b.to || a.from === b.to || a.to === b.from) continue
    const gap = Math.abs(a.fixed - b.fixed)
    if (gap > 0.5 && gap < CLEARANCE && Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) >= NEAR_RUN_EXTENT) count++
  }
  return count
}

/** Default caption pill padding (px) around the caption text. */
const PILL_PADDING = 8

/** Flowchart and State captions whose pill does not touch their own route, so
 * a reader cannot tell which route they name. Self-loop captions sit beside
 * their loop by design and are not counted. */
export function detachedCaptions(layout: RenderedLayout): number {
  if (layout.kind !== 'flowchart' && layout.kind !== 'state') return 0
  let count = 0
  for (const e of layout.edges) {
    const box = e.label?.bounds
    if (!box || e.from === e.to || e.visibility === 'hidden' || e.path.length < 2) continue
    let nearest = Infinity
    for (let i = 1; i < e.path.length; i++) {
      const [ax, ay] = e.path[i - 1]!, [bx, by] = e.path[i]!
      // Orthogonal segment against an axis-aligned box: the gap per axis.
      const dx = Math.max(box.x - Math.max(ax, bx), 0, Math.min(ax, bx) - (box.x + box.w))
      const dy = Math.max(box.y - Math.max(ay, by), 0, Math.min(ay, by) - (box.y + box.h))
      nearest = Math.min(nearest, Math.hypot(dx, dy))
    }
    if (nearest >= PILL_PADDING) count++
  }
  return count
}

/** Families whose edges are not routed connectors: Sankey draws flows as
 * ribbons that cross by design, and sequence and ZenUML messages are straight
 * runs that start and end on lifelines and activation bars. Route findings do
 * not describe what a reader sees there, so they score none. */
const UNROUTED = new Set(['sankey', 'sequence', 'zenuml'])

export function score(layout: RenderedLayout): Score {
  if (UNROUTED.has(layout.kind)) return { ...Object.fromEntries(FINDINGS.map(key => [key, 0])) as Record<Finding, number>, crossings: 0, bends: 0, area: 0 }
  const q = measureQuality(layout)
  return {
    touches: q.routeContacts?.touches ?? 0,
    sharedRuns: q.routeContacts?.overlaps ?? 0,
    nearRuns: nearRuns(layout),
    detachedCaptions: detachedCaptions(layout),
    borderRuns: q.routeClearance?.borderRuns ?? 0,
    shortShafts: q.routeClearance?.terminalShafts ?? 0,
    cornerEnds: q.routeClearance?.cornerEnds ?? 0,
    captionConflicts: q.labelConflicts?.total ?? 0,
    crossings: q.edgeCrossings,
    bends: q.routeGeometry?.bends ?? 0,
    area: Math.round(q.routeGeometry?.area ?? 0),
  }
}

export const findingCount = (s: Score): number => FINDINGS.reduce((sum, key) => sum + s[key], 0)
