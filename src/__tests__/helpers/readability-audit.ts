// Readability audit over the public RenderedLayout.
//
// "Readable" here means every text element can actually be read: its glyphs are
// neither occluded by foreign geometry nor clipped off the canvas. This is the
// invariant the before/after fan-out screenshots violated — the "yes" label
// rendered as a clipped "es" because a node box was drawn over it.
//
// Two codes, both family-agnostic (they read only the rendered geometry/text):
//   • LABEL_OCCLUDED — a text element overlaps foreign geometry that hides its
//     glyphs: an edge-label pill over a non-incident node or another edge label,
//     or a LABELLED node's box overlapped by another node.
//   • LABEL_CLIPPED  — a text element extends beyond the diagram bounds.
//
// A small overlap tolerance (TOL) ignores grazes — a 1px touch is not a
// readability defect, an occluded glyph is.

import type { RenderedLabelBounds, RenderedLayout, RenderedLayoutNode } from '../../agent/types.ts'
import { rectangleFromSize, type Rectangle } from '../../shared/rectangle.ts'
import { measureMultilineText } from '../../text-metrics.ts'
import { resolveRenderStyle } from '../../styles.ts'

export type ReadabilityFinding =
  | { code: 'LABEL_OCCLUDED'; element: string; by: string }
  | { code: 'LABEL_CLIPPED'; element: string }

const TOL = 2 // an overlap must exceed this on BOTH axes to count (ignore grazes)
const PILL_PAD = 8
const BOUNDS_TOL = 1

// Node-LABEL occlusion is only meaningful where a node's `label` is drawn as
// glyphs inside its box — the node-link families. Chart families render a node's
// `label` as axis/series metadata (a bar's category lives on the x-axis, not on
// the bar), so two marks sharing a column is not a text-occlusion. This is a
// category rule about rendering models, not a per-diagram exception; EDGE-label
// checks below still run for every family.
const NODE_LINK_KINDS = new Set(['flowchart', 'state', 'class', 'er', 'architecture'])

const overlaps = (a: Rectangle, b: Rectangle): boolean =>
  Math.min(a.right, b.right) - Math.max(a.x, b.x) > TOL &&
  Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > TOL

const nodeBox = (n: RenderedLayoutNode): Rectangle => rectangleFromSize(n.x, n.y, n.w, n.h)
const boundsBox = (b: RenderedLabelBounds): Rectangle => rectangleFromSize(b.x, b.y, b.w, b.h)
const hasText = (label: string | undefined): boolean => !!label && label.trim().length > 0

export function auditReadability(layout: RenderedLayout): ReadabilityFinding[] {
  const style = resolveRenderStyle({})
  const findings: ReadabilityFinding[] = []
  const within = (b: Rectangle): boolean =>
    b.x >= -BOUNDS_TOL && b.y >= -BOUNDS_TOL &&
    b.right <= layout.bounds.w + BOUNDS_TOL && b.bottom <= layout.bounds.h + BOUNDS_TOL

  // Edge labels: pill must be in-bounds and clear of non-incident nodes and
  // other edge labels.
  const labelBoxes: Array<{ id: string; box: Rectangle }> = []
  for (const e of layout.edges) {
    if (!e.label) continue
    const retained = e.label.bounds
    const m = retained ? undefined : measureMultilineText(e.label.text, style.edgeLabelFontSize, style.edgeLabelFontWeight)
    const box = retained ? boundsBox(retained) : rectangleFromSize(e.label.x - (m!.width + 2 * PILL_PAD) / 2, e.label.y - (m!.height + 2 * PILL_PAD) / 2, m!.width + 2 * PILL_PAD, m!.height + 2 * PILL_PAD)
    if (!within(box)) findings.push({ code: 'LABEL_CLIPPED', element: e.id })
    for (const n of layout.nodes) {
      if (n.id === e.from || n.id === e.to) continue
      if (overlaps(box, nodeBox(n))) { findings.push({ code: 'LABEL_OCCLUDED', element: e.id, by: n.id }); break }
    }
    for (const other of labelBoxes) {
      if (overlaps(box, other.box)) { findings.push({ code: 'LABEL_OCCLUDED', element: e.id, by: other.id }); break }
    }
    labelBoxes.push({ id: e.id, box })
  }

  // Node labels: a labelled node's box must be in-bounds and not overlapped by
  // another node (which would draw over its text). We only consider nodes whose
  // box actually FITS the rendered label — i.e. the text is drawn as glyphs
  // inside the box. This exempts marks whose `label` is metadata rendered
  // elsewhere (a chart bar's category lives on the axis, not on the bar), by the
  // principled "is text drawn here" test rather than a per-family exception.
  const labelFitsBox = (n: RenderedLayoutNode): boolean => {
    const m = measureMultilineText(n.label!, style.nodeLabelFontSize, style.nodeLabelFontWeight)
    return n.w + 1 >= m.width && n.h + 1 >= m.height
  }
  for (const n of NODE_LINK_KINDS.has(layout.kind) ? layout.nodes : []) {
    if (!hasText(n.label) || n.labelVisibility === 'hidden' || n.labelVisibility === 'semantic' || (!n.labelBounds && !labelFitsBox(n))) continue
    const box = n.labelBounds ? boundsBox(n.labelBounds) : nodeBox(n)
    if (!within(box)) findings.push({ code: 'LABEL_CLIPPED', element: n.id })
    for (const other of layout.nodes) {
      if (other.id === n.id) continue
      if (overlaps(box, nodeBox(other))) { findings.push({ code: 'LABEL_OCCLUDED', element: n.id, by: other.id }); break }
    }
  }

  for (const label of layout.labels ?? []) {
    if (!hasText(label.text) || label.visibility === 'hidden' || label.visibility === 'semantic' || !label.bounds) continue
    if (!within(boundsBox(label.bounds))) findings.push({ code: 'LABEL_CLIPPED', element: label.id })
  }

  return findings
}
