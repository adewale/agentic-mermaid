// ============================================================================
// One output-security policy for every SVG-producing path.
//
// Active content is rejected in every mode. Strict mode additionally rejects
// every external/fetching reference. The gate never rewrites XML: mutation can
// make malformed markup look safe or change authored text, so unsafe artifacts
// fail closed. DOM hosts must insert accepted SVG as parsed XML nodes, never via
// innerHTML.
// ============================================================================

import { asciiXmlNameEnd, asciiXmlNamePartEnd } from './shared/xml-name.ts'

export const OUTPUT_SECURITY_POLICY_VERSION = 2 as const
export type OutputSecurityMode = 'default' | 'strict'

export interface OutputSecurityDiagnostic {
  code: 'EXTERNAL_REFERENCE' | 'ACTIVE_CONTENT'
  reference: string
}

export interface OutputSecurityResult {
  svg: string
  diagnostics: readonly OutputSecurityDiagnostic[]
}

function normalizeCssObfuscation(svg: string): string {
  if (!svg.includes('\\') && !svg.includes('/*')) return svg
  return svg
    .replace(/\/\*[\s\S]*?\*\//g, '')
    // CSS removes a backslash followed by a physical line break before it
    // tokenizes identifiers. Decode that continuation first so active schemes
    // cannot be split into apparently unrelated words such as `jav\\\nascript`.
    .replace(/\\(?:\r\n|[\n\r\f])/g, '')
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
    .replace(/\\([^\n\r\f])/g, '$1')
}

/** Marker CSS would create a second authority beside typed connector markers. */
export function hasMarkerCss(value: string): boolean {
  return /(?:^|;)\s*marker(?:-(?:start|mid|end))?\s*:/i.test(normalizeCssObfuscation(value))
}

const ATTRIBUTE = /\s([^\s=<>]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g
const SECURITY_ELEMENT_TAG = /<(?:([^\s<>/:]+):)?(script|foreignObject|image|object|embed|iframe|animate(?:Motion|Transform)?|set)\b/gi
const SECURITY_ELEMENT_NAME = /^(script|foreignObject|image|object|embed|iframe|animate(?:Motion|Transform)?|set)\b/i
const SECURITY_ELEMENT_NAMES = ['script', 'foreignObject', 'image', 'object', 'embed', 'iframe'] as const
/** The attributes whose value is a reference, and those whose value is CSS,
 * each by its local name. */
const REFERENCE_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'src', 'data'])
const CSS_ATTRIBUTES: ReadonlySet<string> = new Set(['clip-path', 'cursor', 'fill', 'filter', 'marker-end', 'marker-mid', 'marker-start', 'mask',
  'stroke', 'style', 'values', 'from', 'to'])
const ACTIVE_REFERENCE_SCHEME = /^(?:javascript|vbscript|data|file):/
const ACTIVE_CSS_SCHEME = /(?:javascript|vbscript|data|file)\s*:/i
const ACTIVE_CSS_FUNCTION = /(?:expression|behavior)\s*\(/i
const ACTIVE_CSS_SCAN = /(?:expression|behavior)\s*\(|-moz-binding\s*:/i

/** Return actual opening tags without treating escaped/textual `href=…` as
 * attributes. The output gate already rejects unbalanced markup; this scanner
 * only needs to respect quotes while finding each tag boundary. */
function startTags(markup: string): string[] {
  const tags: string[] = []
  for (let start = markup.indexOf('<'); start >= 0; start = markup.indexOf('<', start + 1)) {
    const first = markup[start + 1]
    if (!first || first === '/' || first === '!' || first === '?') continue
    if (!/[^\s<>]/.test(first)) continue
    let quote: '"' | "'" | undefined
    for (let cursor = start + 1; cursor < markup.length; cursor++) {
      const char = markup[cursor]!
      if (quote) {
        if (char === quote) quote = undefined
      } else if (char === '"' || char === "'") {
        quote = char
      } else if (char === '>') {
        tags.push(markup.slice(start, cursor + 1))
        start = cursor
        break
      }
    }
  }
  return tags
}

const XML_NAMED_REFERENCES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])

