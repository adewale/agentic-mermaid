/**
 * Layout tests for timeline diagrams — verify spacing, bounds, and section framing.
 */
import { describe, it, expect } from 'bun:test'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseTimelineDiagram } from '../timeline/parser.ts'
import { layoutTimelineDiagram } from '../timeline/layout.ts'

function layout(source: string) {
  const lines = normalizeMermaidSource(source).lines
  return layoutTimelineDiagram(parseTimelineDiagram(lines))
}

describe('timeline layout', () => {
  it('measures formatting-looking Timeline tags as visible literal glyphs', () => {
    const literal = layout('timeline\n  2024 : AAAA<b>BBBBBBBBBB').sections[0]!.periods[0]!.events[0]!
    const withoutTags = layout('timeline\n  2024 : AAAABBBBBBBBBB').sections[0]!.periods[0]!.events[0]!
    expect(literal.text).toBe('AAAA<b>BBBBBBBBBB')
    expect(literal.width).toBeGreaterThan(withoutTags.width)
  })

  it('measures many semantic line breaks without an argument-spread stack overflow', () => {
    const title = `A${'\n'.repeat(1_000_000)}`
    const positioned = layoutTimelineDiagram({ title, sections: [] })
    expect(positioned.title?.text.startsWith('A\n')).toBe(true)
    expect(positioned.title?.text.endsWith('\n')).toBe(true)
  })

  it('extends the rail beyond a single period marker and keeps the event below it', () => {
    const diagram = layout(`timeline
      2024 : Launch`)
    const section = diagram.sections[0]!
    const period = section.periods[0]!
    const event = period.events[0]!

    expect(diagram.rail.x1).toBeLessThan(period.centerX)
    expect(diagram.rail.x2).toBeGreaterThan(period.centerX)
    expect(period.pillX + period.pillWidth / 2).toBe(period.centerX)
    expect(period.stem.y2).toBeLessThan(event.y)
    expect(event.y + event.height).toBeLessThanOrEqual(section.y + section.height)
  })

  it('keeps period columns in order without overlapping event cards', () => {
    const diagram = layout(`timeline
      2022 : Alpha
      2023 : Beta release
      2024 : General availability`)
    const periods = diagram.sections[0]!.periods

    expect(periods).toHaveLength(3)
    expect(periods[0]!.centerX).toBeLessThan(periods[1]!.centerX)
    expect(periods[1]!.centerX).toBeLessThan(periods[2]!.centerX)

    const firstEvent = periods[0]!.events[0]!
    const secondEvent = periods[1]!.events[0]!
    const thirdEvent = periods[2]!.events[0]!

    expect(firstEvent.x + firstEvent.width).toBeLessThan(secondEvent.x)
    expect(secondEvent.x + secondEvent.width).toBeLessThan(thirdEvent.x)
  })

  it('adds framed section bounds and header space for named sections', () => {
    const diagram = layout(`timeline
      title Delivery plan
      section Foundation
      2023 : Prototype
      section Launch
      2024 : GA`)
    const firstSection = diagram.sections[0]!
    const secondSection = diagram.sections[1]!

    expect(firstSection.framed).toBe(true)
    expect(firstSection.headerHeight).toBeGreaterThan(0)
    expect(secondSection.headerHeight).toBeGreaterThan(0)
    expect(firstSection.x + firstSection.width).toBeLessThan(secondSection.x)
    expect(firstSection.periods[0]!.centerX).toBeGreaterThan(firstSection.x)
    expect(firstSection.periods[0]!.centerX).toBeLessThan(firstSection.x + firstSection.width)
    expect(secondSection.periods[0]!.centerX).toBeGreaterThan(secondSection.x)
    expect(secondSection.periods[0]!.centerX).toBeLessThan(secondSection.x + secondSection.width)
    expect(diagram.title!.y).toBeLessThan(firstSection.y + firstSection.headerHeight)
  })

  it('wraps long labels instead of letting a single event force unbounded width', () => {
    const diagram = layout(`timeline
      2024 : This is a deliberately long event label that should wrap onto multiple lines in the positioned timeline output`)
    const period = diagram.sections[0]!.periods[0]!
    const event = period.events[0]!

    expect(period.label).toBe('2024')
    expect(event.text).toContain('\n')
    expect(event.width).toBeLessThan(220)
  })

  // A word wider than its wrap width (a URL, a Markdown link) stays whole on
  // one line and widens its box; the other words still wrap at spaces.
  it('keeps a word wider than its wrap width whole in every wrapped label', () => {
    const url = 'www.example.com/a/very/long/path/to/some/resource/index.html'
    const label = `see ${url} for details`
    const diagram = layout(`timeline\n  title ${label}\n  section ${label}\n    ${label} : ${label}`)
    const section = diagram.sections[0]!, period = section.periods[0]!, event = period.events[0]!
    for (const [role, text] of [['title', diagram.title!.text], ['section', section.label!], ['period', period.label], ['event', event.text]] as const) {
      const lines = text.split('\n')
      expect(lines, role).toContain(url)
      expect(lines.length, role).toBeGreaterThan(1)
      expect(lines.join(' ').split(/\s+/), role).toEqual(label.split(' '))
    }
    expect(period.pillWidth).toBeGreaterThan(period.block!.width)
    expect(event.width).toBeGreaterThan(event.block!.width)
    expect(section.width).toBeGreaterThan(section.block!.width)
  })

  it('carries accessibility metadata through layout for the renderer', () => {
    const diagram = layout(`timeline
      accTitle: Accessible roadmap
      accDescr: Public milestones
      2024 : Launch`)

    expect(diagram.accessibilityTitle).toBe('Accessible roadmap')
    expect(diagram.accessibilityDescription).toBe('Public milestones')
  })
})
