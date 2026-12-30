// One link-target check for every family (drawableLinkTarget in
// src/output-security.ts). Each family's parser keeps the link text it reads;
// that check alone decides whether the drawing carries it, the actions
// sidecar classifies it the same way, verify reports each refusal with one
// code, and no family refuses the render for a link.

import { describe, expect, test } from 'bun:test'
import { collectActionRecords } from '../agent/analyze.ts'
import { parseRegisteredMermaid, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { renderMermaidSVG } from '../index.ts'
import type { ParsedDiagram } from '../agent/types.ts'

/** Each family's link, written so that `target` is the link's whole text. */
/** `link` is the carrier's link for a target: the text its parser keeps. Class
 * reads XML character references in its statements, and C4 Mermaid's entity
 * codes in its arguments, so `#115;` is `s` there. */
const CARRIERS: ReadonlyArray<{ family: ParsedDiagram['body']['kind']; source: (target: string) => string; link: (target: string) => string }> = [
  { family: 'flowchart', source: target => `flowchart TD\n  A --> B\n  click A href "${target}"`, link: target => target },
  { family: 'class', source: target => `classDiagram\n  class A\n  click A href "${target}"`, link: target => target.replace('&#115;', 's') },
  { family: 'gantt', source: target => `gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2024-01-01, 1d\n  click t1 href "${target}"`, link: target => target },
  { family: 'kanban', source: target => `---\nconfig:\n  kanban:\n    ticketBaseUrl: '${target}#TICKET#'\n---\nkanban\n  col[Todo]\n    t1[Task]@{ ticket: X1 }`, link: target => `${target}X1` },
  { family: 'c4', source: target => `C4Context\n  Person(a, "A", $link="${target}")`, link: target => target.replace(/(?<!&)#115;/, 's') },
]

/** Targets and whether each is drawn: http(s), mailto and relative targets
 * are; an active scheme is not, however it is spelled. */
const TARGETS: ReadonlyArray<readonly [string, boolean]> = [
  ['https://example.com/a', true],
  ['mailto:team@example.com', true],
  ['/docs', true],
  ['javascript:alert(1)', false],
  // An XML character reference, and Mermaid's own entity code, for `s`.
  ['java&#115;cript:alert(1)', false],
  ['java#115;cript:alert(1)', false],
]

const escapeAttribute = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

describe('one link-target check', () => {
  for (const carrier of CARRIERS) for (const [target, drawn] of TARGETS) {
    test(`${carrier.family}: ${target} is ${drawn ? 'drawn' : 'kept and reported'}`, () => {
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
      const svg = renderMermaidSVG(source)
      if (drawn) expect(svg).toContain(`data-href="${escapeAttribute(link)}"`)
      else expect(svg).not.toContain('data-href=')
      expect(renderMermaidSVG(source, { security: 'strict' })).not.toContain('data-href=')
      const reported = verifyMermaid(parsed.value).warnings.filter(warning => warning.code === 'LINK_NOT_DRAWN')
      expect(reported.map(warning => warning.code === 'LINK_NOT_DRAWN' ? warning.href : undefined)).toEqual(drawn ? [] : [link])
    })
  }
})
