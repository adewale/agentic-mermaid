import type { NormalizedMermaidSource } from '../mermaid-source.ts'
import { sequenceFamilySource } from './family-source.ts'
import { authoredSequenceColumn, authoredSequenceLine, parseSequenceDiagram } from './parser.ts'
import type { SequenceDiagram } from './types.ts'

/** The sequence diagram a render view draws: its statements read with their
 * references decoded, as Sequence's grammar reads them. The one reading that
 * its layout, the public model parser and the actions sidecar (its links,
 * verify's LINK_NOT_DRAWN) share. */
export function parseSequenceDrawing(source: NormalizedMermaidSource, config: { showSequenceNumbers?: boolean; wrap?: boolean } = {}): SequenceDiagram {
  const family = sequenceFamilySource(source, 'decoded')
  const coordinates = family === source ? family : { ...source, familyLines: family.familyLines }
  return parseSequenceDiagram(family.familyLines, { ...config, authoredLine: authoredSequenceLine(coordinates), authoredColumn: authoredSequenceColumn(coordinates) })
}
