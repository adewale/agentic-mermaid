import { decodeXML } from 'entities'
import { INIT_DIRECTIVE_REGEX, matchMermaidFrontmatter, MERMAID_DIRECTIVE_REGEX, splitHeaderStatement } from '../mermaid-source-wrapper.ts'
import { mermaidEntityPrepass } from './mermaid-entities.ts'

export type MermaidCleanupView = 'text' | 'payloadText' | 'authoredPayloadText' | 'lineText' | 'upstreamText' | 'prepassedText'
export type MermaidCleanupReason = 'line-ending' | 'xml-entity' | 'html-attribute-quotes' | 'style-semicolon' | 'grammar-accessibility' | 'header-separator'
export type MermaidCleanupBias = 'start' | 'end'

/** Locate a physical terminator while a source-preserving grammar scans the
 * authored view. CRLF and lone CR have the same boundary as normalized LF. */
export function mermaidLineEnd(source: string, start: number): number {
  const ending = /[\r\n]/g
  ending.lastIndex = start
  return ending.exec(source)?.index ?? -1
}

/** Offsets are UTF-16 boundaries, matching String.slice and public source spans. */
export interface MermaidCleanupEdit {
  readonly originalStart: number
  readonly originalEnd: number
  readonly cleanedStart: number
  readonly cleanedEnd: number
}

/** One sparse transformation. Coordinates refer to this pass's input/output. */
export interface MermaidCleanupMapping {
  readonly edits: readonly MermaidCleanupEdit[]
}

export interface MermaidCleanupChange extends MermaidCleanupEdit {
  readonly reason: MermaidCleanupReason
  readonly view: MermaidCleanupView
  readonly line: number
  readonly col: number
}

/** Immutable data only: safe to retain in normalized sources and request snapshots. */
export interface MermaidCleanup {
  readonly originalText: string
  /** Generous rendering convention: XML decode once and normalize line endings. */
  readonly text: string
  /** CRLF normalized, lone CR retained for grammar-owned payload identities. */
  readonly payloadText: string
  /** The same payload-aware line endings without transport XML decoding. */
  readonly authoredPayloadText: string
  /** Authored grammar spelling with CRLF and lone CR normalized. */
  readonly lineText: string
  /** Mermaid's cleanupText result: normalized line endings and tag quotes.
   * The generous grammar preserves authored quotes instead. */
  readonly upstreamText: string
  /** Authored spelling after line endings and the style/classDef semicolon pass. */
  readonly prepassedText: string
  readonly changes: readonly MermaidCleanupChange[]
  readonly mappings: readonly MermaidCleanupMapping[]
  readonly lineMappings: readonly MermaidCleanupMapping[]
  readonly upstreamMappings: readonly MermaidCleanupMapping[]
  readonly prepassedMappings: readonly MermaidCleanupMapping[]
}

interface Replacement { start: number; end: number; text: string }
interface PendingChange { reason: MermaidCleanupReason; stage: number; edit: MermaidCleanupEdit }
interface MappedText { text: string; mappings: readonly MermaidCleanupMapping[]; changes: readonly PendingChange[] }

const NO_MAPPINGS: readonly MermaidCleanupMapping[] = Object.freeze([])
const NO_CHANGES: readonly MermaidCleanupChange[] = Object.freeze([])
const NO_PENDING_CHANGES: readonly PendingChange[] = Object.freeze([])

function identityCleanup(originalText: string): MermaidCleanup {
  return Object.freeze({ originalText, text: originalText, payloadText: originalText, authoredPayloadText: originalText, lineText: originalText, upstreamText: originalText, prepassedText: originalText,
    changes: NO_CHANGES, mappings: NO_MAPPINGS, lineMappings: NO_MAPPINGS,
    upstreamMappings: NO_MAPPINGS, prepassedMappings: NO_MAPPINGS })
}

function transform(value: MappedText, replacements: readonly Replacement[], reason: MermaidCleanupReason): MappedText {
  if (replacements.length === 0) return value
  const parts: string[] = []
  const edits: MermaidCleanupEdit[] = []
  let cursor = 0
  let delta = 0
  for (const replacement of replacements) {
    parts.push(value.text.slice(cursor, replacement.start), replacement.text)
    const cleanedStart = replacement.start + delta
    edits.push(Object.freeze({ originalStart: replacement.start, originalEnd: replacement.end,
      cleanedStart, cleanedEnd: cleanedStart + replacement.text.length }))
    delta += replacement.text.length - (replacement.end - replacement.start)
    cursor = replacement.end
  }
  parts.push(value.text.slice(cursor))
  const stage = value.mappings.length
  return { text: parts.join(''), mappings: [...value.mappings, Object.freeze({ edits: Object.freeze(edits) })],
    changes: [...value.changes, ...edits.map(edit => ({ reason, stage, edit }))] }
}

