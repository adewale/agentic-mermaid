import { decodeXML } from 'entities'
import { splitHeaderStatement } from '../mermaid-source-wrapper.ts'
import { agentflowUnsupportedSyntaxWarnings } from './agentflow-body.ts'
import { architectureUnsupportedSyntaxWarnings } from './architecture-body.ts'
import { blockUnsupportedSyntaxWarnings } from './block-body.ts'
import { classUnsupportedSyntaxWarnings } from './class-body.ts'
import { erUnsupportedSyntaxWarnings } from './er-body.ts'
import { eventModelingUnsupportedSyntaxWarnings } from './eventmodeling-body.ts'
import { flowchartUpstreamRejectedSyntaxWarnings } from './flowchart-unsupported.ts'
import { ganttUnsupportedSyntaxWarnings } from './gantt-body.ts'
import { ishikawaUnsupportedSyntaxWarnings } from './ishikawa-body.ts'
import { journeyUnsupportedSyntaxWarnings } from './journey-body.ts'
import { kanbanUnsupportedSyntaxWarnings } from './kanban-body.ts'
import { mindmapUnsupportedSyntaxWarnings } from './mindmap-body.ts'
import { quadrantUnsupportedSyntaxWarnings } from './quadrant-body.ts'
import { radarUnsupportedSyntaxWarnings } from './radar-body.ts'
import { requirementUnsupportedSyntaxWarnings } from './requirement-body.ts'
import { sankeyUnsupportedSyntaxWarnings } from './sankey-body.ts'
import { sequenceUnsupportedSyntaxWarnings } from './sequence-body.ts'
import { authoredLineForCanonical, authoredTextForCanonical } from './source-map-spans.ts'
import { stateUnsupportedSyntaxWarnings } from './state-body.ts'
import { swimlaneUnsupportedSyntaxWarnings } from './swimlane-body.ts'
import { timelineUnsupportedSyntaxWarnings } from './timeline-body.ts'
import type { LayoutWarning, ValidDiagram } from './types.ts'
import { xychartUnsupportedSyntaxWarnings } from './xychart-body.ts'

/** Source this repo reads generously where pinned Mermaid rejects it: each
 * family's rule reports UNSUPPORTED_SYNTAX on canonical lines, and verify
 * names the authored line. Given
 * the authored source, a rule may read a canonical line as authored. */
const UPSTREAM_REJECTED_SYNTAX: Partial<Record<ValidDiagram['kind'], (canonicalSource: string, authoredLine?: (canonicalLine: number) => string | undefined) => LayoutWarning[]>> = {
  agentflow: agentflowUnsupportedSyntaxWarnings,
  eventmodeling: eventModelingUnsupportedSyntaxWarnings,
  architecture: architectureUnsupportedSyntaxWarnings,
  block: blockUnsupportedSyntaxWarnings,
  ishikawa: ishikawaUnsupportedSyntaxWarnings,
  requirement: requirementUnsupportedSyntaxWarnings,
  class: classUnsupportedSyntaxWarnings,
  er: erUnsupportedSyntaxWarnings,
  flowchart: flowchartUpstreamRejectedSyntaxWarnings,
  gantt: ganttUnsupportedSyntaxWarnings,
  journey: journeyUnsupportedSyntaxWarnings,
  kanban: kanbanUnsupportedSyntaxWarnings,
  mindmap: mindmapUnsupportedSyntaxWarnings,
  quadrant: quadrantUnsupportedSyntaxWarnings,
  radar: radarUnsupportedSyntaxWarnings,
  sankey: sankeyUnsupportedSyntaxWarnings,
  sequence: sequenceUnsupportedSyntaxWarnings,
  state: stateUnsupportedSyntaxWarnings,
  swimlane: swimlaneUnsupportedSyntaxWarnings,
  timeline: timelineUnsupportedSyntaxWarnings,
  xychart: xychartUnsupportedSyntaxWarnings,
}

export function upstreamRejectedSyntaxWarnings(d: ValidDiagram, authored?: string): LayoutWarning[] {
  const rule = UPSTREAM_REJECTED_SYNTAX[d.kind]
  const lines = authored?.split(/\r\n?|\n/)
  // A diagram parsed from source keeps its authored lines with its source map.
  const authoredLine = lines ? (line: number) => lines[authoredLineForCanonical(d.source, line) - 1] : (line: number) => authoredTextForCanonical(d.source, line)
  return atAuthoredLines([...entitySeparatedHeaderWarnings(d.canonicalSource, authoredLine), ...rule?.(d.canonicalSource, authoredLine) ?? []], line => authoredLineForCanonical(d.source, line))
}

/** A statement on the header line after an entity-spelled space
 * (`erDiagram&#32;A`): read as a space, as the request reads it; pinned
 * Mermaid rejects the header. */
function entitySeparatedHeaderWarnings(canonicalSource: string, authoredLine: (canonicalLine: number) => string | undefined): LayoutWarning[] {
  let index = 0
  for (let start = 0; ; index++) {
    const end = canonicalSource.indexOf('\n', start)
    const line = canonicalSource.slice(start, end < 0 ? undefined : end).trim()
    if (line && !line.startsWith('%%')) break
    if (end < 0) return []
    start = end + 1
  }
  const header = authoredLine(index + 1)?.trim()
  if (!header?.includes('&') || splitHeaderStatement(header) !== header) return []
  const decoded = decodeXML(header)
  if (splitHeaderStatement(decoded) === decoded) return []
  return [{ code: 'UNSUPPORTED_SYNTAX', syntax: 'entity_separated_header', line: index + 1, message: 'A character reference spells the space between the header and a statement on its line; ours reads it as a space, and pinned Mermaid rejects the header. Put a space, or start the statement on its own line.' }]
}

/** Verify names the authored line. A rule that reads the canonical source
 * reports canonical lines, and a family verify hook lines of its body, which
 * starts at the header; `authoredLine` maps either to the authored line. */
export function atAuthoredLines(warnings: LayoutWarning[], authoredLine: (line: number) => number): LayoutWarning[] {
  return warnings.map(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.line !== undefined ? { ...warning, line: authoredLine(warning.line) } : warning)
}

/** The statements of `d` pinned Mermaid rejects, by syntax and authored line. */
export function upstreamRejectedStatements(d: ValidDiagram, authored?: string): Array<{ syntax: string; line?: number }> {
  return upstreamRejectedSyntaxWarnings(d, authored).flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? [{ syntax: warning.syntax, line: warning.line }] : [])
}