/** The end of the unprefixed name, or the prefix, starting here; -1 if none does. */
function readXmlNamePartEnd(source: string, start: number): number {
  const code = source.charCodeAt(start), lower = code | 32
  if (!((lower >= 97 && lower <= 122) || code === 95)) return -1
  return asciiXmlNamePartEnd(source, start + 1)
}

interface XmlQualifiedName {
  readonly prefix: string
  readonly local: string
}

/** The admitted serializer subset uses ASCII XML names. Enforce QName shape
 * separately from the lexical name scanner so a colon cannot appear more than
 * once or at either edge. */
function parsePrefixedXmlName(name: string): XmlQualifiedName | undefined {
  const colon = name.indexOf(':')
  if (colon <= 0 || colon === name.length - 1 || name.indexOf(':', colon + 1) >= 0) return undefined
  // The prefix inherits the whole name's start rule; the local part needs its own.
  const code = name.charCodeAt(colon + 1), lower = code | 32
  if (!((lower >= 97 && lower <= 122) || code === 95)) return undefined
  return { prefix: name.slice(0, colon), local: name.slice(colon + 1) }
}

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace'
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/'
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

function isAllowedXmlCodePoint(codePoint: number): boolean {
  return codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
    || (codePoint >= 0x20 && codePoint <= 0xd7ff)
    || (codePoint >= 0xe000 && codePoint <= 0xfffd)
    || (codePoint >= 0x10000 && codePoint <= 0x10ffff)
}