function matchedReplacements(text: string, expression: RegExp, replacement: (token: string) => string): Replacement[] {
  const result: Replacement[] = []
  for (const match of text.matchAll(expression)) {
    const next = replacement(match[0])
    if (next !== match[0]) result.push({ start: match.index, end: match.index + match[0].length, text: next })
  }
  return result
}

function normalizeLineEndings(value: MappedText): MappedText {
  return value.text.includes('\r')
    ? transform(value, matchedReplacements(value.text, /\r\n?/g, () => '\n'), 'line-ending') : value
}

function quoteCleanup(value: MappedText): MappedText {
  const lastClose = value.text.includes('<') ? value.text.lastIndexOf('>') : -1
  if (lastClose < 0) return value
  const replacements: Replacement[] = []
  // Restricting to the final '>' avoids quadratic failed tag scans on long
  // runs of '<word' without a closing bracket.
  for (const tag of value.text.slice(0, lastClose + 1).matchAll(/<(\w+)([^>]*)>/g)) {
    const attributesStart = tag.index + 1 + tag[1]!.length
    for (const attribute of tag[2]!.matchAll(/="([^"]*)"/g)) {
      const start = attributesStart + attribute.index + 1
      // Map each quote separately, preserving exact intervening label spans.
      replacements.push({ start, end: start + 1, text: "'" },
        { start: start + attribute[0].length - 2, end: start + attribute[0].length - 1, text: "'" })
    }
  }
  return transform(value, replacements, 'html-attribute-quotes')
}

function semicolonCleanup(value: MappedText): MappedText {
  if (!value.text.includes(';') || (!value.text.includes('style') && !value.text.includes('classDef'))) return value
  const replacements: Replacement[] = []
  for (const segment of value.text.matchAll(/[^\r\n\u2028\u2029]+/g)) {
    if (!segment[0].includes(';') || (!segment[0].includes('style') && !segment[0].includes('classDef'))) continue
    const cleaned = mermaidEntityPrepass(segment[0])
    // Each keyword removes the current last semicolon, at most twice.
    let before = segment[0].length
    const removedSemicolons: Replacement[] = []
    for (let removed = segment[0].length - cleaned.length; removed > 0; removed--) {
      const index = segment[0].lastIndexOf(';', before - 1)
      removedSemicolons.push({ start: segment.index + index, end: segment.index + index + 1, text: '' })
      before = index
    }
    replacements.push(...removedSemicolons.reverse())
  }
  const merged: Replacement[] = []
  for (const replacement of replacements) {
    const previous = merged.at(-1)
    if (previous && previous.end === replacement.start) previous.end = replacement.end
    else merged.push(replacement)
  }
  return transform(value, merged, 'style-semicolon')
}

/** Map across one pass. Exact boundaries stay exact; a boundary inside a
 * replacement selects its start or end. Deletions use the same explicit bias. */
function mapOffset(mapping: MermaidCleanupMapping, offset: number, bias: MermaidCleanupBias, forward = false): number {
  const edits = mapping.edits
  let low = 0
  let high = edits.length
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    const start = forward ? edits[middle]!.originalStart : edits[middle]!.cleanedStart
    if (start <= offset) low = middle + 1
    else high = middle
  }
  if (low === 0) return offset
  const edit = edits[low - 1]!
  const start = forward ? edit.originalStart : edit.cleanedStart
  const end = forward ? edit.originalEnd : edit.cleanedEnd
  const targetStart = forward ? edit.cleanedStart : edit.originalStart
  const targetEnd = forward ? edit.cleanedEnd : edit.originalEnd
  if (offset > end) return offset + targetEnd - end
  if (offset === start && start !== end) return targetStart
  if (offset === end && start !== end) return targetEnd
  return bias === 'start' ? targetStart : targetEnd
}

function backwards(mappings: readonly MermaidCleanupMapping[], offset: number, bias: MermaidCleanupBias, through = mappings.length): number {
  for (let index = through - 1; index >= 0; index--) offset = mapOffset(mappings[index]!, offset, bias)
  return offset
}

function mappingsFor(receipt: MermaidCleanup, view: MermaidCleanupView): readonly MermaidCleanupMapping[] {
  // Lone-CR replacement is length preserving, so payload views share the
  // exact boundary mappings of their fully normalized counterparts.
  return view === 'text' || view === 'payloadText' ? receipt.mappings : view === 'lineText' || view === 'authoredPayloadText' ? receipt.lineMappings
    : view === 'upstreamText' ? receipt.upstreamMappings : receipt.prepassedMappings
}

