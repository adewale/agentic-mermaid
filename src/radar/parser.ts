import type { RadarChart, RadarAxis, RadarCurve } from './types.ts'
import { normalizeBrTags } from '../multiline-utils.ts'
import { syntaxError } from '../shared/syntax-error.ts'
import {
  parseAccessibilityDirective,
  requireClosedAccessibility,
  scanAccessibilityDirectives,
} from '../shared/accessibility-directives.ts'
import { joinQuotedTextLines, quotedTextEnds, stripTrailingComment, type QuotedTextRule } from '../shared/trailing-comment.ts'
import { parserObservationActive, observeParserStatement, observeParserMutation } from '../shared/parser-observation.ts'
import { projectCharacterReferenceMarkers, spellingMarkersInErrors, toCharacterReferenceMarkers } from '../shared/character-references.ts'
import { readGrammarFieldText } from '../shared/grammar-text.ts'

/** A text field as shown: its references (markers to the grammar) read
 * once, a line break one as a line break. */
const shown = (text: string): string => projectCharacterReferenceMarkers(text, true)
/** An accessibility value, read as written by the universal directive, as
 * it is shown: its references and entity codes read once, in one pass, as
 * every family's accessibility text is (readGrammarFieldText). */
const accessibilityText = (text: string): string => readGrammarFieldText(text)

// ============================================================================
// Radar chart parser
//
// Full-recognition boundary for Mermaid `radar-beta`. The grammar is parsed in
// two phases: statements are recognized first, then curves are resolved against
// the final axis set. That construction makes Mermaid's unordered body grammar
// true by design (a keyed curve may precede its axes) instead of depending on
// statement order. Multiline `{ ... }` statements are coalesced before parsing.
// ============================================================================

export const MAX_RADAR_TICKS = 64
/** Resource bound for radial layout and SVG scene size. */
export const MAX_RADAR_AXES = 256

const HEADER_RE = /^radar-beta(?:[\t ]*:)?(?=$|\s)/i
const TITLE_RE = /^title(?:[\t ]+(.*))?$/i
const AXIS_RE = /^axis\s+([\s\S]+)$/i
const CURVE_RE = /^curve\s+([\s\S]+)$/i
const OPTION_RE = /^(showLegend|ticks|max|min|graticule)\b(.*)$/i
const NUMBER_RE = /^(?:0|[1-9]\d*|\d+\.\d+|0\.\d+)$/
const ID_TOKEN = String.raw`[\w](?:[\w-]*[\w])?`
const QUOTED_TOKEN = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')`
const ID_LABEL_RE = new RegExp(String.raw`^(${ID_TOKEN})\s*(?:\[\s*(${QUOTED_TOKEN})\s*\])?$`)
const CURVE_ITEM_RE = new RegExp(String.raw`^(${ID_TOKEN})\s*(?:\[\s*(${QUOTED_TOKEN})\s*\])?\s*\{([\s\S]*)\}$`)
const KEYED_ENTRY_RE = new RegExp(String.raw`^(${ID_TOKEN})(?:\s*:\s*|\s+)(.+)$`)
/** A "…" or '…' label runs to its closing quote across line breaks; a title
 * or accessibility directive runs to the end of its line. */