function hasOnlyXmlCharacters(source: string): boolean {
  // Unicode matching consumes valid astral pairs and rejects lone surrogates.
  return !/[\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(source)
}

/** DTDs are prohibited, so only XML's five predefined names and numeric
 * references are legal. This rejects a bare `&` before any DOM can repair it. */
function hasWellFormedXmlReferences(source: string): boolean {
  for (let index = source.indexOf('&'); index >= 0; index = source.indexOf('&', index + 1)) {
    const semicolon = source.indexOf(';', index + 1)
    if (semicolon < 0) return false
    const reference = source.slice(index + 1, semicolon)
    // XML spells hexadecimal references with a lowercase `x` only.
    if (reference.startsWith('#x')) {
      if (!/^[0-9a-f]+$/i.test(reference.slice(2))) return false
      if (!isAllowedXmlCodePoint(Number.parseInt(reference.slice(2), 16))) return false
    } else if (reference.startsWith('#')) {
      if (!/^[0-9]+$/.test(reference.slice(1))) return false
      if (!isAllowedXmlCodePoint(Number.parseInt(reference.slice(1), 10))) return false
    } else if (!XML_NAMED_REFERENCES.has(reference)) {
      return false
    }
    index = semicolon
  }
  return true
}

/** Linear, dependency-free XML well-formedness gate shared by backend
 * admission and every final SVG result. It deliberately accepts only the
 * bounded XML subset an SVG serializer needs: one paired `<svg>` root,
 * quoted attributes, no DTD/processing instructions, balanced tags, valid
 * characters/references, and no duplicate attributes. */
export function verifySvgDocumentEnvelope(svg: string): boolean {
  return verifyDocumentEnvelope(svg)
}

/** What one envelope walk records for the final inspection: attribute
 * findings, element kinds, and where style elements open and close. */
interface DocumentInspection {
  readonly refs: string[]
  readonly active: string[]
  failed: boolean
  failure: unknown
  elements: number
  readonly styleStarts: number[]
  readonly styleEnds: Array<{ start: number; end: number }>
}

/** Whether two spans of the source hold the same characters. */
function sameSpan(source: string, left: number, leftEnd: number, right: number, rightEnd: number): boolean {
  if (leftEnd - left !== rightEnd - right) return false
  while (left < leftEnd) if (source.charCodeAt(left++) !== source.charCodeAt(right++)) return false
  return true
}

function xmlWhitespaceEnd(source: string, start: number): number {
  let end = start
  for (;; end++) {
    const code = source.charCodeAt(end)
    if (code !== 32 && code !== 9 && code !== 10 && code !== 13) return end
  }
}

/** For each name length, the first letters of the names that long, as bits. */
function firstLetters(names: ReadonlySet<string>): Uint32Array {
  const letters = new Uint32Array(Math.max(...Array.from(names, name => name.length)) + 1)
  for (const name of names) letters[name.length]! |= 1 << name.charCodeAt(0)
  return letters
}
const REFERENCE_LETTERS = firstLetters(REFERENCE_ATTRIBUTES), CSS_LETTERS = firstLetters(CSS_ATTRIBUTES)

/** Whether a CSS value holds a character without which it can hold no finding. */
function hasCssSecurityDelimiter(source: string, start: number, end: number): boolean {
  for (let at = start; at < end; at++) {
    const code = source.charCodeAt(at)
    if (code === 40 || code === 58 || code === 64 || code === 92 || code === 38) return true // ( : @ \ &
  }
  return false
}

/** Whether an attribute could need inspectAttributeSecurity, from its length
 * and first letters. It may say yes to a name that function ignores, never no
 * to one it reads. A prefixed name always goes there. */
function mayNeedInspection(source: string, name: number, nameEnd: number, value: number, valueEnd: number): boolean {
  // A shift counts modulo 32, so a letter has one bit in either case.
  const first = source.charCodeAt(name), length = nameEnd - name, letter = 1 << first
  if ((first | 32) === 111 && (source.charCodeAt(name + 1) | 32) === 110) return true // on…
  if (length < REFERENCE_LETTERS.length && REFERENCE_LETTERS[length]! & letter) return true
  return length < CSS_LETTERS.length && (CSS_LETTERS[length]! & letter) !== 0 && hasCssSecurityDelimiter(source, value, valueEnd)
}

/** An unsafe element's bit: its place in SECURITY_ELEMENT_NAMES, or the next one for any animation. */
function elementKind(name: string): number {
  const index = SECURITY_ELEMENT_NAMES.findIndex(tag => tag.toLowerCase() === name.toLowerCase())
  return 1 << (index < 0 ? SECURITY_ELEMENT_NAMES.length : index)
}

function recordElement(name: string, start: number, document: DocumentInspection): void {
  if (/^style\b/i.test(name)) document.styleStarts.push(start)
  const unsafe = SECURITY_ELEMENT_NAME.exec(name)?.[1]
  if (unsafe) document.elements |= elementKind(unsafe)
}

/** The walk reads character codes in place and makes a string only for what
 * needs one: a namespaced attribute, a value to inspect, a reference to check.
 * The next `<`, `&` and `]]>` are each found once and kept until passed. */
function verifyDocumentEnvelope(svg: string, document?: DocumentInspection): boolean {
  if (!hasOnlyXmlCharacters(svg)) return false
  const length = svg.length
  // Open elements: the span of each name, and the namespaces inside it.
  const openNames: number[] = [], openNameEnds: number[] = [], openNamespaces: Array<ReadonlyMap<string, string>> = []
  let depth = 0
  // Attribute name spans of the current tag.
  const names: number[] = [], nameEnds: number[] = []
  let longAttributeNames: Set<string> | undefined
  let rootSeen = false, rootClosed = false, inStyle = false
  let nextReference = svg.indexOf('&'), nextCdataEnd = svg.indexOf(']]>')
  // A leading byte-order mark is legal XML; elsewhere it is text.
  let cursor = svg.charCodeAt(0) === 0xfeff ? 1 : 0

  while (cursor < length) {
    if (svg.charCodeAt(cursor) !== 60) {
      const boundary = svg.indexOf('<', cursor)
      const end = boundary < 0 ? length : boundary
      // Outside the root only XML whitespace is allowed; JavaScript's trim()
      // would also discard NBSP, BOM and other Unicode spaces.
      if (depth === 0 && xmlWhitespaceEnd(svg, cursor) < end) return false
      if (nextCdataEnd >= 0 && nextCdataEnd < cursor) nextCdataEnd = svg.indexOf(']]>', cursor)
      if (nextCdataEnd >= 0 && nextCdataEnd < end) return false
      if (nextReference >= 0 && nextReference < cursor) nextReference = svg.indexOf('&', cursor)
      if (nextReference >= 0 && nextReference < end && !hasWellFormedXmlReferences(svg.slice(cursor, end))) return false
      cursor = end
      continue
    }

    const next = svg.charCodeAt(cursor + 1)
    // Only a comment is allowed here. First-party serializers need no CDATA,
    // DTD or processing instruction. Excluding CDATA keeps the security
    // scanner and XML parser on one text model: a fake `</style>` inside it
    // cannot truncate the later CSS-reference scan.
    if (next === 33 || next === 63) {
      if (depth === 0 || !svg.startsWith('<!--', cursor)) return false
      const end = svg.indexOf('-->', cursor + 4)
      const content = end < 0 ? '' : svg.slice(cursor + 4, end)
      if (end < 0 || content.includes('--') || content.endsWith('-')) return false
      cursor = end + 3
      continue
    }

    if (next === 47) {
      const nameEnd = readXmlNamePartEnd(svg, cursor + 2)
      if (nameEnd < 0 || depth === 0) return false
      depth--
      const end = xmlWhitespaceEnd(svg, nameEnd)
      if (svg.charCodeAt(end) !== 62 || !sameSpan(svg, cursor + 2, nameEnd, openNames[depth]!, openNameEnds[depth]!)) return false
      if (inStyle) {
        inStyle = false
        document?.styleEnds.push({ start: cursor, end: end + 1 })
      }
      cursor = end + 1
      if (depth === 0) rootClosed = true
      continue
    }

    // SVG styles have text content. Element children can truncate a lexical
    // CSS scan or join CSS tokens differently from their serialized markup.
    if (inStyle) return false
    const nameStart = cursor + 1, nameEnd = readXmlNamePartEnd(svg, nameStart)
    // The admitted serializer subset has only unprefixed SVG elements and one
    // `svg`, the root. Qualified names are read for attributes only.
    if (nameEnd < 0 || svg.charCodeAt(nameEnd) === 58 || rootClosed) return false
    const isSvg = nameEnd - nameStart === 3 && svg.startsWith('svg', nameStart)
    if (isSvg === rootSeen) return false
    rootSeen = true
    let isStyle = false
    switch (svg.charCodeAt(nameStart) | 32) {
      // The first letters of style and SECURITY_ELEMENT_NAMES' elements.
      case 97: case 101: case 102: case 105: case 111: case 115: {
        const name = svg.slice(nameStart, nameEnd)
        isStyle = name.toLowerCase() === 'style'
        if (document) recordElement(name, cursor, document)
      }
    }

    // A value may not hold `<`, so every value of this tag ends before the next one.
    const following = svg.indexOf('<', nameEnd), limit = following < 0 ? length : following
    let end = nameEnd, attributeCount = 0, selfClosing = false
    let namespaceAttributes: Array<{ readonly name: string; readonly prefix?: string; readonly local?: string; readonly value: string }> | undefined
    for (;;) {
      const attributeStart = xmlWhitespaceEnd(svg, end), code = svg.charCodeAt(attributeStart)
      if (code === 62) { end = attributeStart + 1; break }
      if (code === 47 && svg.charCodeAt(attributeStart + 1) === 62) {
        selfClosing = true
        end = attributeStart + 2
        break
      }
      if (attributeStart === end) return false
      let attributeEnd = readXmlNamePartEnd(svg, attributeStart)
      if (attributeEnd < 0) return false
      const prefixed = svg.charCodeAt(attributeEnd) === 58
      if (prefixed) attributeEnd = asciiXmlNameEnd(svg, attributeEnd)
      // Most SVG tags have few attributes. A bounded small-list scan avoids
      // a hash table per tag; large/untrusted tags retain linear lookup
      // through one document-local scratch set. Neither survives a call.
      if (attributeCount < 16) {
        for (let index = 0; index < attributeCount; index++) if (sameSpan(svg, attributeStart, attributeEnd, names[index]!, nameEnds[index]!)) return false
        names[attributeCount] = attributeStart
        nameEnds[attributeCount] = attributeEnd
      } else {
        if (attributeCount === 16) {
          longAttributeNames ??= new Set()
          longAttributeNames.clear()
          for (let index = 0; index < 16; index++) longAttributeNames.add(svg.slice(names[index]!, nameEnds[index]!))
        }
        const attribute = svg.slice(attributeStart, attributeEnd)
        if (longAttributeNames!.has(attribute)) return false
        longAttributeNames!.add(attribute)
      }
      attributeCount++
      end = xmlWhitespaceEnd(svg, attributeEnd)
      if (svg.charCodeAt(end) !== 61) return false
      end = xmlWhitespaceEnd(svg, end + 1)
      const quote = svg.charCodeAt(end)
      if (quote !== 34 && quote !== 39) return false
      const valueStart = end + 1
      end = svg.indexOf(quote === 34 ? '"' : "'", valueStart)
      if (end < 0 || end > limit) return false
      if (nextReference >= 0 && nextReference < valueStart) nextReference = svg.indexOf('&', valueStart)
      if (nextReference >= 0 && nextReference < end && !hasWellFormedXmlReferences(svg.slice(valueStart, end))) return false
      // Namespace expansion never consumes ordinary unprefixed attributes:
      // their raw names already prove uniqueness.
      if (prefixed || attributeEnd - attributeStart === 5 && svg.startsWith('xmlns', attributeStart)) {
        const attribute = svg.slice(attributeStart, attributeEnd)
        const attributeName = prefixed ? parsePrefixedXmlName(attribute) : undefined
        if (prefixed && !attributeName) return false
        namespaceAttributes ??= []
        namespaceAttributes.push({ name: attribute, prefix: attributeName?.prefix, local: attributeName?.local, value: decodeXmlNamespaceValue(svg.slice(valueStart, end)) })
      }
      if (document && !document.failed && (prefixed || mayNeedInspection(svg, attributeStart, attributeEnd, valueStart, end))) {
        try {
          inspectAttributeSecurity(svg.slice(attributeStart, attributeEnd), svg.slice(valueStart, end), document.refs, document.active)
        } catch (error) {
          // Finish XML validation before surfacing security errors: malformed
          // envelopes have always taken precedence, including invalid CSS escapes.
          document.failed = true
          document.failure = error
        }
      }
      end++
    }

    // Elements share inherited bindings until a declaration changes them.
    // Never mutate a parent's map: a child's declarations cannot leak to siblings.
    let namespaces: ReadonlyMap<string, string> = depth > 0 ? openNamespaces[depth - 1]! : new Map([['xml', XML_NAMESPACE]])
    if (namespaceAttributes) {
      let declaredNamespaces: Map<string, string> | undefined
      for (const attribute of namespaceAttributes) {
        const isDefaultDeclaration = attribute.name === 'xmlns'
        const isPrefixedDeclaration = attribute.prefix === 'xmlns'
        if (!isDefaultDeclaration && !isPrefixedDeclaration) continue
        const prefix = isDefaultDeclaration ? '' : attribute.local!
        const uri = attribute.value
        if (prefix === 'xmlns'
          || uri === XMLNS_NAMESPACE
          || (prefix === 'xml' && uri !== XML_NAMESPACE)
          || (prefix !== 'xml' && uri === XML_NAMESPACE)
          || (prefix !== '' && uri === '')) return false
        if (!declaredNamespaces) {
          declaredNamespaces = new Map(namespaces)
          namespaces = declaredNamespaces
        }
        declaredNamespaces.set(prefix, uri)
      }

      let expandedAttributes: Set<string> | undefined
      for (const attribute of namespaceAttributes) {
        if (attribute.name === 'xmlns' || attribute.prefix === 'xmlns') continue
        // Raw-name uniqueness already proves unprefixed attributes unique.
        // A declared prefix always has a nonempty URI, so only prefixed names
        // can alias one another after namespace expansion.
        const namespace = namespaces.get(attribute.prefix!)
        if (namespace === undefined) return false
        const expanded = `${namespace}\u0000${attribute.local}`
        if (!expandedAttributes) expandedAttributes = new Set()
        if (expandedAttributes.has(expanded)) return false
        expandedAttributes.add(expanded)
      }
    }
    // One deliberately small serializer subset: every element is an
    // unprefixed SVG element. Namespaced attributes (xml/xlink/extension
    // metadata) remain available, but prefixed or namespace-reset elements
    // cannot bypass local-name security checks or render differently by host.
    // Only the root and an element with declarations can change the default.
    if ((depth === 0 || namespaceAttributes) && namespaces.get('') !== SVG_NAMESPACE) return false

    cursor = end
    if (selfClosing) {
      if (depth === 0) return false
    } else {
      inStyle = isStyle
      openNames[depth] = nameStart
      openNameEnds[depth] = nameEnd
      openNamespaces[depth] = namespaces
      depth++
    }
  }

  return rootClosed && depth === 0
}

/** Namespace identity uses XML's literal-whitespace normalization followed by
 * exactly one reference expansion. Security's recursive decoding below cannot
 * supply that identity: it can merge distinct names or split aliases. */
function decodeXmlNamespaceValue(input: string): string {
  const value = input.replace(/\r\n|[\t\r\n]/g, ' ')
  if (!value.includes('&')) return value
  return value.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g, (match, hex: string | undefined, decimal: string | undefined, named: string | undefined) => {
    if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, 16))
    if (decimal !== undefined) return String.fromCodePoint(Number.parseInt(decimal, 10))
    switch (named) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return "'"
      default: return match
    }
  })
}

