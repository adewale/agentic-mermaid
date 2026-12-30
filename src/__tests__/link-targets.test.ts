// One link-target check for every family (drawableLinkTarget in
// src/output-security.ts). Each family's parser keeps the link text it reads;
// that check alone decides whether the drawing carries it, the actions
// sidecar classifies it the same way, verify reports each refusal with one
// code, and no family refuses the render for a link.

import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { decodeXML } from 'entities'
import { fcParameters } from './helpers/fc-parameters.ts'
import { drawableLinkTarget } from '../output-security.ts'
import { collectActionRecords } from '../agent/analyze.ts'
import { parseRegisteredMermaid, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { renderMermaidSVG } from '../index.ts'
import type { ParsedDiagram } from '../agent/types.ts'

/** Each family's link, written so that `target` is the link's whole text.
 * `link` is the carrier's link for a target: the text its parser keeps. Class
 * and Sequence read XML character references in their statements, and C4
 * Mermaid's entity codes in its arguments. */
const CARRIERS: ReadonlyArray<{ family: ParsedDiagram['body']['kind']; name?: string; source: (target: string) => string; link: (target: string) => string; drawn?: (svg: string) => string[] }> = [
  { family: 'flowchart', source: target => `flowchart TD\n  A --> B\n  click A href "${target}"`, link: target => target },
  { family: 'class', source: target => `classDiagram\n  class A\n  click A href "${target}"`, link: target => target.replace('&#115;', 's') },
  { family: 'gantt', source: target => `gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2024-01-01, 1d\n  click t1 href "${target}"`, link: target => target },
  { family: 'kanban', source: target => `---\nconfig:\n  kanban:\n    ticketBaseUrl: '${target}#TICKET#'\n---\nkanban\n  col[Todo]\n    t1[Task]@{ ticket: X1 }`, link: target => `${target}X1` },
  { family: 'c4', source: target => `C4Context\n  Person(a, "A", $link="${target}")`, link: target => target.replace(/(?<!&)#115;/, 's') },
  // A participant's menu: its links are drawn as one data-links record. A
  // bare `#` starts a Sequence comment, so the author spells it `#35;`.
  { family: 'sequence', name: 'sequence link', source: target => `sequenceDiagram\n  participant A\n  link A: Docs @ ${sequenceText(target)}\n  A->>A: x`, link: target => target.replace('&#115;', 's'), drawn: participantMenuLinks },
  { family: 'sequence', name: 'sequence links', source: target => `sequenceDiagram\n  participant A\n  links A: ${sequenceText(JSON.stringify({ Docs: target }))}\n  A->>A: x`, link: target => target.replace('&#115;', 's'), drawn: participantMenuLinks },
]

/** Targets and whether each is drawn: http(s), mailto and relative targets
 * are; an active scheme is not, however it is spelled. */
const TARGETS: ReadonlyArray<readonly [string, boolean]> = [
  ['https://example.com/a', true],
  ['mailto:team@example.com', true],
  ['/docs', true],
  ['docs/a b', true],
  ['javascript:alert(1)', false],
  // An XML character reference, and Mermaid's own entity code, for `s`.
  ['java&#115;cript:alert(1)', false],
  ['java#115;cript:alert(1)', false],
]

function sequenceText(text: string): string { return text.replace(/#(?!\w+;)/g, '#35;') }
const unescapeAttribute = (text: string): string => text.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
const dataHrefs = (svg: string): string[] => [...svg.matchAll(/ data-href="([^"]*)"/g)].map(match => unescapeAttribute(match[1]!))
function participantMenuLinks(svg: string): string[] {
  return [...svg.matchAll(/ data-links="([^"]*)"/g)].flatMap(match => Object.values(JSON.parse(unescapeAttribute(match[1]!)) as Record<string, string>))
}

describe('one link-target check', () => {
  for (const carrier of CARRIERS) for (const [target, drawn] of TARGETS) {
    test(`${carrier.name ?? carrier.family}: ${target} is ${drawn ? 'drawn' : 'kept and reported'}`, () => {
      const source = carrier.source(target), link = carrier.link(target)
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok) throw new Error(`${carrier.family} parse failed: ${JSON.stringify(parsed.error)}`)
      const links = (text: string) => {
        const read = parseRegisteredMermaid(text)
        if (!read.ok) throw new Error(`${carrier.family} reread failed: ${JSON.stringify(read.error)}`)
        expect(read.value.body.kind).toBe(carrier.family)
        return collectActionRecords(read.value).filter(record => record.action === 'href').map(record => [record.href, record.security])
      }
      // The typed body keeps the link, the writer puts it back, and the
      // sidecar classifies it as the drawing does.
      const read = links(source)
      expect(read).toEqual([[link, drawn ? 'safe' : 'unsafe']])
      expect(links(serializeMermaid(parsed.value))).toEqual(read)
      const drawnLinks = carrier.drawn ?? dataHrefs
      expect(drawnLinks(renderMermaidSVG(source))).toEqual(drawn ? [link] : [])
      expect(drawnLinks(renderMermaidSVG(source, { security: 'strict' }))).toEqual([])
      const reported = verifyMermaid(parsed.value).warnings.filter(warning => warning.code === 'LINK_NOT_DRAWN')
      expect(reported.map(warning => warning.code === 'LINK_NOT_DRAWN' ? warning.href : undefined)).toEqual(drawn ? [] : [link])
    })
  }
})

// Generated targets: a scheme, however spelled (case, a character reference
// or an entity code inside it, a space before it), or none, before a path.
// Every carrier must agree with the one check on its own reading of the
// target, keep that reading through its writer, and report a refusal with
// LINK_NOT_DRAWN.
const SCHEMES = ['', 'https://', 'http://', 'mailto:', 'ftp://', '//', '/', './', '#', 'javascript:', 'JaVaScRiPt:', 'java&#115;cript:', 'java#115;cript:', 'javascript&#58;', 'javascript&colon;', 'data:', 'vbscript:', ' https://', 'https&#58;//']
const REST = ['example.com/x', 'a', 'x?y=1&z=2', 'a b', '']
const targetArb = fc.tuple(fc.constantFrom(...SCHEMES), fc.constantFrom(...REST)).map(([scheme, rest]) => scheme + rest).filter(target => target.trim() !== '')
const LINK_EXAMPLES: Array<[string]> = [['java&#115;cript:alert(1)'], ['javascript&colon;a'], [' https://a b'], ['https&#58;//example.com/x'], ['#example.com/x']]

describe('one link-target check: generated targets', () => {
  for (const carrier of CARRIERS) {
    test(`${carrier.name ?? carrier.family} agrees with drawableLinkTarget`, () => {
      fc.assert(fc.property(targetArb, target => {
        const source = carrier.source(target)
        const parsed = parseRegisteredMermaid(source)
        expect({ target, ok: parsed.ok, kind: parsed.ok ? parsed.value.body.kind : undefined }).toEqual({ target, ok: true, kind: carrier.family })
        if (!parsed.ok) return
        const records = collectActionRecords(parsed.value).filter(record => record.action === 'href')
        expect({ target, records: records.length }).toEqual({ target, records: 1 })
        const read = records[0]!.href!
        const drawn = drawableLinkTarget(read) !== undefined
        expect({ target, read, security: records[0]!.security }).toEqual({ target, read, security: drawn ? 'safe' : 'unsafe' })
        const written = parseRegisteredMermaid(serializeMermaid(parsed.value))
        expect({ target, reread: written.ok ? collectActionRecords(written.value).filter(record => record.action === 'href').map(record => record.href) : 'refused' }).toEqual({ target, reread: [read] })
        // The render waist reads XML references before Flowchart, Gantt and
        // Kanban grammars run, while their typed bodies keep them as written;
        // both readings name the same link (the shared reference tokenizer,
        // basalt/reference-content, is to give them one text).
        expect({ target, drawn: (carrier.drawn ?? dataHrefs)(renderMermaidSVG(source)).map(link => decodeXML(link)) }).toEqual({ target, drawn: drawn ? [decodeXML(read)] : [] })
        const reported = verifyMermaid(parsed.value).warnings.flatMap(warning => warning.code === 'LINK_NOT_DRAWN' ? [warning.href] : [])
        expect({ target, reported }).toEqual({ target, reported: drawn ? [] : [read] })
      }), fcParameters({ numRuns: 40, seed: 0x11a4, examples: LINK_EXAMPLES }))
    })
  }
})

