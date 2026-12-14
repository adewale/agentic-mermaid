import { describe, expect, test } from 'bun:test'
import { renderMermaidASCII } from '../ascii/index.ts'
import { visualWidth } from '../ascii/width.ts'

const BASIC = 'sankey-beta\n  Coal,Electricity,127.93\n  Gas,Electricity,80\n  Electricity,Homes,120\n  Electricity,Industry,87.93'

describe('sankey ASCII renderer', () => {
  test('unicode charset renders a grouped flow list with branch glyphs and bars', () => {
    const out = renderMermaidASCII(BASIC)
    expect(out).toContain('Coal  127.93')
    expect(out).toContain('└─► Electricity')
    expect(out).toContain('├─► Homes')
    expect(out).toContain('█')
  })

  test('ascii charset uses pure-ASCII glyphs', () => {
    const out = renderMermaidASCII(BASIC, { useAscii: true })
    expect(out).toContain('`-> Electricity')
    expect(out).toContain('#')
    expect(out).not.toMatch(/[█├└─►│]/)
  })

  test.each([['Unicode', false], ['ASCII', true]] as const)('%s node totals and individual link weights retain their own order', (_charset, useAscii) => {
    const source = '---\nconfig:\n  sankey:\n    prefix: "€"\n    suffix: "M"\n---\nsankey-beta\nA,B,10\nB,C,5\nA,C,2\nA,B,1\nD,A,3\nA,Zero,0'
    const sections = renderMermaidASCII(source, { useAscii, colorMode: 'none' }).split('\n\n').map(section => section.split('\n'))

    // A sends more than it receives, B receives more than it sends, and C
    // receives two flows. Each node appears in first-appearance order.
    expect(sections.map(([header]) => header)).toEqual(['A  €13M', 'B  €11M', 'C  €7M', 'D  €3M', 'Zero  €0M'])
    // The indented branches still carry authored weights, including separate
    // occurrences of A -> B and the zero-weight link.
    expect(sections.map(lines => lines.slice(1).map(line => line.trim().split(/\s+/).slice(1, 3)))).toEqual([
      [['B', '€10M'], ['C', '€2M'], ['B', '€1M'], ['Zero', '€0M']],
      [['C', '€5M']], [], [['A', '€3M']], [],
    ])
  })

  test('bar lengths are proportional to link values', () => {
    const out = renderMermaidASCII('sankey-beta\n  A,B,100\n  A,C,25')
    const bar = (line: string) => (line.match(/█+/)?.[0] ?? '').length
    const lines = out.split('\n')
    const b = bar(lines.find(l => l.includes('B'))!)
    const c = bar(lines.find(l => l.includes('C'))!)
    expect(b).toBe(20)
    expect(c).toBe(5)
  })

  test('showValues: false hides the numeric columns but keeps bars', () => {
    const out = renderMermaidASCII(`---\nconfig:\n  sankey:\n    showValues: false\n---\n${BASIC}`)
    expect(out).not.toMatch(/\d/)
    expect(out).toContain('Homes')
    expect(out).toContain('█')
  })

  test('reports an unrepresentable node total only when the terminal needs to display it', () => {
    for (const rows of ['A,S,1e308\nB,S,1e308', 'S,A,1e308\nS,B,1e308']) {
      const source = `sankey-beta\n${rows}`
      expect(() => renderMermaidASCII(source)).toThrow('Sankey node "S" has a total outside the finite number range')
      const hidden = renderMermaidASCII(`%%{init: {"sankey": {"showValues": false}}}%%\n${source}`)
      expect(hidden.match(/█+/g)).toHaveLength(2)
    }
    expect(renderMermaidASCII('sankey-beta\nA,S,8e307\nB,S,8e307')).toContain('S  1.6e+308')
  })

  test('prefix/suffix format the value columns', () => {
    const out = renderMermaidASCII(`---\nconfig:\n  sankey:\n    prefix: "€"\n    suffix: "M"\n---\n${BASIC}`)
    expect(out).toContain('€127.93M')
  })

  test('frontmatter title leads the output', () => {
    const out = renderMermaidASCII(`---\ntitle: Energy\n---\n${BASIC}`)
    expect(out.split('\n')[0]).toBe('Energy')
  })

  test('long target labels wrap under a targetWidth budget with rail continuations', () => {
    const source = 'sankey-beta\n  A very descriptive sankey source label,A very descriptive sankey target label with several words,42\n  A very descriptive sankey source label,Second target,7'
    const out = renderMermaidASCII(source, { targetWidth: 60 })
    for (const line of out.split('\n')) {
      expect(visualWidth(line)).toBeLessThanOrEqual(60)
    }
    expect(out.split('\n\n')[1]?.replaceAll('\n', ' ')).toBe('A very descriptive sankey target label with several words  42')
    expect(out).toContain('│')
  })

  test('deterministic across repeated renders', () => {
    const first = renderMermaidASCII(BASIC)
    expect(renderMermaidASCII(BASIC)).toBe(first)
  })
})
