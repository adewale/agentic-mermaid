import { describe, expect, it } from 'bun:test'

import { renderMermaidASCII } from '../ascii/index.ts'
import { maxLineWidth, visualWidth } from '../ascii/multiline-utils.ts'
import { drawText, mkCanvas } from '../ascii/canvas.ts'

describe('ASCII CJK/fullwidth display width', () => {
  it('counts CJK, Hangul, and emoji by terminal column width', () => {
    expect(visualWidth('开始')).toBe(4)
    expect(visualWidth('시작')).toBe(4)
    expect(visualWidth('A🙂B')).toBe(4)
    expect(maxLineWidth('A\n开始')).toBe(4)
  })

  it('keeps East Asian ambiguous-width symbols stable as single-cell glyphs', () => {
    expect(visualWidth('Ω·±×')).toBe(4)
    expect(visualWidth('AΩ🙂Ｂ')).toBe(6)
  })

  it('non-forced text is admitted completely or leaves occupied topology intact', () => {
    for (const text of ['界', '🙂', '👩‍🔬', 'AB', 'A🙂']) {
      const canvas = mkCanvas(2, 0)
      canvas.put(1, 0, '►', { kind: 'marker', role: 'arrow' })
      drawText(canvas, { x: 0, y: 0 }, text)
      expect(canvas.get(0, 0), text).toBe(' ')
      expect(canvas.get(1, 0), text).toBe('►')
    }
  })

  it('sizes unicode node boxes by visual width, not JavaScript string length', () => {
    const output = renderMermaidASCII('graph TD\n  A[开始]')
    const lines = output.split('\n').filter(Boolean)
    const top = (lines.find(line => line.includes('┌')) ?? '').trim()
    const label = (lines.find(line => line.includes('开始')) ?? '').trim()
    // '开始' is 2 JS chars but 4 terminal columns: the box interior is those 4
    // columns plus one padding cell per side, and ┐ lines up with the closing │.
    expect({ top, label }).toEqual({ top: '┌──────┐', label: '│ 开始 │' })
    expect(visualWidth(label)).toBe(visualWidth(top))
  })

  it('keeps CJK target labels visible in connected diagrams', () => {
    const output = renderMermaidASCII('graph LR\n  A[开始] --> B[처리]')
    expect(output).toContain('开始')
    expect(output).toContain('처리')
    expect(output).toContain('►')
  })

  it('preserves complete wide graphemes in custom ASCII shapes', () => {
    const output = renderMermaidASCII('graph TD\n  A([开始])\n  B[[처리]]\n  C[(数据🙂)]')
    expect(output).toContain('开始')
    expect(output).toContain('처리')
    expect(output).toContain('数据🙂')
    expect(output).not.toContain('\x00')
  })

  it('wide flowchart edge labels preserve direction markers in LR and RL projections', () => {
    for (const [direction, marker] of [['LR', '►'], ['RL', '◄']] as const) {
      for (const label of ['界界界界', '🙂🙂🙂🙂']) {
        const output = renderMermaidASCII(`flowchart ${direction}\n  A -- ${label} --> B`, {
          colorMode: 'none', paddingX: 1, paddingY: 1,
        })
        expect(output, `${direction} ${label}`).toContain(label)
        expect(output, `${direction} ${label}`).toContain(marker)
        expect(output).toContain('A')
        expect(output).toContain('B')
      }
    }
  })

  it('centers CJK sequence message labels on the arrow (bug 3.3)', () => {
    // CJK label between two participants — Loop 7 fix uses visualWidth, not
    // .length, so the label centers on terminal columns. Each wide glyph
    // fills two terminal cells with no spacer glyph, so the row reads
    // "你好世界" (see the self-arrow test below). Positions are measured in
    // display columns (visualWidth of the row prefix), not string indices;
    // we check the glyphs sit in order and the label is roughly centered
    // between the two lifelines.
    const output = renderMermaidASCII(`sequenceDiagram
      participant A
      participant B
      A->>B: 你好世界
    `)
    for (const ch of '你好世界') expect(output).toContain(ch)
    const lines = output.split('\n')
    const labelRow = lines.find(l => l.includes('你') && l.includes('世'))!
    expect(labelRow).toBeDefined()
    const col = (index: number) => visualWidth(labelRow.slice(0, index))
    expect(labelRow).toContain('你好世界')
    const pos = ['你', '好', '世', '界'].map(c => col(labelRow.indexOf(c)))
    for (let i = 1; i < pos.length; i++) expect(pos[i]).toBeGreaterThan(pos[i - 1]!)
    // Lifelines │ should sit on either side of the label cluster.
    const leftWall = col(labelRow.indexOf('│'))
    const rightWall = col(labelRow.lastIndexOf('│'))
    expect(leftWall).toBeLessThan(pos[0]!)
    expect(rightWall).toBeGreaterThan(pos[pos.length - 1]!)
    // Center-ish: distance from left wall to first glyph and from last
    // glyph to right wall must be within a couple of cells of each other.
    // Empty cells between each wall and the label (the last glyph is 2 wide).
    const leftSlack = pos[0]! - (leftWall + 1)
    const rightSlack = rightWall - (pos[pos.length - 1]! + 2)
    expect(Math.abs(leftSlack - rightSlack)).toBeLessThanOrEqual(3)
  })

  it('handles FE0F emoji-presentation selector (bug 3.4)', () => {
    // 👍️ — thumbs up + U+FE0F — should be width 2.
    const { visualWidth } = require('../ascii/width.ts') as typeof import('../ascii/width.ts')
    expect(visualWidth('👍️')).toBe(2)
  })

  it('handles FE0E text-presentation selector (bug 3.4)', () => {
    // 👍︎ — thumbs up + U+FE0E — text presentation should be width 1.
    const { visualWidth } = require('../ascii/width.ts') as typeof import('../ascii/width.ts')
    expect(visualWidth('👍︎')).toBe(1)
  })

  it('handles ZWJ emoji sequences (bug 3.4)', () => {
    // 👨‍💻 — man + ZWJ + laptop. With the ZWJ fix this is one display cell-pair
    // (width 2), not two side-by-side emoji (width 4).
    const { visualWidth } = require('../ascii/width.ts') as typeof import('../ascii/width.ts')
    expect(visualWidth('\u{1F468}\u{200D}\u{1F4BB}')).toBe(2)
  })

  it('treats emoji skin-tone modifiers as continuations of one grapheme', () => {
    const { visualWidth } = require('../ascii/width.ts') as typeof import('../ascii/width.ts')
    expect(visualWidth('👍🏽')).toBe(2)
    expect(visualWidth('A👍🏻B')).toBe(4)
    expect(visualWidth('🏽')).toBe(2)
    const output = renderMermaidASCII('flowchart TD\n  A[👍🏽 ready]')
    expect(output).toContain('👍🏽 ready')
    expect(output).not.toContain('\x00')
  })

  it('treats emoji tag characters as continuations of their flag', () => {
    // 🏴󠁧󠁢󠁳󠁣󠁴󠁿 is a black flag, five tag letters and a cancel tag: one emoji,
    // which terminals draw in two cells (a flag, or the black flag alone).
    const { visualWidth } = require('../ascii/width.ts') as typeof import('../ascii/width.ts')
    expect(visualWidth('🏴󠁧󠁢󠁳󠁣󠁴󠁿')).toBe(2)
    expect(visualWidth('Go 🏴󠁧󠁢󠁳󠁣󠁴󠁿 now')).toBe(visualWidth('Go 🎉 now'))
    const rows = renderMermaidASCII('flowchart LR\n  A[Go 🏴󠁧󠁢󠁳󠁣󠁴󠁿 now]').split('\n')
    const plain = renderMermaidASCII('flowchart LR\n  A[Go 🎉 now]').split('\n')
    expect(rows.map(row => visualWidth(row))).toEqual(plain.map(row => visualWidth(row)))
    expect(rows.find(row => row.includes('Go'))!.replace('🏴󠁧󠁢󠁳󠁣󠁴󠁿', '🎉')).toBe(plain.find(row => row.includes('Go'))!)
  })

  it('renders emoji and ambiguous-width labels without corrupting node boxes', () => {
    const output = renderMermaidASCII('graph LR\n  A[Ω·±×] --> B[Deploy 🚀]\n  B --> C[Fullwidth ＡＢ]')
    expect(output).toContain('Ω·±×')
    expect(output).toContain('Deploy 🚀')
    expect(output).toContain('Fullwidth ＡＢ')
    expect(output).not.toContain('\x00')
  })

  it('self-arrow CJK labels reserve continuation cells without emitting spacer glyphs', () => {
    const out = renderMermaidASCII('sequenceDiagram\n  participant A\n  A->>A: 你好世界')
    for (const ch of '你好世界') expect(out).toContain(ch)
    // The wide glyph itself occupies two terminal cells; emitting a literal
    // spacer as the second cell would make each ideograph three cells wide.
    expect(out).toContain('你好世界')
    expect(out).not.toContain('你 好 世 界')
    expect(out).not.toContain('\x00')
  })
})
