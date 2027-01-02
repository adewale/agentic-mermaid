// The content list of a Flowchart, State, Swimlane or Agentflow layout
// (drawn-content.ts), read from the rows it was written from: the one list
// every path that draws it (Basalt's writer, the direct drawing, the Scene)
// checks, without loading the route paint.
import type { DrawnContentList } from '../../scene/drawn-content.ts'
import { resolveLabelContent, type LabelContent } from '../../shared/display-text.ts'
import { retainedRows } from '../../shared/retained-layout.ts'
import type { PositionedGraph } from '../../types.ts'
import type { RouteDrawingInputs } from './route/model.ts'
import type { RouteTitle } from './route/title.ts'

type ContentRows = Pick<RouteDrawingInputs, 'nodes' | 'groups' | 'notes'> & Readonly<{ edges: readonly Pick<RouteDrawingInputs['edges'][number], 'presentation'>[] }>
type ContentTitle = Pick<RouteTitle, 'block'>

/** The content a drawing of these rows must show (drawn-content.ts): each
 * node, group and State note with the text its model holds, each edge
 * with its ends, label and the arrowheads its presentation states, and each
 * note's leader, and the diagram's title. The one
 * list of Flowchart, State, Swimlane and Agentflow, whichever path draws
 * them. A State concurrency region paints no outline. */
export function routeDrawingContent(rows: ContentRows, title?: ContentTitle): DrawnContentList {
  const texts = (label: string | undefined, content: LabelContent | undefined) => label ? [resolveLabelContent(label, content)] : []
  return {
    items: [
      // An icon that has no glyph is drawn as its fallback text.
      ...rows.nodes.map(({ source: { id, label, labelContent }, iconFallbackBlock }) => ({ id, texts: [...texts(label, labelContent), ...iconFallbackBlock ? [iconFallbackBlock.prepared] : []] })),
      ...rows.groups.map(({ source: { id, label, labelContent, concurrencyRegion } }) => ({ id, texts: texts(label, labelContent), ...(concurrencyRegion ? { outline: false as const } : {}) })),
      ...rows.notes.map(({ source: { id, text } }) => ({ id, texts: texts(text, undefined) })),
    ],
    relations: [
      ...rows.edges.map(({ presentation: { publicId, source, target, label, labelContent, style, hasArrowStart, hasArrowEnd } }) => ({
        id: publicId, from: source, to: target, texts: texts(label, labelContent), ...(style === 'invisible' ? { hidden: true } : {}), start: !!hasArrowStart, end: !!hasArrowEnd,
      })),
      // A note's leader, where the layout routed one (paintStateNote).
      ...rows.notes.flatMap(({ source: { id, target }, leader }) => leader === undefined ? [] : [{ from: target, to: `state-note:${id}`, start: false, end: false, texts: [] }]),
    ],
    ...(title ? { title: title.block.prepared } : {}),
  }
}

/** The content list of a positioned graph, from the rows retained beside it. */
export function routeGraphContent(positioned: PositionedGraph): DrawnContentList {
  const { drawing, title } = retainedRows<Readonly<{ drawing: ContentRows; title?: ContentTitle }>>(positioned, positioned.nodes)
  return routeDrawingContent(drawing, title)
}