/** XML parsers resolve character references before interpreting attributes.
 * Inspect that same value, including one layer of HTML double-encoding. */
function decodeXmlReferences(input: string): string {
  if (!input.includes('&')) return input
  let value = input
  for (let pass = 0; pass < 3; pass++) {
    const decoded = value
      .replace(/&#x([0-9a-f]+);?/gi, (_match, hex: string) => {
        const cp = Number.parseInt(hex, 16)
        return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
      })
      .replace(/&#([0-9]+);?/g, (_match, digits: string) => {
        const cp = Number.parseInt(digits, 10)
        return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
      })
      .replace(/&colon;?/gi, ':')
      .replace(/&sol;?/gi, '/')
      .replace(/&tab;?/gi, '\t')
      .replace(/&newline;?/gi, '\n')
      .replace(/&quot;?/gi, '"')
      .replace(/&apos;?/gi, "'")
      .replace(/&lt;?/gi, '<')
      .replace(/&gt;?/gi, '>')
      .replace(/&amp;?/gi, '&')
    if (decoded === value) break
    value = decoded
  }
  return value
}

function unquoteAttribute(value: string): string {
  const quote = value[0]
  return (quote === '"' || quote === "'") && value[value.length - 1] === quote
    ? value.slice(1, -1)
    : value
}

