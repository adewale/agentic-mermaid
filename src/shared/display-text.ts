// Display text: the reading in display-text-reading.ts, which every family's
// marks use, and the helpers only some parsers and writers use: decoding
// tokens, joining labels and writing text back. Only those families load
// this module's own code.
import type { LabelDisplay } from '../multiline-utils.ts'
import { serializeStyledSegment } from './inline-format.ts'
import { graphemes } from './graphemes.ts'
import { sanitizeTextControls } from './text-controls.ts'
import { immutableDisplayParts, immutableDisplayPlan, prepareDisplayText, retainDisplayPlan, type DisplayRun, type DisplayTextInput, type PreparedDisplayText } from './display-text-reading.ts'

export {
  filterDiscretionaryDisplayClusters, isImmutableDisplayTextPart, prepareDisplayText, resolveLabelContent, transformDisplayText,
  type DisplayRun, type DisplayTextInput, type LabelContent, type PreparedDisplayText,
} from './display-text-reading.ts'

/** Visible characters, with no second interpretation of markup or entities. */
export function preparedDisplayTextValue(prepared: PreparedDisplayText): string {
  return prepared.lines.map(line => line.map(run => run.text).join('')).join('\n')
}

/** Decode tokens only after formatting has been read. A replacement retains
 * the whole token's span in the normalized, pre-expansion source. */
export function replaceDisplayTextTokens(prepared: PreparedDisplayText, pattern: RegExp, replace: (token: string) => string): PreparedDisplayText {
  prepared = immutableDisplayPlan(prepared)
  if (prepared.transform) throw new TypeError('Display tokens must be decoded before text transforms')
  const tokens = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g')
  const lines = prepared.lines.map(line => immutableDisplayParts.freeze(line.map(run => {
    const sourceStarts: number[] = [], sourceEnds: number[] = []
    for (const cluster of run.clusters ?? [{ text: run.text, sourceStart: run.sourceStart, sourceEnd: run.sourceEnd }]) {
      for (let index = 0; index < cluster.text.length; index++) {
        sourceStarts.push(cluster.sourceStart); sourceEnds.push(cluster.sourceEnd)
      }
    }
    const clusters = immutableDisplayParts.array<NonNullable<DisplayRun['clusters']>[number]>()
    const append = (text: string, start: number, end: number, decoded: boolean): void => {
      let offset = start
      for (const cluster of graphemes(text)) {
        clusters.push(immutableDisplayParts.sourceSpan(sanitizeTextControls(cluster),
          sourceStarts[decoded ? start : offset] ?? run.sourceStart,
          sourceEnds[decoded ? end - 1 : offset + cluster.length - 1] ?? run.sourceEnd))
        offset += cluster.length
      }
    }
    let cursor = 0
    for (const match of run.text.matchAll(tokens)) {
      if (match[0].length === 0) throw new TypeError('Display token patterns must not match empty text')
      append(run.text.slice(cursor, match.index), cursor, match.index, false)
      append(replace(match[0]), match.index, match.index + match[0].length, true)
      cursor = match.index + match[0].length
    }
    append(run.text.slice(cursor), cursor, run.text.length, false)
    return immutableDisplayParts.freeze({ ...run, text: clusters.map(cluster => cluster.text).join(''), clusters: immutableDisplayParts.freeze(clusters) })
  })))
  return retainDisplayPlan(immutableDisplayParts.freeze({ ...prepared, lines: immutableDisplayParts.freeze(lines) }))
}

/** The inverse display layer: encode literal run text before adding its real
 * formatting and line breaks. The family owns lexical escaping. */
export function writeDisplayText(prepared: PreparedDisplayText, encodeText: (text: string) => string, lineBreak = '<br>'): string {
  if (prepared.transform) throw new TypeError('Authored text must be written before text transforms')
  return prepared.lines.map(line => line.map(run => serializeStyledSegment({ ...run, text: encodeText(run.text) })).join('')).join(lineBreak)
}

/** Add literal prefixes/suffixes or join labels without re-reading their text.
 * Source ranges are shifted into the concatenated normalized source. */
export function concatDisplayText(parts: readonly DisplayTextInput[]): PreparedDisplayText {
  const lines: DisplayRun[][] = [[]]
  const lineStarts = [0]
  let source = '', display: LabelDisplay = 'literal'
  for (const part of parts) {
    const prepared = prepareDisplayText(part, 'literal')
    if (prepared.transform) throw new TypeError('Display text must be combined before text transforms')
    if (prepared.display === 'formatted') display = 'formatted'
    const offset = source.length
    for (const [index, runs] of prepared.lines.entries()) {
      if (index > 0) { lines.push([]); lineStarts.push(offset + prepared.lineStarts[index]!) }
      for (const run of runs) lines.at(-1)!.push(immutableDisplayParts.freeze({
        ...run, sourceStart: offset + run.sourceStart, sourceEnd: offset + run.sourceEnd,
        ...(run.clusters ? { clusters: immutableDisplayParts.freeze(immutableDisplayParts.map(run.clusters, cluster => immutableDisplayParts.freeze({ ...cluster, sourceStart: offset + cluster.sourceStart, sourceEnd: offset + cluster.sourceEnd }))) } : {}),
      }))
    }
    source += prepared.source
  }
  return retainDisplayPlan(immutableDisplayParts.freeze({ source, display, lines: immutableDisplayParts.freeze(lines.map(line => immutableDisplayParts.freeze(line))), lineStarts: immutableDisplayParts.freeze(lineStarts) }))
}