export function originalMermaidOffset(receipt: MermaidCleanup, offset: number, bias: MermaidCleanupBias = 'start', view: MermaidCleanupView = 'text'): number {
  if (!Number.isInteger(offset) || offset < 0 || offset > receipt[view].length) throw new RangeError('Cleanup offset is outside the selected source view')
  return backwards(mappingsFor(receipt, view), offset, bias)
}

/** Translate an authored UTF-16 boundary into the selected cleanup view. */
export function cleanedMermaidOffset(receipt: MermaidCleanup, offset: number, bias: MermaidCleanupBias = 'start', view: MermaidCleanupView = 'text'): number {
  if (!Number.isInteger(offset) || offset < 0 || offset > receipt.originalText.length) throw new RangeError('Cleanup offset is outside the original source')
  for (const mapping of mappingsFor(receipt, view)) offset = mapOffset(mapping, offset, bias, true)
  return offset
}

/** Inclusive provenance: a range boundary at a removed semicolon includes that
 * semicolon. Use originalMermaidOffset with an explicit bias for token bounds. */
export function originalMermaidRange(receipt: MermaidCleanup, start: number, end: number, view: MermaidCleanupView = 'text'): { start: number; end: number } {
  if (end < start) throw new RangeError('Cleanup range ends before it starts')
  return { start: originalMermaidOffset(receipt, start, 'start', view), end: originalMermaidOffset(receipt, end, 'end', view) }
}

export function authoredMermaidSlice(receipt: MermaidCleanup, start: number, end: number, view: MermaidCleanupView = 'text'): string {
  const range = originalMermaidRange(receipt, start, end, view)
  return receipt.originalText.slice(range.start, range.end)
}

function changeRecords(value: MappedText, view: MermaidCleanupView, lineStarts: readonly number[], only?: MermaidCleanupReason): MermaidCleanupChange[] {
  const changes: MermaidCleanupChange[] = []
  for (const { reason, stage, edit } of value.changes) {
    if (only !== undefined && reason !== only) continue
    const originalStart = backwards(value.mappings, edit.originalStart, 'start', stage)
    const originalEnd = backwards(value.mappings, edit.originalEnd, 'end', stage)
    let cleanedStart = edit.cleanedStart
    let cleanedEnd = edit.cleanedEnd
    for (let index = stage + 1; index < value.mappings.length; index++) {
      cleanedStart = mapOffset(value.mappings[index]!, cleanedStart, 'start', true)
      cleanedEnd = mapOffset(value.mappings[index]!, cleanedEnd, 'end', true)
    }
    let low = 0
    let high = lineStarts.length
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      if (lineStarts[middle]! <= originalStart) low = middle + 1
      else high = middle
    }
    const line = Math.max(1, low)
    changes.push(Object.freeze({ reason, view, originalStart, originalEnd, cleanedStart, cleanedEnd,
      line, col: originalStart - lineStarts[line - 1]! + 1 }))
  }
  return changes
}

const XML_REFERENCE = /&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/y
const SEPARATOR = /[^\S\u2028\u2029]|;/

/** The separators around a source's header that character references spell:
 * whitespace and line breaks before the family keyword (`&#10;kanban`), the
 * space or `;` after it (`xychart-beta&#32;horizontal`,
 * `stateDiagram-v2&#59;A`), the space or `;` before a statement the request
 * reads on the header line (`journey&#32;section Work`), and the line break
 * that ends that line (`kanban&#10;a`). The request decodes the whole source
 * before it finds and reads the header, so it reads these as separators; this
 * is the one place that decides them, finding the header where the request
 * does, and every view of the source reads them written out, one change per
 * contiguous run. Everything else, the keyword and the references inside a
 * directive or a comment's text included, keeps its authored spelling. Pinned
 * Mermaid reads no reference as a separator: it rejects the header, or reads
 * the reference as text. */
