/**
 * Mermaid entity codes (`#name;`, `#123;`), faithful to pinned Mermaid 11.16.
 *
 * Upstream runs `encodeEntities` over the whole source before any grammar
 * sees it (`utils.ts`, called from `Diagram.fromText`): it strips the last `;`
 * of qualifying `style`/`classDef` lines, then rewrites each `#\w+;` into an
 * opaque marker (`ﬂ°name¶ß`, or `ﬂ°°123¶ß` for digits). Grammars see markers
 * as ordinary text, so an entity code never closes a string, starts a comment
 * or separates statements. Only the final SVG resolves them: `decodeEntities`
 * turns markers into `&name;` / `&#123;` and the browser's HTML parser expands
 * those, so `#lt;` displays a literal `<`, never a tag.
 *
 * The layers, in upstream order:
 *   mermaidEntityPrepass(line)   the `style`/`classDef` semicolon strip
 *   toEntityMarkers(text)        `#…;` → markers; the form upstream's DB keys
 *   projectEntityMarkers(text)   markers → displayed characters
 *   decodeMermaidEntities(text)  toEntityMarkers, then projectEntityMarkers
 *   encodeMermaidEntities(text)  the writer: decodeMermaidEntities inverts it
 * The two display functions live in ./mermaid-entity-display.ts, which uses
 * the HTML5 named-reference table for names beyond XML's five; this module
 * (markers and the writer) does not, so grammars can use it without pulling
 * the table into their bundle.
 */

/** Characters an entity must never produce (C0 controls, DEL and C1). */
export const TERMINAL_CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/

const ENTITY_CODE_RE = /#\w+;/g
/** Upstream's markers: `ﬂ°°123¶ß` (digits) or `ﬂ°name¶ß`, and the empty
 * marker `ﬂ°¶ß`, which holds an authored `ﬂ°` (toEntityMarkers). A marker's
 * name group is `''` for the empty one. */
export const ENTITY_MARKER_RE = /ﬂ°°(\d+)¶ß|ﬂ°(\w*)¶ß/g

import { characterReferenceAt, XML_NAMED_ENTITIES } from './character-references.ts'

/**
 * Upstream's first `encodeEntities` step, per physical line: strip the last
 * `;` of a line where `style`/`classDef` precedes a `:` whose non-space run
 * reaches a `#` before that semicolon (`/style.*:\S*#.*;/`). It applies to any
 * line, quoted label text included, so identity must observe it.
 */
export function mermaidEntityPrepass(line: string): string {
  // The upstream greedy regex backtracks catastrophically on repeated
  // keyword/hash text. Its effect on one physical line is simply to strip
  // the last semicolon if a qualifying keyword/colon/hash chain exists.
  // JavaScript's `.` stops at all four line terminators, including U+2028
  // and U+2029 that can appear inside a quoted label without a physical LF.
  return line.replace(/[^\r\n\u2028\u2029]+/g, segment =>
    stripEntityPrepassSemicolon(stripEntityPrepassSemicolon(segment, 'style'), 'classDef'))
}

/** Build a complete statement before deciding which text needs protection.
 * The global prepass can start in one field and reach an entity in another.
 * Producers own their grammar punctuation and reserve colons only in text. */
export function protectMermaidEntityPrepass(produce: (reserved: string) => string): string {
  const written = produce('')
  if (mermaidEntityPrepass(written) === written) return written
  const protectedText = produce(':')
  if (mermaidEntityPrepass(protectedText) !== protectedText) throw new Error('Mermaid statement cannot protect its text from the global entity prepass')
  return protectedText
}

function stripEntityPrepassSemicolon(line: string, keyword: string): string {
  const lastSemicolon = line.lastIndexOf(';')
  if (lastSemicolon < 0 || !line.includes(keyword)) return line
  const viableFrom = new Uint8Array(line.length + 1)
  let nextHash = -1
  let viable = false
  for (let i = line.length - 1; i >= 0; i--) {
    const character = line[i]!
    if (/\s/.test(character)) nextHash = -1
    else if (character === '#') nextHash = i
    if (character === ':' && nextHash >= 0 && nextHash < lastSemicolon) viable = true
    viableFrom[i] = viable ? 1 : 0
  }
  for (let start = line.indexOf(keyword); start >= 0; start = line.indexOf(keyword, start + keyword.length)) {
    if (viableFrom[start + keyword.length] === 1) {
      return line.slice(0, lastSemicolon) + line.slice(lastSemicolon + 1)
    }
  }
  return line
}

