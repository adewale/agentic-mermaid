/**
 * Tests for the timeline diagram parser.
 *
 * Covers: title, sections, implicit sections, multi-event periods,
 * continuation lines, and error cases.
 */
import { describe, it, expect } from 'bun:test'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseTimelineDiagram } from '../timeline/parser.ts'
import { renderMermaidSVG } from '../agent/core.ts'

function parse(text: string) {
  return parseTimelineDiagram(normalizeMermaidSource(text).lines)
}

describe('parseTimelineDiagram', () => {
  it('parses a basic timeline with a title', () => {
    const diagram = parse(`timeline
      title Product history
      2022 : Private alpha
      2023 : Public launch`)

    expect(diagram.title).toBe('Product history')
    expect(diagram.sections).toHaveLength(1)
    expect(diagram.sections[0]!.periods).toHaveLength(2)
    expect(diagram.sections[0]!.periods[0]!.label).toBe('2022')
    expect(diagram.sections[0]!.periods[0]!.events[0]!.text).toBe('Private alpha')
  })

  it('parses named sections in order', () => {
    const diagram = parse(`timeline
      section Foundation
      2020 : Prototype
      2021 : Beta
      section Growth
      2022 : Launch`)

    expect(diagram.sections).toHaveLength(2)
    expect(diagram.sections[0]!.label).toBe('Foundation')
    expect(diagram.sections[1]!.label).toBe('Growth')
    expect(diagram.sections[1]!.periods[0]!.label).toBe('2022')
  })

  it.each([
    'timeline\nsection a: v',
    'timeline\nsection  : v',
    'timeline\n      title ;my;title;\n      section ;a;bc-123;\n     section abc-456 ;ta;sk1;: ;ev;ent1; : ;ev;ent2; : ;ev;e3;',
  ])('rejects section events before any period without inventing a period: %s', source => {
    expect(() => parse(source)).toThrow('Timeline continuation found before any period was declared')
  })

  it.each(['Phase', ' \t'])('section %s changes future ownership without taking the latest period', label => {
    const diagram = parse(`timeline\nsection Plan\n2024 : Before\nsection ${label} : Launch : Extra\n: Follow up`)
    expect(diagram.sections.map(section => ({
      label: section.label,
      periods: section.periods.map(period => [period.label, period.events.map(event => event.text)]),
    }))).toEqual([
      { label: 'Plan', periods: [['2024', ['Before', 'Launch', 'Extra', 'Follow up']]] },
      { label: label.trim(), periods: [] },
    ])
  })

  it('rejects a section colon that cannot start an event token', () => {
    expect(() => parse('timeline\n2024 : Before\nsection Phase:Launch')).toThrow('separators')
  })

  it.each(['section:', 'section :', 'section\t:', 'SECTION :'])('keeps %s as a period instead of a section declaration', prefix => {
    const diagram = parse(`timeline\nsection Releases\n2020 : A\n${prefix} Beta : Gamma`)
    expect(diagram.sections.map(section => ({
      label: section.label,
      periods: section.periods.map(period => [period.label, period.events.map(event => event.text)]),
    }))).toEqual([{ label: 'Releases', periods: [['2020', ['A']], [prefix.slice(0, -1).trim(), ['Beta', 'Gamma']]] }])
  })

  it('keeps semicolons in unambiguous titles, sections, periods and events', () => {
    const diagram = parse('timeline\n title ;my;title;\n section ;a;bc-123;\n ;ta;sk1; : ;ev;ent1; : ;ev;ent2;')
    expect({ title: diagram.title, section: diagram.sections[0]!.label, periods: diagram.sections[0]!.periods.map(period => ({ label: period.label, events: period.events.map(event => event.text) })) }).toEqual({
      title: ';my;title;', section: ';a;bc-123;', periods: [{ label: ';ta;sk1;', events: [';ev;ent1;', ';ev;ent2;'] }],
    })
  })

  it('creates an implicit section for periods before the first section', () => {
    const diagram = parse(`timeline
      2021 : Quiet alpha
      section Public
      2022 : Launch`)

    expect(diagram.sections).toHaveLength(2)
    expect(diagram.sections[0]!.label).toBeUndefined()
    expect(diagram.sections[0]!.periods[0]!.label).toBe('2021')
    expect(diagram.sections[1]!.label).toBe('Public')
  })

  it('parses multiple events on a single period line', () => {
    const diagram = parse(`timeline
      2024 : Design refresh : Timeline support`)

    expect(diagram.sections[0]!.periods[0]!.events.map(event => event.text)).toEqual([
      'Design refresh',
      'Timeline support',
    ])
  })

  it('parses continuation lines onto the previous period', () => {
    const diagram = parse(`timeline
      2024 : Design refresh
           : Timeline support
           : Craft polish`)

    expect(diagram.sections[0]!.periods[0]!.events.map(event => event.text)).toEqual([
      'Design refresh',
      'Timeline support',
      'Craft polish',
    ])
  })

  it('keeps title <br> literal but normalizes section, period, and event breaks', () => {
    const diagram = parse(`timeline
      title Platform<br>History
      section Product<br>Work
      2024<br>Q1 : Soft<br>launch`)

    expect(diagram.title).toBe('Platform<br>History')
    expect(diagram.sections[0]!.label).toBe('Product\nWork')
    expect(diagram.sections[0]!.periods[0]!.label).toBe('2024\nQ1')
    expect(diagram.sections[0]!.periods[0]!.events[0]!.text).toBe('Soft\nlaunch')
  })

  // Official timeline.md#3 and #4 leave blanks around their breaks; read as
  // line text they started every second line of a left-aligned card one
  // blank to the right, and gave section titles a trailing blank.
  it('drops the blanks around a break, in parsed text and drawn lines', () => {
    const source = `timeline
      section 2023 Q1 <br> Release Personal Tier
        6000 BC : Sea levels rise and Britain becomes an island.<br> The people who live here are hunter-gatherers.
        2300 BC : People arrive from Europe and settle in Britain. <br>They bring farming and metalworking.
        Bullet 3 : sub-point <br> 3a`
    const diagram = parse(source)
    expect(diagram.sections[0]!.label).toBe('2023 Q1\nRelease Personal Tier')
    expect(diagram.sections[0]!.periods.map(period => period.events[0]!.text)).toEqual([
      'Sea levels rise and Britain becomes an island.\nThe people who live here are hunter-gatherers.',
      'People arrive from Europe and settle in Britain.\nThey bring farming and metalworking.',
      'sub-point\n3a',
    ])
    const lines = [...renderMermaidSVG(source, { embedFontImport: false }).matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map(match => match[1]!)
    expect(lines.filter(line => line !== line.trim())).toEqual([])
    expect(lines).toContain('3a')
  })

  it('parses timelines after frontmatter and comment lines are stripped', () => {
    const diagram = parse(`---
      title: Mermaid demo
      ---
      %% comment line
      timeline
      2002 : LinkedIn
      2004 : Facebook : Google`)

    expect(diagram.sections[0]!.periods).toHaveLength(2)
    expect(diagram.sections[0]!.periods[1]!.events.map(event => event.text)).toEqual([
      'Facebook',
      'Google',
    ])
  })

  it('parses accessibility metadata without turning it into timeline content', () => {
    const diagram = parse(`timeline
      accTitle: Accessible roadmap
      accDescr: Product launch plan
      2024 : Private alpha`)

    expect(diagram.accessibilityTitle).toBe('Accessible roadmap')
    expect(diagram.accessibilityDescription).toBe('Product launch plan')
    expect(diagram.sections[0]!.periods[0]!.label).toBe('2024')
  })

  it('parses multiline accDescr blocks', () => {
    const diagram = parse(`timeline
      accDescr {
      First line
      Second line
      }
      2024 : Launch`)

    expect(diagram.accessibilityDescription).toBe('First line\nSecond line')
  })

  it('preserves colons inside event text when they are not event separators', () => {
    const diagram = parse(`timeline
      2024 : 10:30 launch : api:v2`)

    expect(diagram.sections[0]!.periods[0]!.events.map(event => event.text)).toEqual([
      '10:30 launch',
      'api:v2',
    ])
  })

  it('rejects upstream-corrupting trailing and empty event separators', () => {
    // Mermaid 11.16 rejects a trailing colon before the serialized newline;
    // if another period follows, its lexer can instead swallow that period.
    for (const source of [
      'timeline\n  2020 : A:\n',
      'timeline\n  2020 : A :\n  2021 : B\n',
      'timeline\n  2020 : A: : B\n',
    ]) {
      expect(() => parse(source)).toThrow('Invalid timeline event separator')
    }
    // A literal colon inside the first event remains valid when another
    // actual separator and non-empty event follow it.
    expect(parse('timeline\n  2020 : A:: B\n').sections[0]!.periods[0]!.events.map(event => event.text)).toEqual(['A:', 'B'])
  })

  it('ignores hash-style comment lines supported by Mermaid timeline syntax', () => {
    const diagram = parse(`timeline
      # release milestones
      2024 : Launch`)

    expect(diagram.sections[0]!.periods[0]!.label).toBe('2024')
  })

  it('throws when a continuation appears before any period', () => {
    expect(() => parse(`timeline
      : orphaned event`)).toThrow('Timeline continuation found before any period was declared')
  })

  it('treats a bare colon-free line as a period with no events (upstream parity)', () => {
    const d = parse(`timeline
      section S
      release now`)
    expect(d.sections[0]!.periods.map(p => ({ label: p.label, events: p.events.length })))
      .toEqual([{ label: 'release now', events: 0 }])
  })

  it('renders title-only diagrams as header furniture (upstream parity)', () => {
    expect(parse(`timeline
      title Empty`).title).toBe('Empty')
  })

  it('reads a bare header as the empty timeline Mermaid 11.16 accepts', () => {
    const d = parse(`timeline`)
    expect({ title: d.title, sections: d.sections }).toEqual({ title: undefined, sections: [] })
  })
})

describe('parseTimelineDiagram – direction (upstream PR #7270 contract)', () => {
  it('`timeline TD` on the header line sets direction TD', () => {
    expect(parse('timeline TD\n  2020 : A').direction).toBe('TD')
  })

  it('`timeline LR` records the explicit horizontal direction', () => {
    expect(parse('timeline LR\n  2020 : A').direction).toBe('LR')
  })

  it('a bare header leaves direction unset (LR default)', () => {
    expect(parse('timeline\n  2020 : A').direction).toBeUndefined()
  })

  it('accepts the direction token case-insensitively (routing already lowercases)', () => {
    expect(parse('timeline td\n  2020 : A').direction).toBe('TD')
  })

  it('rejects unsupported direction-like tokens rather than silently using LR', () => {
    expect(() => parse('timeline TB\n  2020 : A')).toThrow(/Unsupported timeline header suffix "TB"/)
  })
})