function normalizedReference(value: string): string {
  return decodeXmlReferences(value)
    .replace(/[\u0000-\u0020\u007f-\u009f]+/g, '')
    .toLowerCase()
}

/** Classify inert action hrefs using the same iterative XML-reference and
 * control-whitespace normalization as the SVG output-security gate. */
export function isSafeActionHref(value: string): boolean {
  const decoded = decodeXmlReferences(value)
  // Action records retain the authored href for non-SVG hosts. Removing a
  // control solely for scheme classification would label an OSC/DCS-bearing
  // payload safe while still handing the original bytes to a TUI consumer.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(decoded)) return false
  const normalized = decoded.replace(/ +/g, '').toLowerCase().trim()
  if (/^(?:https?:|mailto:)/.test(normalized)) return true
  if (/^[a-z][a-z0-9+.-]*:/.test(normalized)) return false
  return normalized.length > 0
}

/** The one link-target check. Parsers keep every link target as they
 * read it; where each family's drawing reads its model (its positioned view
 * or layout), this decides once whether a link is drawn, and the actions
 * sidecar and verify ask it of the same reading. Its target must pass
 * isSafeActionHref both as written (XML references decoded) and with
 * Mermaid's entity codes read as the references Mermaid's prepass turns them
 * into (`java#115;cript:` is `javascript:`). Verify reports a refused target
 * (LINK_NOT_DRAWN). Paint applies only the security mode (linkInMode). */