/** Rewrite each `#name;` / `#123;` code to upstream's opaque marker, the
 * form identity comparisons use. This module owns the marker alphabet: an
 * authored `ﬂ°`, which would open a marker, is held as the empty marker
 * `ﬂ°¶ß`, so authored text shaped like a marker (`ﬂ°°65¶ß`) is text and
 * never the code it would spell to upstream, which reads it as `#65;`
 * (docs/project/divergences.md). Apply it once: projectEntityMarkers
 * shows what it marks. */
export function toEntityMarkers(text: string): string {
  return (text.includes('ﬂ°') ? text.replaceAll('ﬂ°', 'ﬂ°¶ß') : text).replace(ENTITY_CODE_RE, token => {
    const inner = token.slice(1, -1)
    return /^\+?\d+$/.test(inner) ? `ﬂ°°${inner}¶ß` : `ﬂ°${inner}¶ß`
  })
}

const NAMED_ENTITY: Readonly<Record<string, string>> = { '"': 'quot', '&': 'amp', '<': 'lt', '>': 'gt' }

function entityFor(character: string): string {
  const named = NAMED_ENTITY[character]
  return named ? `#${named};` : `#${character.codePointAt(0)!};`
}

const WORD_RE = /\w/

/**
 * Write `text` so that `decodeMermaidEntities` reads it back exactly, and so
 * that upstream's own prepass and display do too. The encoding is canonical:
 * one spelling per text, and `text` itself when nothing needs escaping.
 *
 * Always escaped, because the entity layer would otherwise misread them:
 *   - a `#` that would start an entity code (`#\w+;`) → `#35;`;
 *   - `ﬂ` before `°` → `#64258;`, and `¶` before `ß` → `#182;`, so no marker
 *     is spelled literally (upstream replaces even lone `ﬂ°` and `¶ß` pieces).
 *   - the `%` between `%` and `{` → `#37;`, so the text never spells a
 *     directive opener: upstream strips `%%{…}%%` anywhere in the source,
 *     quoted text included. (Whether a plain `%%` is text or a comment is the
 *     grammar context's to decide.)
 * `reserved` lists characters the grammar context cannot hold literally
 * (`"` in a quoted flowchart label, `;` or `#` in a sequence message). They
 * are written as entities: `#quot;`, `#amp;`, `#lt;`, `#gt;`, else `#<code>;`.
 * Upstream's prepass turns every entity into a marker before any grammar
 * runs, so an entity spelling never reintroduces a reserved character.
 * Terminal controls cannot be reserved: projection refuses their entities.
 *
 * With `references`, for a reader that reads a character reference as
 * content and shows it once (owner decision 110), an `&` that would start
 * one (`&amp;`, `&#38;`, `&#x26;`) is written `#amp;` too. With `'held'`,
 * for a value that holds each reference as written and that reader, each
 * reference is written as one: as it stands, or, where `;` is reserved, as
 * the numeric references of what it spells, whose `;` ends a `#N;` code
 * the prepass reads before any grammar. `'held-xml'` is `'held'` for a
 * reader that reads only XML's references (numeric ones and XML's five
 * names), and entity codes before them: any other name (`&eacute;`) is text
 * to it, written as text, and where `;` is reserved a reference is written
 * as the entity codes of what it spells (`&amp;` as `#amp;`). Either
 * way a plain `&` that the characters written after it would turn into a
 * reference (`&` before a `\` written `#92;`) is written `#amp;`.
 */
