// One link-target check for every family (drawableLinkTarget in
// src/output-security.ts) on one reading of each link. Each family's drawing
// reads its links from its own parse of the render view, that check decides
// once whether each is drawn, and the actions sidecar and verify's
// LINK_NOT_DRAWN read the same parsed links: what is drawn is exactly the safe
// sidecar records, and what verify reports is exactly the unsafe ones. No
// family refuses the render for a link.

import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { decodeHTML, decodeXML } from 'entities'
import { fcParameters } from './helpers/fc-parameters.ts'
import { collectActionRecords } from '../agent/analyze.ts'
import { parseRegisteredMermaid, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { renderMermaidSVG } from '../index.ts'
import type { ParsedDiagram } from '../agent/types.ts'

type Carrier = {
  family: ParsedDiagram['body']['kind']
  name?: string
  source: (target: string) => string
  /** The link the drawing reads for a plain target (no reference that reads
   * as a quote, line break or space, and no quote): the render view reads XML
   * references before the Flowchart, Gantt and Kanban grammars (Kanban's
   * config included), Class and Sequence read them in their statements (a
   * Sequence `#` stays as its author spelled it), C4 reads Mermaid's entity
   * codes in its arguments, and Sequence's `link` and C4 trim the target.
   * Absent for a carrier whose target ends at a space (unquoted), which only
   * the law covers. */
  link?: (target: string) => string
  drawn?: (svg: string) => string[]
  /** For a Flowchart, Class or Gantt link, its target's spelling: Mermaid
   * reads only a double-quoted target that is not empty (with no quote or
   * backslash, as every generated plain target is) as ours does. */
  spelling?: 'double' | 'single' | 'bare'
}

const decoded = (target: string): string => decodeXML(target)
// Sequence spells a reference XML does not define as Mermaid's entity code.
const sequenceDecoded = (target: string): string => decodeXML(target).replace(/&(\w+);/g, '#$1;')
const CARRIERS: readonly Carrier[] = [
  { family: 'flowchart', source: target => `flowchart TD\n  A --> B\n  click A href "${target}"`, link: decoded, spelling: 'double' },
  { family: 'flowchart', name: 'flowchart unquoted', source: target => `flowchart TD\n  A --> B\n  click A href ${target}`, spelling: 'bare' },
  { family: 'class', source: target => `classDiagram\n  class A\n  click A href "${target}"`, link: decoded, spelling: 'double' },
  { family: 'gantt', source: target => `gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2024-01-01, 1d\n  click t1 href "${target}"`, link: decoded, spelling: 'double' },
  // Mermaid reads only a double-quoted Gantt target; ours reads a single-quoted one too.
  { family: 'gantt', name: 'gantt single-quoted', source: target => `gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2024-01-01, 1d\n  click t1 href '${target}'`, link: decoded, spelling: 'single' },
  { family: 'gantt', name: 'gantt unquoted', source: target => `gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2024-01-01, 1d\n  click t1 href ${target}`, spelling: 'bare' },
  { family: 'kanban', source: target => `---\nconfig:\n  kanban:\n    ticketBaseUrl: '${target}#TICKET#'\n---\nkanban\n  col[Todo]\n    t1[Task]@{ ticket: X1 }`, link: target => `${decoded(target)}X1` },
  // A numeric ticket is a ticket: the card shows it, and its link carries it.
  { family: 'kanban', name: 'kanban numeric ticket', source: target => `---\nconfig:\n  kanban:\n    ticketBaseUrl: '${target}#TICKET#'\n---\nkanban\n  col[Todo]\n    t1[Task]@{ ticket: 123 }`, link: target => `${decoded(target)}123` },
  { family: 'c4', source: target => `C4Context\n  Person(a, "A", $link="${target}")`, link: target => target.replace(/(?<!&)#115;/, 's').trim() },
  // A participant's menu: its links are drawn as one data-links record. A
  // bare `#` starts a Sequence comment, so the author spells it `#35;`.
  { family: 'sequence', name: 'sequence link', source: target => `sequenceDiagram\n  participant A\n  link A: Docs @ ${sequenceText(target)}\n  A->>A: x`, link: target => sequenceDecoded(sequenceText(target)).trim(), drawn: participantMenuLinks },
  { family: 'sequence', name: 'sequence links', source: target => `sequenceDiagram\n  participant A\n  links A: ${sequenceText(JSON.stringify({ Docs: target }))}\n  A->>A: x`, link: target => sequenceDecoded(sequenceText(target)), drawn: participantMenuLinks },
]

/** The check, stated apart from drawableLinkTarget: with its references and
 * Mermaid's entity codes read, a target is drawn when it is not blank, holds
 * no control character, and names no scheme but http(s) or mailto. */
function expectDrawn(link: string): boolean {
  const passes = (read: string): boolean => {
    if (/[\u0000-\u001f\u007f-\u009f]/.test(read)) return false
    const plain = read.replaceAll(' ', '').toLowerCase()
    const scheme = plain.match(/^([a-z][a-z0-9+.-]*):/)
    return plain !== '' && (!scheme || ['http', 'https', 'mailto'].includes(scheme[1]!))
  }
  return passes(decodeHTML(link)) && passes(decodeHTML(link.replace(/(?<!&)#(\w+);/g, (_code, body: string) => /^\d+$/.test(body) ? `&#${body};` : `&${body};`)))
}

/** Targets: http(s), mailto and relative ones are drawn; an empty one, or
 * an active scheme however it is spelled, is not. */
const TARGETS: readonly string[] = [
  'https://example.com/a', 'mailto:team@example.com', '/docs', 'docs/a b', 'javascript:alert(1)',
  // An XML character reference, and Mermaid's own entity code, for `s`.
  'java&#115;cript:alert(1)', 'java#115;cript:alert(1)', '',
]

function sequenceText(text: string): string { return text.replace(/#(?!\w+;)/g, '#35;') }
const unescapeAttribute = (text: string): string => decodeXML(text)
const dataHrefs = (svg: string): string[] => [...svg.matchAll(/ data-href="([^"]*)"/g)].map(match => unescapeAttribute(match[1]!))
function participantMenuLinks(svg: string): string[] {
  return [...svg.matchAll(/ data-links="([^"]*)"/g)].flatMap(match => Object.values(JSON.parse(unescapeAttribute(match[1]!)) as Record<string, string>))
}
const hrefRecords = (d: ParsedDiagram) => collectActionRecords(d).filter(record => record.action === 'href')
const sorted = (values: readonly string[]): string[] => [...values].sort()

/** The law: the drawing's data-href set is the safe sidecar records, and
 * LINK_NOT_DRAWN is the unsafe ones; strict security draws none. */
function expectOneReading(carrier: Carrier, source: string): void {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) return
  let svg: string
  try { svg = renderMermaidSVG(parsed.value) } catch { return }
  const records = hrefRecords(parsed.value)
  const drawn = (carrier.drawn ?? dataHrefs)
  expect({ source, drawn: sorted(drawn(svg)) }).toEqual({ source, drawn: sorted(records.filter(record => record.security === 'safe').map(record => record.href!)) })
  const reported = verifyMermaid(parsed.value).warnings.flatMap(warning => warning.code === 'LINK_NOT_DRAWN' ? [warning.href] : [])
  expect({ source, reported: sorted(reported) }).toEqual({ source, reported: sorted(records.filter(record => record.security === 'unsafe').map(record => record.href!)) })
  expect({ source, strict: drawn(renderMermaidSVG(parsed.value, { security: 'strict' })) }).toEqual({ source, strict: [] })
}

describe('one link-target check', () => {
  for (const carrier of CARRIERS) for (const target of TARGETS) {
    const link = carrier.link
    if (!link) continue
    // C4 reads an empty $link as no link at all.
    if (carrier.family === 'c4' && target === '') continue
    const drawn = expectDrawn(link(target))
    test(`${carrier.name ?? carrier.family}: ${JSON.stringify(target)} is ${drawn ? 'drawn' : 'kept and reported'}`, () => {
      const source = carrier.source(target)
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok) throw new Error(`${carrier.family} parse failed: ${JSON.stringify(parsed.error)}`)
      expect(parsed.value.body.kind).toBe(carrier.family)
      const read = (d: ParsedDiagram) => hrefRecords(d).map(record => [record.href, record.security])
      // The sidecar reads the drawing's link, and the writer keeps it.
      expect(read(parsed.value)).toEqual([[link(target), drawn ? 'safe' : 'unsafe']])
      const written = parseRegisteredMermaid(serializeMermaid(parsed.value))
      expect(written.ok ? read(written.value) : 'refused').toEqual(read(parsed.value))
      expect((carrier.drawn ?? dataHrefs)(renderMermaidSVG(source))).toEqual(drawn ? [link(target)] : [])
      expectOneReading(carrier, source)
    })
  }
})

// Generated targets. Plain ones: a scheme, however spelled (case, a
// character reference or an entity code inside it, a space before it), or
// none, before a path, or nothing at all; each carrier reads one link, the
// one the independent check (expectDrawn) and the carrier's reading expect,
// and keeps it through its writer. Any target, including references that
// read as a quote, a line break or a space, and raw quotes, must keep the
// law: drawn exactly when safe, reported exactly when unsafe. Where the
// render view reads a reference before the grammar does, the reference
// rows are the drawing's reading too (the reference-content lane is to read
// references only as display text, and the law then holds unchanged).
const SCHEMES = ['', 'https://', 'http://', 'mailto:', 'ftp://', '//', '/', './', '#', 'javascript:', 'JaVaScRiPt:', 'java&#115;cript:', 'java#115;cript:', 'javascript&#58;', 'javascript&colon;', 'data:', 'vbscript:', ' https://', 'https&#58;//']
const REST = ['example.com/x', 'a', 'x?y=1&z=2', 'a b', '']
const plainTargetArb = fc.tuple(fc.constantFrom(...SCHEMES), fc.constantFrom(...REST)).map(([scheme, rest]) => scheme + rest)
const PIECES = [...SCHEMES, ...REST, '&quot;', '&#34;', '&#10;', '&#x0A;', '&#9;', '&#32;', '&#39;', '&apos;', '"', "'", ' ']
const anyTargetArb = fc.array(fc.constantFrom(...PIECES), { maxLength: 4 }).map(pieces => pieces.join(''))
const LINK_EXAMPLES: Array<[string]> = [['java&#115;cript:alert(1)'], ['javascript&colon;a'], [' https://a b'], ['https&#58;//example.com/x'], ['#example.com/x'], ['']]
const LAW_EXAMPLES: Array<[string]> = [['&quot;/docs'], ['jav&#10;ascript:x'], ['https://a&#32;b'], ["'https://example.com'"], ['docs/page'], [''], ['&#39;javascript:x&#39;']]

describe('one link-target check: generated targets', () => {
  for (const carrier of CARRIERS) {
    const link = carrier.link
    if (link) test(`${carrier.name ?? carrier.family} reads one link and the check expects its drawing`, () => {
      fc.assert(fc.property(plainTargetArb, target => {
        const source = carrier.source(target)
        const parsed = parseRegisteredMermaid(source)
        expect({ target, ok: parsed.ok, kind: parsed.ok ? parsed.value.body.kind : undefined }).toEqual({ target, ok: true, kind: carrier.family })
        if (!parsed.ok) return
        const expected = link(target), drawn = expectDrawn(expected)
        // C4 reads an empty $link as no link at all.
        const none = carrier.family === 'c4' && expected === ''
        const read = hrefRecords(parsed.value).map(record => [record.href, record.security])
        expect({ target, read }).toEqual({ target, read: none ? [] : [[expected, drawn ? 'safe' : 'unsafe']] })
        const written = parseRegisteredMermaid(serializeMermaid(parsed.value))
        expect({ target, reread: written.ok ? hrefRecords(written.value).map(record => [record.href, record.security]) : 'refused' }).toEqual({ target, reread: read })
        expect({ target, drawn: (carrier.drawn ?? dataHrefs)(renderMermaidSVG(source)) }).toEqual({ target, drawn: drawn ? [expected] : [] })
        expectOneReading(carrier, source)
      }), fcParameters({ numRuns: 40, seed: 0x11a4, examples: LINK_EXAMPLES }))
    })
    const spelling = carrier.spelling
    // verify reports a target exactly when Mermaid does not read its spelling
    // as ours does (any unquoted one, read as a link or not). A line the
    // writer keeps as authored keeps its report; otherwise the writer writes
    // the link in Mermaid's spelling, reported only where Mermaid has none
    // (an empty link) or text the writer keeps follows an unquoted target.
    if (spelling !== undefined) test(`${carrier.name ?? carrier.family} reports a link spelling Mermaid does not read`, () => {
      fc.assert(fc.property(plainTargetArb, target => {
        const parsed = parseRegisteredMermaid(carrier.source(target))
        if (!parsed.ok) return
        const links = hrefRecords(parsed.value).map(record => record.href!)
        const reported = spelling === 'double' ? target === '' : spelling === 'single' || target.trim() !== ''
        expect({ target, reported: spellingWarnings(parsed.value).length }).toEqual({ target, reported: reported ? 1 : 0 })
        const output = serializeMermaid(parsed.value), authored = carrier.source(target).split('\n').at(-1)!.trim()
        const written = parseRegisteredMermaid(output)
        const kept = output.split('\n').some(line => line.trim() === authored)
        expect({ target, written: written.ok ? spellingWarnings(written.value).length : 'refused' }).toEqual({ target, written: (kept ? reported : links.length === 1 && (links[0] === '' || (spelling === 'bare' && /\S\s+\S/.test(target.trim())))) ? 1 : 0 })
      }), fcParameters({ numRuns: 40, seed: 0x11a6, examples: LINK_EXAMPLES }))
    })
    test(`${carrier.name ?? carrier.family} draws exactly its safe links and reports exactly its unsafe ones`, () => {
      fc.assert(fc.property(anyTargetArb, target => expectOneReading(carrier, carrier.source(target))), fcParameters({ numRuns: 40, seed: 0x11a5, examples: LAW_EXAMPLES }))
    })
  }
})

// Mermaid 12.2.0 reads a Flowchart, Class or Gantt link target only in
// double quotes, not empty, keeping a backslash as written (Gantt: followed by
// nothing or a `call`). Ours draws every spelling its author meant, verify
// reports each one Mermaid rejects or reads otherwise, and the writer writes
// the target as Mermaid reads it where Mermaid has a spelling for it. The
// spellings and their verdicts were checked with mermaid.parse 12.2.0.
const GANTT = 'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2024-01-01, 1d\n'
const SPELLINGS: Array<[name: string, source: string, syntax: string | undefined, href: string, written: string]> = [
  ['gantt double-quoted', `${GANTT}  click t1 href "https://example.com"`, undefined, 'https://example.com', 'click t1 href "https://example.com"'],
  ['gantt double-quoted then call', `${GANTT}  click t1 href "https://example.com" call f()`, undefined, 'https://example.com', 'click t1 href "https://example.com" call f()'],
  ['gantt single-quoted', `${GANTT}  click t1 href 'https://example.com'`, 'gantt_click_href_spelling', 'https://example.com', 'click t1 href "https://example.com"'],
  ['gantt single-quoted then call', `${GANTT}  click t1 href 'https://example.com' call f()`, 'gantt_click_href_spelling', 'https://example.com', 'click t1 href "https://example.com" call f()'],
  ['gantt unquoted', `${GANTT}  click t1 href https://example.com`, 'gantt_click_href_spelling', 'https://example.com', 'click t1 href "https://example.com"'],
  ['gantt escaped backslash', `${GANTT}  click t1 href "/a\\\\b"`, 'gantt_click_href_spelling', '/a\\b', 'click t1 href "/a\\b"'],
  ['gantt escaped quote', `${GANTT}  click t1 href "/a\\"b"`, 'gantt_click_href_spelling', '/a"b', 'click t1 href "/a\\"b"'],
  ['gantt empty', `${GANTT}  click t1 href ""`, 'gantt_click_href_spelling', '', 'click t1 href ""'],
  ['flowchart double-quoted', 'flowchart TD\n  A --> B\n  click A href "https://example.com"', undefined, 'https://example.com', 'click A href "https://example.com"'],
  ['flowchart backslash', 'flowchart TD\n  A --> B\n  click A href "/a\\b"', undefined, '/a\\b', 'click A href "/a\\b"'],
  ['flowchart unquoted', 'flowchart TD\n  A --> B\n  click A href https://example.com', 'flowchart_link_spelling', 'https://example.com', 'click A href "https://example.com"'],
  ['flowchart unquoted mailto', 'flowchart TD\n  A --> B\n  click A href mailto:a@example.com', 'flowchart_link_spelling', 'mailto:a@example.com', 'click A href "mailto:a@example.com"'],
  ['flowchart escaped backslash', 'flowchart TD\n  A --> B\n  click A href "/a\\\\b"', 'flowchart_link_spelling', '/a\\b', 'click A href "/a\\b"'],
  ['flowchart escaped quote', 'flowchart TD\n  A --> B\n  click A href "/a\\"b"', 'flowchart_link_spelling', '/a"b', 'click A href "/a\\"b"'],
  ['flowchart empty', 'flowchart TD\n  A --> B\n  click A href ""', 'flowchart_link_spelling', '', 'click A href ""'],
  ['class double-quoted', 'classDiagram\n  class A\n  click A href "https://example.com"', undefined, 'https://example.com', 'click A href "https://example.com"'],
  ['class backslash', 'classDiagram\n  class A\n  click A href "/a\\b"', undefined, '/a\\b', 'click A href "/a\\b"'],
  ['class unquoted', 'classDiagram\n  class A\n  click A href https://example.com', 'class_link_form', 'https://example.com', 'click A href "https://example.com"'],
  ['class link unquoted', 'classDiagram\n  class A\n  link A https://example.com', 'class_link_form', 'https://example.com', 'click A href "https://example.com"'],
  ['class escaped quote', 'classDiagram\n  class A\n  click A href "/a\\"b"', 'class_link_form', '/a"b', 'click A href "/a\\"b"'],
  ['class empty', 'classDiagram\n  class A\n  link A ""', 'class_link_form', '', 'click A href ""'],
]
const LINK_SPELLING = new Set(['gantt_click_href_spelling', 'flowchart_link_spelling', 'class_link_form'])
const spellingWarnings = (d: ParsedDiagram): string[] => verifyMermaid(d).warnings.flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' && LINK_SPELLING.has(warning.syntax) ? [warning.syntax] : [])

describe('a link target spelled as Mermaid does not read it', () => {
  for (const [name, source, syntax, href, written] of SPELLINGS) test(`${name}: ${syntax ? 'drawn, reported, and written as Mermaid reads it' : 'read as Mermaid reads it'}`, () => {
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(`${name} parse failed: ${JSON.stringify(parsed.error)}`)
    expect(hrefRecords(parsed.value).map(record => record.href)).toEqual([href])
    expect(spellingWarnings(parsed.value)).toEqual(syntax ? [syntax] : [])
    const output = serializeMermaid(parsed.value)
    expect(output.split('\n').map(line => line.trim()).filter(line => /^(?:click|link)\s/.test(line))).toEqual([written])
    const reread = parseRegisteredMermaid(output)
    if (!reread.ok) throw new Error(`${name} written source parse failed`)
    expect(hrefRecords(reread.value).map(record => record.href)).toEqual([href])
    // Only a target Mermaid has no spelling for (empty, or holding `"`) is
    // still reported once written.
    expect(spellingWarnings(reread.value)).toEqual(href === '' || href.includes('"') ? [syntax!] : [])
  })
})