export function entitySeparatedHeader(text: string): ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }> {
  if (!text.includes('&')) return []
  // One walk decodes the source as the request reads it: a reference that
  // decodes is one token, any other character its own.
  let decoded = ''
  const references: Array<{ from: number; to: number; start: number; text: string }> = []
  for (let end = 0; end < text.length;) {
    const ampersand = text.indexOf('&', end)
    if (ampersand < 0) { decoded += text.slice(end); break }
    decoded += text.slice(end, ampersand)
    XML_REFERENCE.lastIndex = ampersand
    const reference = XML_REFERENCE.exec(text)?.[0]
    const value = reference === undefined ? undefined : decodeXML(reference)
    if (reference === undefined || value === reference) { decoded += '&'; end = ampersand + 1; continue }
    references.push({ from: ampersand, to: ampersand + reference.length, start: decoded.length, text: value! })
    decoded += value
    end = ampersand + reference.length
  }
  if (references.length === 0) return []
  // The header line is the first line the request reads in that text: after
  // frontmatter, with directives and comment lines aside (mermaidFirstLine).
  const bodyStart = matchMermaidFrontmatter(decoded)?.source.length ?? 0
  const directives: Array<[number, number]> = []
  // A replacer's offset follows the pattern's groups; the line break a
  // directive line ends with is a separator, not the directive.
  const blank = (token: string, ...rest: unknown[]) => {
    const offset = rest.at(-2) as number
    directives.push([bodyStart + offset, bodyStart + offset + token.replace(/[\r\n]+$/, '').length])
    return token.replace(/[^\r\n]/g, ' ')
  }
  const body = decoded.slice(bodyStart).replace(new RegExp(INIT_DIRECTIVE_REGEX.source, 'gm'), blank).replace(MERMAID_DIRECTIVE_REGEX, blank)
  let lineStart = -1, line = ''
  for (const row of body.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    line = row[0].replace(/[\r\n]+$/, '')
    if (line.trim() && !line.trim().startsWith('%%')) { lineStart = bodyStart + row.index; break }
    if (row.index + row[0].length >= body.length) break
  }
  if (lineStart < 0) return []
  const keywordStart = lineStart + line.length - line.trimStart().length
  const keywordEnd = keywordStart + line.slice(keywordStart - lineStart).search(/[\s;]|$/)
  const split = splitHeaderStatement(line)
  const ranges: Array<[number, number]> = []
  for (const start of [keywordEnd, ...split !== line ? [lineStart + split.split('\n')[0]!.length] : [], lineStart + line.trimEnd().length]) {
    let end = start
    while (end < decoded.length && SEPARATOR.test(decoded[end]!)) end++
    ranges.push([start, end])
  }
  // Before the keyword, a reference is a separator where it spells whitespace
  // that starts its line, or a line break, outside a directive: one walk.
  const separators: typeof references = []
  directives.sort((a, b) => a[0] - b[0])
  let cursor = bodyStart, lineStartsBlank = true, directive = 0
  for (const reference of references) {
    const inRange = ranges.some(([start, end]) => reference.start >= start && reference.start + reference.text.length <= end)
    if (!inRange && reference.start >= keywordStart) continue
    if (!inRange) {
      if (reference.start < bodyStart) continue
      for (; cursor < reference.start; cursor++) {
        if (decoded[cursor] === '\n' || decoded[cursor] === '\r') lineStartsBlank = true
        else if (/\S/.test(decoded[cursor]!)) lineStartsBlank = false
      }
      while (directive < directives.length && directives[directive]![1] <= reference.start) directive++
      const inDirective = directive < directives.length && directives[directive]![0] < reference.start + reference.text.length
      if (inDirective || !/^[^\S\u2028\u2029]+$/.test(reference.text) || !(lineStartsBlank || /[\r\n]/.test(reference.text))) continue
    }
    // A written `&` would be decoded again in the request's view, so it stays
    // a reference.
    if (!reference.text.includes('&')) separators.push(reference)
  }
  // One change per contiguous run: references joined by authored whitespace
  // are written out together, that whitespace as it is.
  const runs: Array<{ start: number; end: number; text: string }> = []
  let first: typeof separators[number] | undefined, last: typeof separators[number] | undefined
  const close = () => { if (first && last) runs.push({ start: first.from, end: last.to, text: decoded.slice(first.start, last.start + last.text.length) }) }
  for (const separator of separators) {
    if (last && /^[^\S\u2028\u2029]*$/.test(text.slice(last.to, separator.from))) { last = separator; continue }
    close()
    first = last = separator
  }
  close()
  return runs
}

/** The authored source with the header's separators that references spell
 * written out, as every view of the receipt reads them
 * (entitySeparatedHeader), for a reader of the authored bytes;
 * `authoredOffset` maps an offset in it back to the authored source, and
 * `separatedOffset` an authored offset into it. */