export function encodeMermaidEntities(text: string, reserved = '', references: boolean | 'held' | 'held-xml' = false): string {
  const reservedSet = new Set(reserved)
  for (const character of reservedSet) {
    const code = character.codePointAt(0)!
    if (TERMINAL_CONTROL_RE.test(character) || (code >= 0xd800 && code <= 0xdfff)) {
      throw new RangeError(`encodeMermaidEntities cannot reserve U+${code.toString(16).toUpperCase().padStart(4, '0')}: no entity displays it`)
    }
  }
  const characters = [...text]
  // A plain `&`: one that starts no reference in the text, as its reader reads.
  const plainAmpersand = new Set<number>()
  for (let index = 0; index < characters.length; index++) {
    if (characters[index] !== '&') continue
    const reference = characterReferenceAt(characters.slice(index, index + 40).join(''), 0)
    if (reference === undefined || references === 'held-xml' && characters[index + 1] !== '#' && !XML_NAMED_ENTITIES.has(characters.slice(index + 1, index + reference.end - 1).join(''))) plainAmpersand.add(index)
  }
  const literal = (index: number): string | undefined => {
    const character = characters[index]
    return character !== undefined && !reservedSet.has(character) ? character : undefined
  }
  // Does the unreserved run after `#` at `index` read as `\w+;`?
  const startsEntityCode = (index: number): boolean => {
    let next = index + 1
    while (literal(next) !== undefined && WORD_RE.test(literal(next)!)) next++
    return next > index + 1 && literal(next) === ';'
  }
  // Does the unreserved run after `&` at `index` read as a reference, as
  // the one reader (characterReferenceAt) reads it?
  const startsCharacterReference = (index: number): boolean => {
    let run = '&'
    for (let next = index + 1; literal(next) !== undefined && run.length < 40; next++) {
      run += literal(next)
      if (literal(next) === ';') break
    }
    return characterReferenceAt(run, 0) !== undefined
  }
  const pieces: string[] = []
  // Indexes of pieces that are a plain `&` written raw.
  const ampersands: number[] = []
  for (let index = 0; index < characters.length; index++) {
    const character = characters[index]!
    const held = (references === 'held' || references === 'held-xml') && character === '&' && !reservedSet.has('&') && !plainAmpersand.has(index)
      ? characterReferenceAt(characters.slice(index, index + 40).join(''), 0)
      : undefined
    if (held) {
      const spelling = characters.slice(index, index + held.end).join('')
      pieces.push(!reservedSet.has(';') ? spelling
        : references === 'held-xml' ? [...held.value].map(entityFor).join('')
          : /^&#(?:\d+|[xX][0-9a-fA-F]+);$/.test(spelling) ? spelling : [...held.value].map(point => `&#${point.codePointAt(0)!};`).join(''))
      index += held.end - 1
    } else if (reservedSet.has(character)) pieces.push(entityFor(character))
    else if (character === '#' && startsEntityCode(index)) pieces.push(entityFor('#'))
    else if (references === true && character === '&' && startsCharacterReference(index)) pieces.push(entityFor('&'))
    else if ((character === 'ﬂ' && literal(index + 1) === '°') || (character === '¶' && literal(index + 1) === 'ß')) pieces.push(entityFor(character))
    else if (character === '%' && characters[index - 1] === '%' && literal(index + 1) === '{') pieces.push(entityFor(character))
    else {
      if (plainAmpersand.has(index)) ampersands.push(pieces.length)
      pieces.push(character)
    }
  }
  // A plain `&` before a character written as an entity code (`&` then `\`
  // as `#92;`) would read with it as a reference: it is escaped too, judged on
  // what is written after it.
  for (let at = ampersands.length - 1; at >= 0; at--) {
    const piece = ampersands[at]!
    let after = ''
    for (let next = piece + 1; next < pieces.length && after.length < 40; next++) after += pieces[next]
    if (characterReferenceAt(`&${after.slice(0, 40)}`, 0) !== undefined) pieces[piece] = entityFor('&')
  }
  return pieces.join('')
}

/** Re-emit a parsed text payload without turning its entity tokens into
 * literal codes. Grammar-reserved characters between tokens still need the
 * strict writer. Callers must validate the authored-value snapshot first. */
export function encodeMermaidAuthoredEntities(text: string, reserved = '', references: false | 'held' | 'held-xml' = false): string {
  return text.split(/(#\w+;)/g).map((part, index) => index % 2 ? part : encodeMermaidEntities(part, reserved, references)).join('')
}