const RADAR_QUOTED_TEXT: QuotedTextRule = { preserveWhitespace: true, spanning: `"'`, wholeLine: line => /^(?:title|accTitle|accDescr)(?=[\s:{]|$)/i.test(line) }

/** For each line, the last line of the statement that starts there. */
export function radarStatementEnds(lines: readonly string[]): number[] {
  return quotedTextEnds(lines, RADAR_QUOTED_TEXT)
}

export interface RadarParseOptions {
  /** YAML frontmatter title. An in-body `title` statement wins when present. */
  title?: string
}

/** Split a comma list outside quotes/brackets/braces and reject empty entries. */
function splitTopLevel(s: string, context: string): string[] {
  const out: string[] = []
  let squareDepth = 0
  let braceDepth = 0
  let quote: '"' | "'" | null = null
  let escaped = false
  let cur = ''
  for (const ch of s) {
    if (escaped) { cur += ch; escaped = false; continue }
    if (quote && ch === '\\') { cur += ch; escaped = true; continue }
    if (ch === '"' || ch === "'") {
      if (quote === ch) quote = null
      else if (quote === null) quote = ch
      cur += ch
      continue
    }
    if (!quote) {
      if (ch === '[') squareDepth++
      else if (ch === ']') squareDepth--
      else if (ch === '{') braceDepth++
      else if (ch === '}') braceDepth--
    }
    if (ch === ',' && !quote && squareDepth === 0 && braceDepth === 0) {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  if (quote || squareDepth !== 0 || braceDepth !== 0) {
    throw new Error(`Radar ${context} has unbalanced quotes or delimiters.`)
  }
  if (out.some(entry => entry.length === 0)) {
    throw new Error(`Radar ${context} contains an empty comma-separated entry.`)
  }
  return out
}

function decodeQuotedString(raw: string, context: string): string {
  const quote = raw[0]
  if ((quote !== '"' && quote !== "'") || raw.at(-1) !== quote) {
    throw new Error(`Radar ${context} must use a quoted label.`)
  }
  let out = ''
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i]!
    if (ch !== '\\') { out += ch; continue }
    i++
    if (i >= raw.length - 1) throw new Error(`Radar ${context} has an incomplete escape.`)
    const escaped = raw[i]!
    out += escaped === 'n' ? '\n'
      : escaped === 'r' ? '\r'
        : escaped === 't' ? '\t'
          : escaped === 'b' ? '\b'
            : escaped === 'f' ? '\f'
              : escaped
  }
  return out
}

const STATEMENT_KEYWORDS = [
  'showLegend', 'graticule', 'accTitle', 'accDescr',
  'title', 'ticks', 'curve', 'axis', 'max', 'min',
] as const

function statementKeywordAt(source: string, index: number): string | undefined {
  for (const keyword of STATEMENT_KEYWORDS) {
    if (source.slice(index, index + keyword.length).toLowerCase() !== keyword.toLowerCase()) continue
    const next = source[index + keyword.length]
    if (next === undefined || /[\s:]/.test(next)) return keyword
  }
  return undefined
}

/** Tokenize the whitespace-oriented upstream grammar. Newlines terminate
 * ordinary statements, while a following top-level keyword also starts a new
 * statement on the same line (`axis A,B curve x{1,2}`). Title/accessibility
 * terminals deliberately consume the remainder of their line as free text. */
function bodyStatements(source: string, baseOffset: number): string[] {
  const out: string[] = []
  let i = 0
  while (i < source.length) {
    while (i < source.length && /\s/.test(source[i]!)) i++
    if (i >= source.length) break
    const start = i
    const keyword = statementKeywordAt(source, i)

    if (keyword && /^(?:title|accTitle)$/i.test(keyword)) {
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i++
      const statement = source.slice(start, i).trim()
      if (statement) {
        out.push(statement)
        if (parserObservationActive('radar')) observeParserStatement('radar', keyword!, statement, { offset: start + baseOffset, endOffset: i + baseOffset, unit: 'normalized' })
      }
      continue
    }

    if (keyword?.toLowerCase() === 'accdescr') {
      let probe = i + keyword.length
      while (probe < source.length && /[\t ]/.test(source[probe]!)) probe++
      if (source[probe] === ':') {
        probe++
        while (probe < source.length && /[\t ]/.test(source[probe]!)) probe++
      }
      if (source[probe] === '{') {
        const close = source.indexOf('}', probe + 1)
        if (close < 0) throw new Error(`Radar statement is missing a closing "}": "${source.slice(start).trim()}"`)
        i = close + 1
        out.push(source.slice(start, i).trim())
        if (parserObservationActive('radar')) observeParserStatement('radar', keyword, out[out.length - 1]!, { offset: start + baseOffset, endOffset: i + baseOffset, unit: 'normalized' })
        continue
      }
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i++
      const statement = source.slice(start, i).trim()
      if (statement) {
        out.push(statement)
        if (parserObservationActive('radar')) observeParserStatement('radar', keyword, statement, { offset: start + baseOffset, endOffset: i + baseOffset, unit: 'normalized' })
      }
      continue
    }

    let squareDepth = 0
    let braceDepth = 0
    let quote: '"' | "'" | null = null
    let escaped = false
    for (; i < source.length; i++) {
      const ch = source[i]!
      if (escaped) { escaped = false; continue }
      if (quote && ch === '\\') { escaped = true; continue }
      if (ch === '"' || ch === "'") {
        if (quote === ch) quote = null
        else if (quote === null) quote = ch
        continue
      }
      if (quote) continue
      if (ch === '[') squareDepth++
      else if (ch === ']') squareDepth--
      else if (ch === '{') braceDepth++
      else if (ch === '}') braceDepth--
      if (squareDepth < 0 || braceDepth < 0) {
        throw new Error(`Radar statement has an unexpected closing delimiter: "${source.slice(start, i + 1).trim()}"`)
      }
      if ((ch === '\n' || ch === '\r') && squareDepth === 0 && braceDepth === 0) break
      if (/[\t ]/.test(ch) && squareDepth === 0 && braceDepth === 0) {
        let next = i + 1
        while (next < source.length && /[\t ]/.test(source[next]!)) next++
        let previous = i - 1
        while (previous >= start && /[\t ]/.test(source[previous]!)) previous--
        if (source[previous] !== ',' && statementKeywordAt(source, next)) break
      }
    }
    if (quote || squareDepth !== 0 || braceDepth !== 0) {
      throw new Error(`Radar statement has unbalanced quotes or delimiters: "${source.slice(start, i).trim()}"`)
    }
    const statement = source.slice(start, i).trim()
    if (statement) {
      out.push(statement)
      if (parserObservationActive('radar')) observeParserStatement('radar', keyword ?? 'unrecognized', statement, { offset: start + baseOffset, endOffset: i + baseOffset, unit: 'normalized' })
    }
  }
  return out
}

/** Parse a single non-negative radar number; throws loudly otherwise. */
function parseRadarNumber(raw: string, context: string): number {
  const t = raw.trim()
  if (t.startsWith('-') || t.startsWith('+')) {
    throw new Error(`Radar ${context} "${t}" has a sign — radar numbers must be non-negative (the grammar has no sign token).`)
  }
  if (!NUMBER_RE.test(t)) throw new Error(`Radar ${context} "${t}" is not a valid number.`)
  const value = Number.parseFloat(t)
  if (!Number.isFinite(value)) throw new Error(`Radar ${context} "${t}" is not finite.`)
  return value
}

function parseRadarTicks(raw: string): number {
  const ticks = parseRadarNumber(raw, 'ticks')
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > MAX_RADAR_TICKS) {
    throw new Error(`Radar ticks must be an integer from 1 through ${MAX_RADAR_TICKS}, got "${raw.trim()}".`)
  }
  return ticks
}