export function drawableLinkTarget(href: string | undefined): string | undefined {
  return href !== undefined && isSafeActionHref(href) && isSafeActionHref(mermaidCodesAsReferences(href)) ? href : undefined
}

/** A drawable link as the security mode paints it: strict draws no link,
 * which is the mode, not a refusal. */
export function linkInMode(drawable: string | undefined, security: OutputSecurityMode | undefined): string | undefined {
  return security === 'strict' ? undefined : drawable
}

/** Mermaid's prepass reads `#123;` as `&#123;` and `#name;` as `&name;`. */
function mermaidCodesAsReferences(href: string): string {
  return href.includes('#') ? href.replace(/#(\w+);/g, (_code, body: string) => /^\d+$/.test(body) ? `&#${body};` : `&${body};`) : href
}

function unsafeCssReferences(value: string): string[] {
  const scan = normalizeCssObfuscation(decodeXmlReferences(value))
  const refs: string[] = []
  if (/@import\b/i.test(scan)) refs.push('@import')
  for (const match of scan.matchAll(/url\s*\(\s*(["']?)([\s\S]*?)\1\s*\)/gi)) {
    const reference = normalizedReference(match[2]!)
    if (reference !== '' && !reference.startsWith('#')) refs.push(`url(${match[2]!.trim()})`)
  }
  for (const match of scan.matchAll(/(?:-webkit-)?(?:image-set|cross-fade)\s*\(/gi)) {
    refs.push(`${match[0].slice(0, -1).trim()}()`)
  }
  return refs
}

function unsafeActiveCss(value: string): boolean {
  const scan = normalizeCssObfuscation(decodeXmlReferences(value))
  return unsafeActiveCssScan(scan)
}

function unsafeActiveCssScan(scan: string): boolean {
  if (ACTIVE_CSS_SCAN.test(scan)) return true
  if (ACTIVE_CSS_SCHEME.test(scan)) return true
  return false
}

function inspectAttributeSecurity(qualified: string, value: string, refs: string[], active: string[]): void {
  const lower = qualified.toLowerCase()
  const colon = lower.lastIndexOf(':')
  const name = colon < 0 ? lower : lower.slice(colon + 1)
  if (name.startsWith('on') && name.length > 2 && name.charCodeAt(2) >= 97 && name.charCodeAt(2) <= 122) {
    refs.push('inline-event-handler'); active.push('inline-event-handler')
  }
  // XML Base changes even fragment references into external fetches.
  if (lower === 'xml:base') refs.push(`xml:base=${value}`)
  if (REFERENCE_ATTRIBUTES.has(name)) {
    const normalized = normalizedReference(value)
    if (normalized !== '' && !normalized.startsWith('#')) refs.push(normalized.startsWith('javascript:') ? 'javascript-url' : value)
    if (ACTIVE_REFERENCE_SCHEME.test(normalized)) active.push(`${qualified}=${value}`)
    return
  }
  // Ordinary scalar paint needs no CSS normalization. Encoded/escaped values
  // retain the same complete reference and active-content inspection.
  if (!CSS_ATTRIBUTES.has(name) || !hasCssSecurityDelimiter(value, 0, value.length)) return
  const scan = normalizeCssObfuscation(decodeXmlReferences(value))
  if (unsafeCssReferences(scan).length > 0
    || ACTIVE_CSS_SCHEME.test(scan)
    || ACTIVE_CSS_FUNCTION.test(scan)) refs.push(`${qualified}=${value}`)
  if (unsafeActiveCssScan(scan)) active.push(`${qualified}=${value}`)
}

/** The references and active content of every style element in the markup. */
function inspectStyles(markup: string, refs: string[], active: string[]): void {
  // Character references are decoded inside attribute values and CSS, where
  // the XML/CSS consumers interpret them. Do not decode the complete document:
  // escaped label text such as `&lt;script&gt;` remains text in XML and must not
  // be mistaken for a structural element.
  for (const style of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style[\t\n\r ]*>/gi)) {
    if (unsafeActiveCss(style[1]!)) active.push('active-css')
    refs.push(...unsafeCssReferences(style[1]!))
  }
}

/** One finding per kind of unsafe element, in a fixed order, however often
 * hostile markup repeats it. */
function reportElements(kinds: number, refs: string[], active: string[]): void {
  for (const [index, tag] of SECURITY_ELEMENT_NAMES.entries()) if (kinds & (1 << index)) {
    refs.push(`<${tag}>`)
    if (tag !== 'image') active.push(`<${tag}>`)
  }
  if (kinds & (1 << SECURITY_ELEMENT_NAMES.length)) { refs.push('<animation>'); active.push('<animation>') }
}

/** The references in markup that need not be a valid document. */
export function verifyNoExternalRefs(svg: string): { ok: boolean; refs: string[] } {
  const markup = svg.replace(/<!--[\s\S]*?-->/g, '')
  const refs: string[] = [], active: string[] = []
  for (const tag of startTags(markup)) {
    for (const match of tag.matchAll(new RegExp(ATTRIBUTE.source, 'g'))) {
      inspectAttributeSecurity(match[1]!, unquoteAttribute(match[2]!), refs, active)
    }
  }
  // Element-bearing CSS cannot prove safe references; final admission rejects
  // it at the XML gate.
  for (const style of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style[\t\n\r ]*>/gi)) {
    if (/<[^\s!?/<>]/.test(style[1]!)) refs.push('style-element-content')
  }
  inspectStyles(markup, refs, active)
  let kinds = 0
  for (const match of markup.matchAll(SECURITY_ELEMENT_TAG)) {
    // An unsafe namespace prefix is a finding as well as the tag.
    const prefix = match[1] && SECURITY_ELEMENT_NAME.exec(match[1])?.[1]
    for (const value of [prefix, match[2]]) if (value) kinds |= elementKind(value)
  }
  reportElements(kinds, refs, active)
  return { ok: refs.length === 0, refs }
}

/** Public boundary always examines arbitrary supplied SVG bytes. */
export function applyOutputSecurityPolicy(svg: string, mode: OutputSecurityMode = 'default'): OutputSecurityResult {
  const refs: string[] = [], active: string[] = []
  const document: DocumentInspection = { refs, active, failed: false, failure: undefined, elements: 0, styleStarts: [], styleEnds: [] }
  if (!verifyDocumentEnvelope(svg, document)) throw new Error('OutputSecurityPolicy rejected an invalid SVG document envelope')
  if (document.failed) throw document.failure
  let end = -1, closing = 0, styles = ''
  for (const start of document.styleStarts) {
    if (start < end) continue
    const open = svg.indexOf('>', start)
    while (closing < document.styleEnds.length && document.styleEnds[closing]!.start <= open) closing++
    const close = document.styleEnds[closing]
    if (!close) break
    end = close.end
    styles += svg.slice(start, end)
  }
  inspectStyles(styles.replace(/<!--[\s\S]*?-->/g, ''), refs, active)
  reportElements(document.elements, refs, active)
  if (active.length > 0) throw new Error(`OutputSecurityPolicy rejected active content: ${active.join(', ')}`)
  if (mode === 'strict' && refs.length) throw new Error(`OutputSecurityPolicy strict verification failed: ${refs.join(', ')}`)
  return { svg, diagnostics: mode === 'strict' ? [] : refs.map(reference => ({ code: 'EXTERNAL_REFERENCE' as const, reference })) }
}
