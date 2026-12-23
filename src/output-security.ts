// ============================================================================
// One output-security policy for every SVG-producing path.
//
// Active content is rejected in every mode. Strict mode additionally rejects
// every external/fetching reference. The gate never rewrites XML: mutation can
// make malformed markup look safe or change authored text, so unsafe artifacts
// fail closed. DOM hosts must insert accepted SVG as parsed XML nodes, never via
// innerHTML.
// ============================================================================

import { createSvgInspector } from './svg-inspection-cache.ts'
import { asciiXmlNameEnd } from './shared/xml-name.ts'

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

export function normalizeCssObfuscation(svg: string): string {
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
const CSS_SECURITY_DELIMITERS = /[(:@\\&]/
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

function isXmlWhitespace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r'
}

function readXmlNameEnd(source: string, start: number): number {
  const code = source.charCodeAt(start), lower = code | 32
  if (!((lower >= 97 && lower <= 122) || code === 95)) return -1
  return asciiXmlNameEnd(source, start + 1)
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

interface XmlElementFrame {
  readonly name: string
  readonly namespaces: ReadonlyMap<string, string>
  // Always an own field: an inherited Object.prototype value must not turn an
  // ordinary element into a style frame.
  readonly styleStart: number | undefined
}

function isAllowedXmlCodePoint(codePoint: number): boolean {
  return codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
    || (codePoint >= 0x20 && codePoint <= 0xd7ff)
    || (codePoint >= 0xe000 && codePoint <= 0xfffd)
    || (codePoint >= 0x10000 && codePoint <= 0x10ffff)
}

export function hasOnlyXmlCharacters(source: string): boolean {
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

const inspectDocumentEnvelope = createSvgInspector('xml-envelope', (svg: string) => verifyDocumentEnvelope(svg))

/** Linear, dependency-free XML well-formedness gate shared by backend
 * admission and every final SVG result. It deliberately accepts only the
 * bounded XML subset an SVG serializer needs: one paired `<svg>` root,
 * quoted attributes, no DTD/processing instructions, balanced tags, valid
 * characters/references, and no duplicate attributes. */
export function verifySvgDocumentEnvelope(svg: string): boolean {
  return inspectDocumentEnvelope(svg)
}

/** Element kinds and style ranges recorded during one envelope walk, so the
 * final inspection scans only style bodies instead of the whole document. */
interface WrittenDocumentInspection { elements: number; styleStarts: number[]; styleEnds: Array<{ start: number; end: number }> }

function verifyDocumentEnvelope(svg: string, observeAttribute?: (name: string, rawValue: string) => void, document?: WrittenDocumentInspection): boolean {
  if (!hasOnlyXmlCharacters(svg)) return false
  const stack: XmlElementFrame[] = []
  const shortAttributeNames: string[] = []
  let longAttributeNames: Set<string> | undefined
  let rootSeen = false
  let rootClosed = false
  let styleDepth = 0
  // A leading byte-order mark is legal XML; elsewhere it is text.
  let cursor = svg[0] === '\ufeff' ? 1 : 0

  while (cursor < svg.length) {
    if (svg[cursor] !== '<') {
      const boundary = svg.indexOf('<', cursor)
      const end = boundary < 0 ? svg.length : boundary
      const text = svg.slice(cursor, end)
      // Outside the root only XML whitespace is allowed; JavaScript's trim()
      // would also discard NBSP, BOM and other Unicode spaces.
      if ((stack.length === 0 && !/^[ \t\n\r]*$/.test(text))
        || text.includes(']]>')
        || !hasWellFormedXmlReferences(text)) return false
      cursor = end
      continue
    }

    if (svg.startsWith('<!--', cursor)) {
      if (stack.length === 0) return false
      const end = svg.indexOf('-->', cursor + 4)
      const content = end < 0 ? '' : svg.slice(cursor + 4, end)
      if (end < 0 || content.includes('--') || content.endsWith('-')) return false
      cursor = end + 3
      continue
    }
    // First-party serializers do not need CDATA. Excluding it keeps the
    // security scanner and XML parser on one text model: a fake `</style>`
    // inside CDATA cannot truncate the later CSS-reference scan.
    if (svg.startsWith('<![CDATA[', cursor)) return false
    if (svg.startsWith('<!', cursor) || svg.startsWith('<?', cursor)) return false

    if (svg.startsWith('</', cursor)) {
      let end = readXmlNameEnd(svg, cursor + 2)
      if (end < 0) return false
      const name = svg.slice(cursor + 2, end)
      if (name.includes(':')) return false
      while (isXmlWhitespace(svg[end])) end++
      const frame = stack.pop()
      if (svg[end] !== '>' || frame?.name !== name) return false
      if (frame.styleStart !== undefined) {
        styleDepth--
        document?.styleEnds.push({ start: cursor, end: end + 1 })
      }
      cursor = end + 1
      if (stack.length === 0) {
        if (name !== 'svg' || rootClosed) return false
        rootClosed = true
      }
      continue
    }

    // SVG styles have text content. Element children can truncate a lexical
    // CSS scan or join CSS tokens differently from their serialized markup.
    if (styleDepth > 0) return false
    const nameEnd = readXmlNameEnd(svg, cursor + 1)
    // The admitted serializer subset has only unprefixed SVG elements.
    // Qualified-name objects are needed for attributes, never for elements.
    if (nameEnd < 0 || rootClosed) return false
    const name = svg.slice(cursor + 1, nameEnd)
    if (name.includes(':')) return false
    if (stack.length === 0) {
      if (rootSeen || name !== 'svg') return false
      rootSeen = true
    }

    const styleStart = cursor
    const isStyle = name.toLowerCase() === 'style'
    if (document) {
      if (/^style\b/i.test(name)) document.styleStarts.push(styleStart)
      const unsafe = SECURITY_ELEMENT_NAME.exec(name)?.[1]
      if (unsafe) {
        const index = SECURITY_ELEMENT_NAMES.findIndex(tag => tag.toLowerCase() === unsafe.toLowerCase())
        document.elements |= 1 << (index < 0 ? SECURITY_ELEMENT_NAMES.length : index)
      }
    }

    let end = nameEnd
    let attributeCount = 0
    let usingLongAttributes = false
    let namespaceAttributes: Array<{ readonly name: string; readonly prefix?: string; readonly local?: string; readonly value: string }> | undefined
    let selfClosing = false
    for (;;) {
      const hadWhitespace = isXmlWhitespace(svg[end])
      while (isXmlWhitespace(svg[end])) end++
      if (svg[end] === '>') { end++; break }
      if (svg[end] === '/' && svg[end + 1] === '>') {
        selfClosing = true
        end += 2
        break
      }
      if (!hadWhitespace) return false
      const attributeEnd = readXmlNameEnd(svg, end)
      if (attributeEnd < 0) return false
      const attribute = svg.slice(end, attributeEnd)
      // Most SVG tags have few attributes. A bounded small-list scan avoids
      // allocating a hash table per tag; large/untrusted tags retain linear
      // lookup through one document-local scratch set. Neither survives a call.
      if (attributeCount < 16) {
        for (let index = 0; index < attributeCount; index++) if (shortAttributeNames[index] === attribute) return false
        shortAttributeNames[attributeCount++] = attribute
      } else {
        if (!usingLongAttributes) {
          longAttributeNames ??= new Set()
          longAttributeNames.clear()
          for (let index = 0; index < attributeCount; index++) longAttributeNames.add(shortAttributeNames[index]!)
          usingLongAttributes = true
        }
        if (longAttributeNames!.has(attribute)) return false
        longAttributeNames!.add(attribute)
      }
      const prefixed = attribute.includes(':')
      const attributeName = prefixed ? parsePrefixedXmlName(attribute) : undefined
      if (prefixed && !attributeName) return false
      end = attributeEnd
      while (isXmlWhitespace(svg[end])) end++
      if (svg[end] !== '=') return false
      end++
      while (isXmlWhitespace(svg[end])) end++
      const quote = svg[end]
      if (quote !== '"' && quote !== "'") return false
      const valueStart = ++end
      end = svg.indexOf(quote, valueStart)
      if (end < 0) return false
      const value = svg.slice(valueStart, end)
      if (value.includes('<') || !hasWellFormedXmlReferences(value)) return false
      // Namespace expansion never consumes ordinary unprefixed attributes:
      // their raw names already prove uniqueness. Still validate every value
      // and report its raw bytes to security in the original lexical order.
      if (attributeName || attribute === 'xmlns') {
        namespaceAttributes ??= []
        namespaceAttributes.push({ name: attribute, prefix: attributeName?.prefix, local: attributeName?.local, value: decodeXmlNamespaceValue(value) })
      }
      observeAttribute?.(attribute, value)
      end++
    }

    // Frames share inherited bindings until a declaration changes them. Never
    // mutate a parent's map: a child's declarations cannot leak to siblings.
    const inheritedNamespaces = stack.at(-1)?.namespaces
    let namespaces: ReadonlyMap<string, string> = inheritedNamespaces ?? new Map([['xml', XML_NAMESPACE]])
    let declaredNamespaces: Map<string, string> | undefined
    if (namespaceAttributes) for (const attribute of namespaceAttributes) {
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

    // One deliberately small serializer subset: every element is an
    // unprefixed SVG element. Namespaced attributes (xml/xlink/extension
    // metadata) remain available, but prefixed or namespace-reset elements
    // cannot bypass local-name security checks or render differently by host.
    if (namespaces.get('') !== SVG_NAMESPACE) return false
    if (stack.length > 0 && name === 'svg') {
      // Preserve the established single-SVG-document contract; nested SVG
      // roots are not part of the admitted backend serialization subset.
      return false
    }

    let expandedAttributes: Set<string> | undefined
    if (namespaceAttributes) for (const attribute of namespaceAttributes) {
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

    cursor = end
    if (selfClosing) {
      if (stack.length === 0) return false
    } else {
      if (isStyle) styleDepth++
      stack.push({ name, namespaces, styleStart: isStyle ? styleStart : undefined })
    }
  }

  return rootSeen && rootClosed && stack.length === 0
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

function unsafeCssReferences(value: string): string[] {
  const scan = normalizeCssObfuscation(decodeXmlReferences(value))
  const refs: string[] = []
  if (/@import\b/i.test(scan)) appendCssImportReference(refs)
  for (const match of scan.matchAll(/url\s*\(\s*(["']?)([\s\S]*?)\1\s*\)/gi)) {
    appendCssUrlReference(match[2]!, refs)
  }
  for (const match of scan.matchAll(/(?:-webkit-)?(?:image-set|cross-fade)\s*\(/gi)) {
    refs.push(`${match[0].slice(0, -1).trim()}()`)
  }
  return refs
}

/** Shared reference decisions for parsed CSS and the closed stylesheet writer. */
export function appendCssImportReference(refs: string[]): void { refs.push('@import') }
export function appendCssUrlReference(value: string, refs: string[]): void {
  const reference = normalizedReference(value)
  if (reference !== '' && !reference.startsWith('#')) refs.push(`url(${value.trim()})`)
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

export interface SecurityFindings {
  readonly active: readonly string[]
  readonly refs: readonly string[]
}

const securityFindings = createSvgInspector('security', inspectSecurity)

function inspectAttributeSecurity(qualified: string, value: string, refs: string[], active: string[]): void {
  const lower = qualified.toLowerCase()
  const colon = lower.lastIndexOf(':')
  const name = colon < 0 ? lower : lower.slice(colon + 1)
  if (name.startsWith('on') && name.length > 2 && name.charCodeAt(2) >= 97 && name.charCodeAt(2) <= 122) {
    refs.push('inline-event-handler'); active.push('inline-event-handler')
  }
  // XML Base changes even fragment references into external fetches.
  if (lower === 'xml:base') refs.push(`xml:base=${value}`)
  switch (name) {
    case 'href': case 'src': case 'data': {
      const normalized = normalizedReference(value)
      if (normalized !== '' && !normalized.startsWith('#')) refs.push(normalized.startsWith('javascript:') ? 'javascript-url' : value)
      if (ACTIVE_REFERENCE_SCHEME.test(normalized)) active.push(`${qualified}=${value}`)
      return
    }
    case 'clip-path': case 'cursor': case 'fill': case 'filter':
    case 'marker-end': case 'marker-mid': case 'marker-start': case 'mask':
    case 'stroke': case 'style': case 'values': case 'from': case 'to':
      break
    default: return
  }
  // Ordinary scalar paint needs no CSS normalization. Encoded/escaped values
  // retain the same complete reference and active-content inspection.
  if (!CSS_SECURITY_DELIMITERS.test(value)) return
  const scan = normalizeCssObfuscation(decodeXmlReferences(value))
  if (unsafeCssReferences(scan).length > 0
    || ACTIVE_CSS_SCHEME.test(scan)
    || ACTIVE_CSS_FUNCTION.test(scan)) refs.push(`${qualified}=${value}`)
  if (unsafeActiveCssScan(scan)) active.push(`${qualified}=${value}`)
}

function inspectSecurity(svg: string): SecurityFindings {
  const markup = svg.replace(/<!--[\s\S]*?-->/g, '')
  const refs: string[] = []
  const active: string[] = []
  for (const tag of startTags(markup)) {
    for (const match of tag.matchAll(new RegExp(ATTRIBUTE.source, 'g'))) {
      inspectAttributeSecurity(match[1]!, unquoteAttribute(match[2]!), refs, active)
    }
  }
  // This raw-reference API accepts unvalidated markup. Element-bearing CSS
  // cannot prove safe references; final admission rejects it at the XML gate.
  for (const style of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style[\t\n\r ]*>/gi)) {
    if (/<[^\s!?/<>]/.test(style[1]!)) { refs.push('style-element-content'); active.push('style-element-content') }
  }
  return inspectSecurityTail(markup, refs, active)
}

function inspectSecurityTail(markup: string, refs: string[], active: string[], knownElements?: number): SecurityFindings {
  // Character references are decoded inside attribute values and CSS, where
  // the XML/CSS consumers interpret them. Do not decode the complete document:
  // escaped label text such as `&lt;script&gt;` remains text in XML and must not
  // be mistaken for a structural element.
  for (const style of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style[\t\n\r ]*>/gi)) {
    if (unsafeActiveCss(style[1]!)) active.push('active-css')
    refs.push(...unsafeCssReferences(style[1]!))
  }
  // Scan the union once, then preserve the established diagnostic order and
  // one finding per tag kind even when hostile markup repeats an element.
  let elementKinds = knownElements ?? 0
  if (knownElements === undefined) for (const match of markup.matchAll(SECURITY_ELEMENT_TAG)) {
    // The raw-reference API also accepts unvalidated markup. Preserve its
    // conservative finding for an unsafe namespace prefix as well as the tag.
    const prefix = match[1] && SECURITY_ELEMENT_NAME.exec(match[1])?.[1]
    for (const value of [prefix, match[2]]) if (value) {
      const name = value.toLowerCase()
      const index = SECURITY_ELEMENT_NAMES.findIndex(tag => tag.toLowerCase() === name)
      elementKinds |= 1 << (index < 0 ? SECURITY_ELEMENT_NAMES.length : index)
    }
  }
  for (const [index, tag] of SECURITY_ELEMENT_NAMES.entries()) if (elementKinds & (1 << index)) {
    refs.push(`<${tag}>`)
    if (tag !== 'image') active.push(`<${tag}>`)
  }
  if (elementKinds & (1 << SECURITY_ELEMENT_NAMES.length)) { refs.push('<animation>'); active.push('<animation>') }
  return Object.freeze({ active: Object.freeze(active), refs: Object.freeze(refs) })
}

export function verifyNoExternalRefs(svg: string): { ok: boolean; refs: string[] } {
  const { refs } = securityFindings(svg)
  return { ok: refs.length === 0, refs: [...refs] }
}

function inspectFinalDocument(svg: string, useWritten = false): SecurityFindings | false {
  const refs: string[] = []
  const active: string[] = []
  let failed = false
  let failure: unknown
  const document: WrittenDocumentInspection | undefined = useWritten ? { elements: 0, styleStarts: [], styleEnds: [] } : undefined
  const valid = verifyDocumentEnvelope(svg, (name, rawValue) => {
    if (failed) return
    try {
      inspectAttributeSecurity(name, rawValue, refs, active)
    } catch (error) {
      // Finish XML validation before surfacing security errors: malformed
      // envelopes have always taken precedence, including invalid CSS escapes.
      failed = true
      failure = error
    }
  }, document)
  if (!valid) return false
  if (failed) throw failure
  if (document) {
    let end = -1, closing = 0
    const styles: string[] = []
    for (const start of document.styleStarts) {
      if (start < end) continue
      const open = svg.indexOf('>', start)
      while (closing < document.styleEnds.length && document.styleEnds[closing]!.start <= open) closing++
      const close = document.styleEnds[closing]
      if (!close) break
      end = close.end
      styles.push(svg.slice(start, end))
    }
    return inspectSecurityTail(styles.join('').replace(/<!--[\s\S]*?-->/g, ''), refs, active, document.elements)
  }
  return inspectSecurityTail(svg.replace(/<!--[\s\S]*?-->/g, ''), refs, active)
}

// Private owners: public inspectSvgOnce probes cannot supply these decisions,
// and the written walk never answers for the full public inspection.
const inspectFinalSvg = createSvgInspector('final-security', (svg: string) => inspectFinalDocument(svg))
const inspectFinalWrittenSvg = createSvgInspector('final-security', (svg: string) => inspectFinalDocument(svg, true))

function applySecurityPolicy(svg: string, mode: OutputSecurityMode, useWritten: boolean): OutputSecurityResult {
  const inspection = useWritten ? inspectFinalWrittenSvg(svg) : inspectFinalSvg(svg)
  return applyOutputSecurityFindings(svg, mode, inspection)
}

/** One decision for arbitrary-byte inspection and constructive typed emission.
 * The typed writer supplies its actual emission findings, never another scan. */
export function applyOutputSecurityFindings(svg: string, mode: OutputSecurityMode, inspection: SecurityFindings | false): OutputSecurityResult {
  if (!inspection) {
    throw new Error('OutputSecurityPolicy rejected an invalid SVG document envelope')
  }
  const { active, refs } = inspection
  if (active.length > 0) {
    throw new Error(`OutputSecurityPolicy rejected active content: ${active.join(', ')}`)
  }
  if (mode === 'strict' && refs.length) {
    throw new Error(`OutputSecurityPolicy strict verification failed: ${refs.join(', ')}`)
  }
  return {
    svg,
    diagnostics: mode === 'strict' ? [] : refs.map(reference => ({
      code: 'EXTERNAL_REFERENCE' as const,
      reference,
    })),
  }
}

/** Findings for a document the built-in direct writer produced (owner
 * decision 17). Its element and attribute names are the writer's own and
 * every value is escaped by it or admitted before drawing, so the only
 * reference it can hold is a font import in its stylesheets; only those
 * stylesheets are read. Output this code did not write keeps the full walk. */
export function writtenStylesheetFindings(svg: string): SecurityFindings {
  return inspectSecurityTail(svg.includes('<!--') ? svg.replace(/<!--[\s\S]*?-->/g, '') : svg, [], [], 0)
}

/** Public boundary always examines arbitrary supplied SVG bytes. */
export function applyOutputSecurityPolicy(svg: string, mode: OutputSecurityMode = 'default'): OutputSecurityResult {
  return applySecurityPolicy(svg, mode, false)
}

/** Private original-writer boundary: the envelope walk also records element
 * kinds and style ranges, so the final inspection scans only style bodies.
 * Every attribute is still inspected in that walk. */
export function applyWrittenOutputSecurityPolicy(svg: string, mode: OutputSecurityMode = 'default'): OutputSecurityResult {
  return applySecurityPolicy(svg, mode, true)
}