function parseAxisItem(item: string): RadarAxis {
  const match = item.match(ID_LABEL_RE)
  if (!match) {
    throw syntaxError({
      what: `Invalid radar axis: "${item}"`,
      expectedForm: 'an id (not ending in "-") with an optional quoted label',
      example: 'axis speed["Top Speed"], range',
    })
  }
  const id = match[1]!
  const label = match[2] !== undefined
    ? shown(normalizeBrTags(decodeQuotedString(match[2]!, `axis "${id}" label`)))
    : id
  return { id, label }
}

function parseCurveItem(item: string, axes: RadarAxis[]): RadarCurve {
  const match = item.match(CURVE_ITEM_RE)
  if (!match) {
    throw syntaxError({
      what: `Invalid radar curve: "${item}"`,
      expectedForm: 'an id (not ending in "-") with an optional quoted label and a `{…}` value block',
      example: 'curve a["Alice"]{85, 90, 80}',
    })
  }
  const id = match[1]!
  const label = match[2] !== undefined
    ? shown(normalizeBrTags(decodeQuotedString(match[2]!, `curve "${id}" label`)))
    : id
  const entries = splitTopLevel(match[3]!, `curve "${id}" value block`)

  // A leading number/sign denotes the positional form. Everything else must
  // be a keyed axis reference. The two forms cannot mix.
  const keyedFlags = entries.map(entry => !/^[+-]?(?:\d|\.)/.test(entry))
  const anyKeyed = keyedFlags.some(Boolean)
  const allKeyed = keyedFlags.every(Boolean)
  if (anyKeyed && !allKeyed) {
    throw new Error(`Radar curve "${id}" mixes positional and keyed entries — use one form.`)
  }
  if (!anyKeyed) return { id, label, values: entries.map(entry => parseRadarNumber(entry, `curve "${id}" value`)) }

  if (axes.length === 0) {
    throw new Error(`Radar curve "${id}" uses keyed entries (axis: value) but no axes are declared.`)
  }
  const byAxis = new Map<string, number>()
  for (const entry of entries) {
    const keyed = entry.match(KEYED_ENTRY_RE)
    if (!keyed) throw new Error(`Radar curve "${id}" has an invalid keyed entry: "${entry}".`)
    const axisId = keyed[1]!
    const value = parseRadarNumber(keyed[2]!, `curve "${id}" entry for "${axisId}"`)
    // Mermaid resolves duplicate keyed entries with Array.find: first wins.
    if (!byAxis.has(axisId)) {
      byAxis.set(axisId, value)
      if (parserObservationActive('radar')) observeParserMutation('radar', 'setCurveAxisValue', { curve: id, axis: axisId, value })
    }
  }
  const values = axes.map(axis => {
    const value = byAxis.get(axis.id)
    if (value === undefined) throw new Error(`Radar curve "${id}" is missing an entry for axis "${axis.id}".`)
    if (parserObservationActive('radar')) observeParserMutation('radar', 'resolveCurveAxisValue', { curve: id, axis: axis.id, value })
    return value
  })
  return { id, label, values }
}

