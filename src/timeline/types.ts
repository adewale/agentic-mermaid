import type { PixelTextBlock } from '../shared/prepared-text.ts'
// ============================================================================
// Timeline diagram types
//
// Models Mermaid timeline diagrams in parsed and positioned form.
// Timeline diagrams show chronological milestones grouped into optional sections.
// ============================================================================

import type { PositionedDiagram } from '../types.ts'

/** Timeline flow direction (upstream PR #7270): LR = horizontal (default),
 *  TD = vertical. Only these two tokens exist in upstream's grammar. */
export type TimelineDirection = 'LR' | 'TD'

/** Parsed timeline diagram — logical structure from Mermaid text */
export interface TimelineDiagram {
  /** Explicit direction token from the header (`timeline TD`). Undefined = LR default. */
  direction?: TimelineDirection
  /** Optional timeline title */
  title?: string
  /** Optional accessibility title (Mermaid accTitle) */
  accessibilityTitle?: string
  /** Optional accessibility description (Mermaid accDescr) */
  accessibilityDescription?: string
  /** Ordered sections in input order */
  sections: TimelineSection[]
}

export interface TimelineSection {
  id: string
  /** Optional section label. Undefined means "ungrouped" / implicit section. */
  label?: string
  periods: TimelinePeriod[]
}

export interface TimelinePeriod {
  id: string
  label: string
  events: TimelineEvent[]
}

export interface TimelineEvent {
  id: string
  text: string
}

// ============================================================================
// Positioned timeline diagram — ready for SVG rendering
// ============================================================================

export interface PositionedTimelineDiagram extends PositionedDiagram {
  width: number
  height: number
  title?: PositionedTimelineTitle
  accessibilityTitle?: string
  accessibilityDescription?: string
  rail: TimelineRail
  sections: PositionedTimelineSection[]
}

export interface PositionedTimelineTitle {
  block?: PixelTextBlock
  text: string
  x: number
  y: number
}

/** The rail is a straight segment: horizontal (y1 === y2) in LR mode,
 *  vertical (x1 === x2) in TD mode. In TD the section header bands lie across
 *  it; `gaps` are the main-axis (y) intervals of those bands, where the rail
 *  is not drawn so it never crosses a section title. */
export interface TimelineRail {
  x1: number
  y1: number
  x2: number
  y2: number
  gaps?: Array<{ start: number; end: number }>
}

export interface PositionedTimelineSection {
  block?: PixelTextBlock
  id: string
  label?: string
  x: number
  y: number
  width: number
  height: number
  /** Whether to render a framed background for this section. */
  framed: boolean
  /** Height of the section header band. 0 when there is no visible header row. */
  headerHeight: number
  periods: PositionedTimelinePeriod[]
}

export interface PositionedTimelinePeriod {
  block?: PixelTextBlock
  id: string
  sectionId: string
  label: string
  /** Pill label anchor x (the pill box center on the x axis in both modes). */
  centerX: number
  /** Marker center — on the rail: (centerX, railY) in LR, (railX, row center) in TD. */
  markerX: number
  markerY: number
  pillX: number
  pillY: number
  pillWidth: number
  pillHeight: number
  /** Marker-to-events connector: vertical (x1 === x2) in LR, horizontal (y1 === y2) in TD. */
  stem: { x1: number; y1: number; x2: number; y2: number }
  events: PositionedTimelineEvent[]
}

export interface PositionedTimelineEvent {
  block?: PixelTextBlock
  labelX?: number
  id: string
  sectionId: string
  periodId: string
  periodLabel: string
  text: string
  x: number
  y: number
  width: number
  height: number
}