export function headerSeparatedText(receipt: MermaidCleanup): { readonly text: string; readonly separators: readonly MermaidCleanupChange[]; authoredOffset(offset: number): number; separatedOffset(offset: number): number } {
  const separators = receipt.changes.filter(change => change.reason === 'header-separator')
  if (separators.length === 0) return { text: receipt.originalText, separators, authoredOffset: offset => offset, separatedOffset: offset => offset }
  let text = '', cursor = 0
  const edits: Array<{ start: number; end: number; authoredStart: number; authoredEnd: number }> = []
  for (const separator of separators) {
    text += receipt.originalText.slice(cursor, separator.originalStart)
    const start = text.length
    // A run holds references and authored whitespace only; its line breaks
    // stay as spelled, as an authored CRLF does.
    text += decodeXML(receipt.originalText.slice(separator.originalStart, separator.originalEnd))
    edits.push({ start, end: text.length, authoredStart: separator.originalStart, authoredEnd: separator.originalEnd })
    cursor = separator.originalEnd
  }
  text += receipt.originalText.slice(cursor)
  return {
    text,
    separators,
    // An offset inside a written-out separator maps to its authored end.
    authoredOffset: offset => {
      let delta = 0
      for (const edit of edits) {
        if (offset <= edit.start) break
        if (offset < edit.end) return edit.authoredEnd
        delta = edit.authoredEnd - edit.end
      }
      return offset + delta
    },
    // An offset inside an authored reference maps to the end of what it spells.
    separatedOffset: offset => {
      let delta = 0
      for (const edit of edits) {
        if (offset <= edit.authoredStart) break
        if (offset < edit.authoredEnd) return edit.end
        delta = edit.end - edit.authoredEnd
      }
      return offset + delta
    },
  }
}

/** One shared receipt retains both authored provenance and Mermaid's cleanup
 * quirks. It does not eagerly decode #entity; codes into grammar delimiters,
 * except, for a whole source (`header`), the header line's separators that
 * references spell (entitySeparatedHeader), which every view reads decoded. */
export function cleanupMermaidSource(originalText: string, grammarFields: readonly Replacement[] = [], header = false): MermaidCleanup {
  const hasCarriageReturn = originalText.includes('\r')
  const hasXmlEntity = originalText.includes('&')
  const hasQuotedTag = originalText.includes('<') && originalText.includes('="') && originalText.includes('>')
  const hasStyleSemicolon = originalText.includes(';') && (originalText.includes('style') || originalText.includes('classDef'))
  if (!grammarFields.length && !hasCarriageReturn && !hasXmlEntity && !hasQuotedTag && !hasStyleSemicolon) return identityCleanup(originalText)
  const original: MappedText = { text: originalText, mappings: NO_MAPPINGS, changes: NO_PENDING_CHANGES }
  const fields = transform(original, grammarFields, 'grammar-accessibility')
  const initial = header && hasXmlEntity ? transform(fields, entitySeparatedHeader(fields.text), 'header-separator') : fields
  const normalized = normalizeLineEndings(initial)
  const xmlDecoded = hasXmlEntity
    ? transform(initial, matchedReplacements(initial.text, /&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, decodeXML), 'xml-entity')
    : initial
  const semantic = xmlDecoded === initial ? normalized : normalizeLineEndings(xmlDecoded)
  const prepassed = hasStyleSemicolon ? semicolonCleanup(normalized) : normalized
  const upstream = hasQuotedTag ? quoteCleanup(normalized) : normalized
  if (semantic === original && prepassed === original && upstream === original) return identityCleanup(originalText)
  const lineStarts = [0]
  for (let index = 0; index < originalText.length; index++) {
    if (originalText[index] === '\r') {
      if (originalText[index + 1] === '\n') index++
      lineStarts.push(index + 1)
    } else if (originalText[index] === '\n') lineStarts.push(index + 1)
  }
  // Line endings have one diagnostic record, in the semantic view. Other views
  // retain their mappings without copying the same change record three times.
  const changes = [...changeRecords(semantic, 'text', lineStarts),
    ...changeRecords(prepassed, 'prepassedText', lineStarts, 'style-semicolon'),
    ...changeRecords(upstream, 'upstreamText', lineStarts, 'html-attribute-quotes')]
  return Object.freeze({ originalText, text: semantic.text,
    payloadText: xmlDecoded.text.includes('\r') ? xmlDecoded.text.replace(/\r\n/g, '\n') : xmlDecoded.text,
    authoredPayloadText: hasCarriageReturn ? initial.text.replace(/\r\n/g, '\n') : initial.text,
    lineText: normalized.text, upstreamText: upstream.text, prepassedText: prepassed.text,
    changes: Object.freeze(changes), mappings: Object.freeze(semantic.mappings),
    lineMappings: Object.freeze(normalized.mappings),
    upstreamMappings: Object.freeze(upstream.mappings), prepassedMappings: Object.freeze(prepassed.mappings) })
}