/** Parse Mermaid radar source after wrapper normalization/comment extraction. */
export function parseRadarChart(lines: string[], options: RadarParseOptions = {}): RadarChart {
  return spellingMarkersInErrors(() => readRadarChart(lines, options))
}

function readRadarChart(lines: string[], options: RadarParseOptions): RadarChart {
  // Mermaid's hidden SINGLE_LINE_COMMENT token applies after every statement,
  // including title free text and multiline curve blocks, but not inside a
  // quoted label, which runs to its closing quote across line breaks. The
  // universal scanner owns accessibility, whose text keeps a `%%` as every
  // family's does (docs/project/divergences.md BUG-53); the family rule
  // applies to the lines it leaves.
  const physical = joinQuotedTextLines(lines.join('\n').split(/\r?\n/), RADAR_QUOTED_TEXT)
  const scanned = scanAccessibilityDirectives(physical)
  requireClosedAccessibility(scanned)
  const source = scanned.familyLines.map(stripTrailingComment).join('\n').trimStart()
  if (!source) throw new Error('Radar chart is empty')
  const header = source.match(HEADER_RE)
  if (!header) throw new Error(`Radar chart must start with "radar-beta", got: "${source.split(/\r?\n/, 1)[0]}"`)
  if (parserObservationActive('radar')) observeParserStatement('radar', 'header', header[0], { offset: 0, endOffset: header[0].length, unit: 'normalized' })
  // A character reference is content (owner decision 110): the grammar reads
  // it as a marker, so it never separates a list or spells an id, and the
  // text it stands in shows its character once (shown). An accessibility
  // statement is the universal directive's, read as written, and its value
  // stored as it is shown (accessibilityText), once.
  const statements = bodyStatements(source.slice(header[0].length), header[0].length)
    .map(statement => /^acc(?:Title|Descr)\b/i.test(statement) ? statement : toCharacterReferenceMarkers(statement))

  let title = options.title
  if (title !== undefined && parserObservationActive('radar')) observeParserMutation('radar', 'setFrontmatterTitle', title)
  const accessibility: NonNullable<RadarChart['accessibility']> = {
    ...(scanned.accessibility.title !== undefined ? { title: accessibilityText(scanned.accessibility.title) } : {}),
    ...(scanned.accessibility.descr !== undefined ? { description: accessibilityText(scanned.accessibility.descr) } : {}),
  }
  const axes: RadarAxis[] = []
  const pendingCurves: string[] = []
  let min = 0
  let max: number | undefined
  let ticks = 5
  let graticule: 'circle' | 'polygon' = 'circle'
  let showLegend = true
  const statementAccessibility: NonNullable<RadarChart['statementAccessibility']> = {}

  for (let i = 0; i < statements.length; i++) {
    const line = statements[i]!
    let match: RegExpMatchArray | null

    // A block reads its lines as the envelope does.
    const accessibilityDirective = parseAccessibilityDirective(line.split('\n'), 0)
    if (accessibilityDirective === undefined) throw new Error('Radar accDescr block is missing a closing "}"')
    // Mermaid keeps whichever value is written last. The envelope has taken
    // the directives on lines of their own out of order, so one of those
    // wins, as in XYChart (verify reports radar_accessibility_order).
    if (accessibilityDirective !== null) {
      const value = accessibilityText(accessibilityDirective.value)
      if (accessibilityDirective.title) {
        statementAccessibility.title = accessibilityDirective.value
        if (scanned.accessibility.title === undefined) accessibility.title = value
      } else {
        statementAccessibility.descr = accessibilityDirective.value
        if (scanned.accessibility.descr === undefined) accessibility.description = value
      }
      if (parserObservationActive('radar')) observeParserMutation('radar', accessibilityDirective.title ? 'setAccessibilityTitle' : 'setAccessibilityDescription', value)
      continue
    }
    if ((match = line.match(TITLE_RE))) {
      title = shown(normalizeBrTags((match[1] ?? '').trim()))
      if (parserObservationActive('radar')) observeParserMutation('radar', 'setTitle', title)
      continue
    }
    if ((match = line.match(AXIS_RE))) {
      for (const item of splitTopLevel(match[1]!, 'axis list')) {
        if (axes.length >= MAX_RADAR_AXES) {
          throw new Error(`Radar charts support at most ${MAX_RADAR_AXES} axes.`)
        }
        axes.push(parseAxisItem(item))
        if (parserObservationActive('radar')) observeParserMutation('radar', 'appendAxis', axes[axes.length - 1])
      }
      continue
    }
    if ((match = line.match(CURVE_RE))) {
      for (const item of splitTopLevel(match[1]!, 'curve list')) {
        pendingCurves.push(item)
        if (parserObservationActive('radar')) observeParserMutation('radar', 'appendPendingCurve', item)
      }
      continue
    }
    if (OPTION_RE.test(line)) {
      for (const option of splitTopLevel(line, 'option list')) {
        const optionMatch = option.match(OPTION_RE)
        if (!optionMatch) throw new Error(`Invalid radar option: "${option}"`)
        const name = optionMatch[1]!.toLowerCase()
        const value = optionMatch[2]!.trim()
        switch (name) {
          case 'showlegend':
            if (!/^(true|false)$/i.test(value)) throw new Error(`Radar showLegend must be true or false, got "${value}".`)
            showLegend = value.toLowerCase() === 'true'
            if (parserObservationActive('radar')) observeParserMutation('radar', 'setShowLegend', showLegend)
            break
          case 'ticks':
            ticks = parseRadarTicks(value)
            if (parserObservationActive('radar')) observeParserMutation('radar', 'setTicks', ticks)
            break
          case 'max':
            max = parseRadarNumber(value, 'max')
            if (parserObservationActive('radar')) observeParserMutation('radar', 'setMax', max)
            break
          case 'min':
            min = parseRadarNumber(value, 'min')
            if (parserObservationActive('radar')) observeParserMutation('radar', 'setMin', min)
            break
          case 'graticule':
            if (value !== 'circle' && value !== 'polygon') throw new Error(`Radar graticule must be circle or polygon, got "${value}".`)
            graticule = value
            if (parserObservationActive('radar')) observeParserMutation('radar', 'setGraticule', graticule)
            break
        }
      }
      continue
    }
    throw syntaxError({
      what: `Unrecognized radar chart line: "${line}"`,
      expectedForm: 'a title, accessibility directive, axis, curve, or option (min/max/ticks/graticule/showLegend)',
      example: 'axis a, b, c',
    })
  }

  const curves = pendingCurves.map(item => {
    const curve = parseCurveItem(item, axes)
    if (parserObservationActive('radar')) observeParserMutation('radar', 'resolveCurve', curve)
    return curve
  })
  if (max !== undefined && max <= min) throw new Error(`Radar max (${max}) must be greater than min (${min}).`)

  return {
    title,
    ...(accessibility.title || accessibility.description ? { accessibility } : {}),
    ...(Object.keys(statementAccessibility).length > 0 ? { statementAccessibility } : {}),
    axes,
    curves,
    min,
    max,
    ticks,
    graticule,
    showLegend,
  }
}
