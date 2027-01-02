import { prepareDisplayText } from '../shared/display-text.ts'
import { TerminalDocument } from './terminal-document.ts'
import { parseEventModeling, eventLane, eventRelations } from '../eventmodeling/parser.ts'
import { eventFrameText } from '../eventmodeling/layout.ts'
import { convertToAsciiGraph } from './converter.ts'
import { createMapping } from './grid.ts'
import { drawGraph } from './draw.ts'
import { terminalArtifact } from './terminal-artifact.ts'
import { terminalLabelPunctuation } from '../shared/label-punctuation.ts'
import type { AsciiConfig, ColorMode, AsciiTheme } from './types.ts'
import type { MermaidGraph } from '../types.ts'
export function renderEventModelingTerminal(source: string, config: AsciiConfig, colorMode?: ColorMode, theme?: AsciiTheme) {
  const body = parseEventModeling(source)
  const { separator } = terminalLabelPunctuation(config.useAscii)
  const label = (frame: (typeof body.frames)[number]) => `${eventLane(frame, separator)}\n${eventFrameText(body, frame, separator)}`
  const graph: MermaidGraph = {
    direction: 'LR',
    nodes: new Map(
      body.frames.map(frame => [frame.id, { id: frame.id, label: label(frame), labelContent: { value: label(frame), prepared: prepareDisplayText(label(frame), 'literal') }, shape: 'rectangle' }]),
    ),
    edges: eventRelations(body).map(edge => ({ id: edge.id, source: edge.from, target: edge.to, style: 'solid', hasArrowStart: false, hasArrowEnd: true })),
    subgraphs: [],
    classDefs: new Map(),
    classAssignments: new Map(),
    nodeStyles: new Map(),
    linkStyles: new Map(),
  }
  // Heads in the theme's arrow colour once one is set, else the line's.
  const positioned = convertToAsciiGraph(graph, { ...config, edgeStroke: { ...config.edgeStroke, markerPaint: config.lineArrowheadPaint }, graphDirection: 'LR' })
  createMapping(positioned)
  drawGraph(positioned)
  const document = new TerminalDocument()
  const top = body.title ? (document.textBlock(0, 0, [body.title], { role: 'text', owner: { id: 'title', kind: 'label' } })?.height ?? 0) + 1 : 0
  document.overlay(positioned.canvas, 0, top)
  return terminalArtifact(document, { colorMode, theme })
}
