/**
 * Tests for multi-line label support via <br> tags.
 *
 * Covers:
 * - Parser: normalization of <br>, <br/>, <br /> to \n
 * - Text metrics: measureMultilineText() for width/height calculation
 * - Layout: estimateNodeSize() with multi-line labels
 * - Renderer: <tspan> generation for node and edge labels
 * - Integration: full SVG output with multi-line labels
 */
import { describe, it, expect } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parseMermaid } from '../parser.ts'
import { renderMultilineText } from '../multiline-utils.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { parseSequenceDiagram } from '../sequence/parser.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { parseErDiagram } from '../er/parser.ts'
import { measureMultilineText, LINE_HEIGHT_RATIO, measureTextWidth } from '../text-metrics.ts'
import { renderMermaidSVGAsync } from '../index.ts'
import { displayText, normalizeBrTags } from '../multiline-utils.ts'
import { writeFlowchartLabelText } from '../flowchart-labels.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

// ============================================================================
// Parser: <br> tag normalization
// ============================================================================

describe('parseMermaid – <br> tag normalization', () => {
  describe('node labels', () => {
    it('normalizes <br> to newline', () => {
      const g = parseMermaid('graph TD\n  A[Line1<br>Line2]')
      expect(g.nodes.get('A')!.label).toBe('Line1\nLine2')
    })

    it('normalizes <br/> to newline', () => {
      const g = parseMermaid('graph TD\n  A[Line1<br/>Line2]')
      expect(g.nodes.get('A')!.label).toBe('Line1\nLine2')
    })

    it('normalizes <br /> (with space) to newline', () => {
      const g = parseMermaid('graph TD\n  A[Line1<br />Line2]')
      expect(g.nodes.get('A')!.label).toBe('Line1\nLine2')
    })

    it('is case-insensitive (<BR>, <Br>, <bR>)', () => {
      const g1 = parseMermaid('graph TD\n  A[Line1<BR>Line2]')
      const g2 = parseMermaid('graph TD\n  B[Line1<Br>Line2]')
      const g3 = parseMermaid('graph TD\n  C[Line1<bR/>Line2]')

      expect(g1.nodes.get('A')!.label).toBe('Line1\nLine2')
      expect(g2.nodes.get('B')!.label).toBe('Line1\nLine2')
      expect(g3.nodes.get('C')!.label).toBe('Line1\nLine2')
    })

    it('handles multiple <br> tags', () => {
      const g = parseMermaid('graph TD\n  A[One<br>Two<br/>Three<br />Four]')
      expect(g.nodes.get('A')!.label).toBe('One\nTwo\nThree\nFour')
    })

    it('handles <br> with various node shapes', () => {
      const g = parseMermaid(`graph TD
        A[Rect<br>Label]
        B(Round<br>Label)
        C{Diamond<br>Label}
        D([Stadium<br>Label])
      `)
      expect(g.nodes.get('A')!.label).toBe('Rect\nLabel')
      expect(g.nodes.get('B')!.label).toBe('Round\nLabel')
      expect(g.nodes.get('C')!.label).toBe('Diamond\nLabel')
      expect(g.nodes.get('D')!.label).toBe('Stadium\nLabel')
    })
  })

  describe('edge labels', () => {
    it('normalizes <br> in edge labels', () => {
      const g = parseMermaid('graph TD\n  A -->|First<br>Second| B')
      expect(g.edges[0]!.label).toBe('First\nSecond')
    })

    it('normalizes <br/> in edge labels', () => {
      const g = parseMermaid('graph TD\n  A -->|Line1<br/>Line2| B')
      expect(g.edges[0]!.label).toBe('Line1\nLine2')
    })
  })

  describe('subgraph labels', () => {
    it('normalizes <br> in subgraph labels (bracket syntax)', () => {
      const g = parseMermaid(`graph TD
        subgraph sg1 [Group<br>Header]
          A[Node]
        end
      `)
      expect(g.subgraphs[0]!.label).toBe('Group\nHeader')
    })

    it('normalizes <br> in subgraph labels (plain syntax)', () => {
      const g = parseMermaid(`graph TD
        subgraph Line1<br>Line2
          A[Node]
        end
      `)
      expect(g.subgraphs[0]!.label).toBe('Line1\nLine2')
    })
  })

  describe('state diagram labels', () => {
    it('normalizes <br> in state alias labels', () => {
      const g = parseMermaid(`stateDiagram-v2
        state "First<br>Second" as s1
        [*] --> s1
      `)
      expect(g.nodes.get('s1')!.label).toBe('First\nSecond')
    })

    it('normalizes <br> in state description labels', () => {
      const g = parseMermaid(`stateDiagram-v2
        s1 : First<br>Second
        [*] --> s1
      `)
      expect(g.nodes.get('s1')!.label).toBe('First\nSecond')
    })

    it('normalizes <br> in transition labels', () => {
      const g = parseMermaid(`stateDiagram-v2
        s1 --> s2 : Event<br>Action
      `)
      expect(g.edges[0]!.label).toBe('Event\nAction')
    })
  })

  describe('sequence diagram labels', () => {
    it('normalizes <br> in participant alias labels', () => {
      const lines = ['sequenceDiagram', 'participant A as First<br>Line', 'A->>A: test']
      const diagram = parseSequenceDiagram(lines)
      expect(diagram.actors[0]!.label).toBe('First\nLine')
    })

    it('normalizes <br> in message labels', () => {
      const lines = ['sequenceDiagram', 'A->>B: Hello<br>World']
      const diagram = parseSequenceDiagram(lines)
      expect(diagram.messages[0]!.label).toBe('Hello\nWorld')
    })

    it('normalizes <br> in note text', () => {
      const lines = ['sequenceDiagram', 'A->>B: Hello', 'Note over A,B: First<br>Second']
      const diagram = parseSequenceDiagram(lines)
      expect(diagram.notes[0]!.text).toBe('First\nSecond')
    })

    it('normalizes <br> in block labels', () => {
      const lines = ['sequenceDiagram', 'A->>B: Hello', 'loop Every<br>30s', 'A->>B: Ping', 'end']
      const diagram = parseSequenceDiagram(lines)
      expect(diagram.blocks[0]!.label).toBe('Every\n30s')
    })

    it('normalizes <br> in divider labels', () => {
      const lines = ['sequenceDiagram', 'A->>B: Hello', 'alt First<br>case', 'A->>B: a', 'else Second<br>case', 'A->>B: b', 'end']
      const diagram = parseSequenceDiagram(lines)
      expect(diagram.blocks[0]!.dividers[0]!.label).toBe('Second\ncase')
    })
  })

  describe('class diagram labels', () => {
    it('normalizes <br> in relationship labels', () => {
      const lines = ['classDiagram', 'A --> B : uses<br>internally']
      const diagram = parseClassDiagram(lines)
      expect(diagram.relationships[0]!.label).toBe('uses\ninternally')
    })

    it('normalizes <br> in fromCardinality labels', () => {
      const lines = ['classDiagram', 'A "one<br>to" --> B']
      const diagram = parseClassDiagram(lines)
      expect(diagram.relationships[0]!.fromCardinality).toBe('one\nto')
    })

    it('normalizes <br> in toCardinality labels', () => {
      const lines = ['classDiagram', 'A --> "many<br>items" B']
      const diagram = parseClassDiagram(lines)
      expect(diagram.relationships[0]!.toCardinality).toBe('many\nitems')
    })
  })

  describe('ER diagram labels', () => {
    it('normalizes <br> in relationship labels', () => {
      const lines = ['erDiagram', 'CUSTOMER ||--o{ ORDER : places<br>orders']
      const diagram = parseErDiagram(lines)
      expect(diagram.relationships[0]!.label).toBe('places\norders')
    })

    it('normalizes <br> in attribute comments', () => {
      const lines = ['erDiagram', 'CUSTOMER {', 'int id PK "primary<br>key"', '}']
      const diagram = parseErDiagram(lines)
      expect(diagram.entities[0]!.attributes[0]!.comment).toBe('primary\nkey')
    })
  })
})

// ============================================================================
// Text metrics: multi-line measurement
// ============================================================================

describe('measureMultilineText', () => {
  const fontSize = 13
  const fontWeight = 500

  it('returns single line metrics for text without newlines', () => {
    const metrics = measureMultilineText('Hello', fontSize, fontWeight)

    expect(metrics.lines).toEqual(['Hello'])
    expect(metrics.lineHeight).toBe(fontSize * LINE_HEIGHT_RATIO)
    expect(metrics.height).toBe(fontSize * LINE_HEIGHT_RATIO)
    expect(metrics.width).toBe(measureTextWidth('Hello', fontSize, fontWeight))
  })

  it('splits text on newlines', () => {
    const metrics = measureMultilineText('Line1\nLine2\nLine3', fontSize, fontWeight)
    expect(metrics.lines).toEqual(['Line1', 'Line2', 'Line3'])
  })

  it('calculates height based on number of lines', () => {
    const lineHeight = fontSize * LINE_HEIGHT_RATIO

    const one = measureMultilineText('One', fontSize, fontWeight)
    const two = measureMultilineText('One\nTwo', fontSize, fontWeight)
    const three = measureMultilineText('One\nTwo\nThree', fontSize, fontWeight)

    expect(one.height).toBeCloseTo(lineHeight, 1)
    expect(two.height).toBeCloseTo(lineHeight * 2, 1)
    expect(three.height).toBeCloseTo(lineHeight * 3, 1)
  })

  it('uses maximum line width for overall width', () => {
    const metrics = measureMultilineText('Short\nMuch Longer Line\nMedium', fontSize, fontWeight)

    const shortWidth = measureTextWidth('Short', fontSize, fontWeight)
    const longWidth = measureTextWidth('Much Longer Line', fontSize, fontWeight)
    const mediumWidth = measureTextWidth('Medium', fontSize, fontWeight)

    expect(metrics.width).toBe(longWidth)
    expect(metrics.width).toBeGreaterThan(shortWidth)
    expect(metrics.width).toBeGreaterThan(mediumWidth)
  })

  it('handles empty lines', () => {
    const metrics = measureMultilineText('Line1\n\nLine3', fontSize, fontWeight)
    expect(metrics.lines).toEqual(['Line1', '', 'Line3'])
    expect(metrics.height).toBeCloseTo(fontSize * LINE_HEIGHT_RATIO * 3, 1)
  })

  it('exports LINE_HEIGHT_RATIO constant', () => {
    expect(LINE_HEIGHT_RATIO).toBe(1.3)
  })
})

// ============================================================================
// Renderer: <tspan> element generation
// ============================================================================

describe('renderMermaidSVGAsync – multi-line labels', () => {
  it('renders single-line node label without tspan', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Single Line]')

    // Should have text element with direct content
    expect(svg).toContain('Single Line</text>')
    // Should NOT have tspan for single line
    expect(svg).not.toMatch(/<tspan[^>]*>Single Line<\/tspan>/)
  })

  it('renders multi-line node label with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Line1<br>Line2]')

    // Should have tspan elements
    expect(svg).toContain('<tspan')
    expect(svg).toContain('>Line1</tspan>')
    expect(svg).toContain('>Line2</tspan>')
  })

  it('renders 3-line node label with 3 tspan elements', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[One<br>Two<br>Three]')

    // Count tspan occurrences
    const tspanMatches = svg.match(/<tspan/g)
    expect(tspanMatches).toHaveLength(3)

    expect(svg).toContain('>One</tspan>')
    expect(svg).toContain('>Two</tspan>')
    expect(svg).toContain('>Three</tspan>')
  })

  it('renders multi-line edge label with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A -->|First<br>Second| B')

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>First</tspan>')
    expect(svg).toContain('>Second</tspan>')
  })

  it('includes x attribute on each tspan for horizontal reset', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Line1<br>Line2]')

    // Each tspan should have an x attribute
    const tspanRegex = /<tspan x="[^"]+"/g
    const matches = svg.match(tspanRegex)
    expect(matches).toHaveLength(2)
  })

  it('includes dy attribute on each tspan for vertical positioning', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Line1<br>Line2]')

    // Each tspan should have a dy attribute
    const tspanRegex = /<tspan[^>]*dy="[^"]+"/g
    const matches = svg.match(tspanRegex)
    expect(matches).toHaveLength(2)
  })

  it('escapes XML characters in multi-line labels', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[First &<br>Second >]')

    expect(svg).toContain('&amp;')
    expect(svg).toContain('&gt;')
    expect(svg).not.toContain('First &</tspan>')
    expect(svg).not.toContain('Second ></tspan>')
  })
})

// ============================================================================
// Integration: layout sizing
// ============================================================================

describe('renderMermaidSVGAsync – multi-line layout sizing', () => {
  it('multi-line node is taller than single-line node', async () => {
    const singleSvg = await renderMermaidSVGAsync('graph TD\n  A[Single]')
    const multiSvg = await renderMermaidSVGAsync('graph TD\n  A[Line1<br>Line2]')

    // Extract node rect heights
    const singleHeight = extractFirstRectHeight(singleSvg)
    const multiHeight = extractFirstRectHeight(multiSvg)

    expect(multiHeight).toBeGreaterThan(singleHeight)
  })

  it('3-line node is taller than 2-line node', async () => {
    const twoLineSvg = await renderMermaidSVGAsync('graph TD\n  A[One<br>Two]')
    const threeLineSvg = await renderMermaidSVGAsync('graph TD\n  A[One<br>Two<br>Three]')

    const twoLineHeight = extractFirstRectHeight(twoLineSvg)
    const threeLineHeight = extractFirstRectHeight(threeLineSvg)

    expect(threeLineHeight).toBeGreaterThan(twoLineHeight)
  })

  it('node width matches longest line', async () => {
    // "Much Longer" is wider than "Short"
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Short<br>Much Longer Line]')
    const width = extractFirstRectWidth(svg)

    // Compare to single-line with long text
    const longSvg = await renderMermaidSVGAsync('graph TD\n  A[Much Longer Line]')
    const longWidth = extractFirstRectWidth(longSvg)

    // Widths should be approximately equal (multi-line uses max line width)
    expect(Math.abs(width - longWidth)).toBeLessThan(5)
  })
})

// ============================================================================
// Integration: sequence diagram multi-line rendering
// ============================================================================

describe('renderMermaidSVGAsync – sequence diagram multi-line', () => {
  it('renders multi-line message labels with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync(`sequenceDiagram
      A->>B: Hello<br>World
    `)

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>Hello</tspan>')
    expect(svg).toContain('>World</tspan>')
  })

  it('renders multi-line actor labels with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync(`sequenceDiagram
      participant A as First<br>Line
      A->>A: test
    `)

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>First</tspan>')
    expect(svg).toContain('>Line</tspan>')
  })

  it('renders multi-line note text with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync(`sequenceDiagram
      A->>B: msg
      Note over A,B: Note<br>Text
    `)

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>Note</tspan>')
    expect(svg).toContain('>Text</tspan>')
  })
})

// ============================================================================
// Integration: class diagram multi-line rendering
// ============================================================================

describe('renderMermaidSVGAsync – class diagram multi-line', () => {
  it('renders multi-line relationship labels with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync(`classDiagram
      A --> B : uses<br>data
    `)

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>uses</tspan>')
    expect(svg).toContain('>data</tspan>')
  })

  it('renders multi-line cardinality with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync(`classDiagram
      A "one<br>to" --> B
    `)

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>one</tspan>')
    expect(svg).toContain('>to</tspan>')
  })
})

// ============================================================================
// Integration: ER diagram multi-line rendering
// ============================================================================

describe('renderMermaidSVGAsync – ER diagram multi-line', () => {
  it('renders multi-line relationship labels with tspan elements', async () => {
    const svg = await renderMermaidSVGAsync(`erDiagram
      CUSTOMER ||--o{ ORDER : places<br>orders
    `)

    expect(svg).toContain('<tspan')
    expect(svg).toContain('>places</tspan>')
    expect(svg).toContain('>orders</tspan>')
  })
})

// ============================================================================
// Edge cases
// ============================================================================

describe('renderMermaidSVGAsync – edge cases', () => {
  it('handles consecutive <br><br> tags (empty lines)', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Line1<br><br>Line3]')
    const tspanMatches = svg.match(/<tspan/g)
    expect(tspanMatches).toHaveLength(3)
  })

  it('handles very long single line with <br>', async () => {
    const longLine = 'VeryLongTextHere'
    const svg = await renderMermaidSVGAsync(`graph TD\n  A[${longLine}<br>Short]`)
    expect(svg).toContain(`>${longLine}</tspan>`)
    expect(svg).toContain('>Short</tspan>')
  })

  it('handles single character lines', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[X<br>Y<br>Z]')
    expect(svg).toContain('>X</tspan>')
    expect(svg).toContain('>Y</tspan>')
    expect(svg).toContain('>Z</tspan>')
  })

  it('handles unicode with <br>', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[日本<br>語]')
    expect(svg).toContain('>日本</tspan>')
    expect(svg).toContain('>語</tspan>')
  })

  it('handles many lines (5+)', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[1<br>2<br>3<br>4<br>5<br>6]')
    const tspanMatches = svg.match(/<tspan/g)
    expect(tspanMatches).toHaveLength(6)
  })

  it('handles mixed single-line and multi-line nodes', async () => {
    const svg = await renderMermaidSVGAsync(`graph TD
      A[Single] --> B[Multi<br>Line]
      B --> C[Also Single]
    `)
    expect(svg).toContain('>Single</text>')
    expect(svg).toContain('>Multi</tspan>')
    expect(svg).toContain('>Also Single</text>')
  })
})

// ============================================================================
// Subgraph multi-line
// ============================================================================

describe('renderMermaidSVGAsync – subgraph multi-line', () => {
  it('renders multi-line group headers with tspan', async () => {
    const svg = await renderMermaidSVGAsync(`graph TD
      subgraph sg [Group<br>Header]
        A[Node]
      end
    `)
    expect(svg).toContain('>Group</tspan>')
    expect(svg).toContain('>Header</tspan>')
  })
})

// ============================================================================
// All flowchart shapes with multi-line
// ============================================================================

describe('renderMermaidSVGAsync – all flowchart shapes with multi-line', () => {
  const shapes: [string, string][] = [
    ['rectangle', 'A[Line1<br>Line2]'],
    ['rounded', 'A(Line1<br>Line2)'],
    ['diamond', 'A{Line1<br>Line2}'],
    ['stadium', 'A([Line1<br>Line2])'],
    ['circle', 'A((Line1<br>Line2))'],
    ['subroutine', 'A[[Line1<br>Line2]]'],
    ['double-circle', 'A(((Line1<br>Line2)))'],
    ['hexagon', 'A{{Line1<br>Line2}}'],
    ['cylinder', 'A[(Line1<br>Line2)]'],
    ['flag', 'A>Line1<br>Line2]'],
    ['trapezoid', 'A[/Line1<br>Line2\\]'],
    ['inv-trapezoid', 'A[\\Line1<br>Line2/]'],
  ]

  shapes.forEach(([name, syntax]) => {
    it(`renders multi-line in ${name} shape`, async () => {
      const svg = await renderMermaidSVGAsync(`graph TD\n  ${syntax}`)
      expect(svg).toContain('<tspan')
      expect(svg).toContain('>Line1</tspan>')
      expect(svg).toContain('>Line2</tspan>')
    })
  })
})

// ============================================================================
// Inline formatting: <b>, <i>, <u>, <s> → SVG tspan attributes
// ============================================================================

describe('renderMermaidSVGAsync – inline formatting', () => {
  it('renders <b> as font-weight="bold"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <b>bold</b> text]')
    expect(svg).toContain('font-weight="bold"')
    expect(svg).toContain('>bold</tspan>')
  })

  it('renders <strong> as font-weight="bold"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <strong>bold</strong>]')
    expect(svg).toContain('font-weight="bold"')
  })

  it('renders <i> as font-style="italic"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <i>italic</i> text]')
    expect(svg).toContain('font-style="italic"')
    expect(svg).toContain('>italic</tspan>')
  })

  it('renders <em> as font-style="italic"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <em>italic</em>]')
    expect(svg).toContain('font-style="italic"')
  })

  it('renders <u> as text-decoration="underline"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <u>underline</u> text]')
    expect(svg).toContain('text-decoration="underline"')
    expect(svg).toContain('>underline</tspan>')
  })

  it('renders <s> as text-decoration="line-through"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <s>strike</s> text]')
    expect(svg).toContain('text-decoration="line-through"')
    expect(svg).toContain('>strike</tspan>')
  })

  it('renders <del> as text-decoration="line-through"', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Hello <del>deleted</del>]')
    expect(svg).toContain('text-decoration="line-through"')
  })

  it('renders nested <b><i> with both attributes', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[<b><i>bold italic</i></b>]')
    expect(svg).toContain('font-weight="bold"')
    expect(svg).toContain('font-style="italic"')
    expect(svg).toContain('>bold italic</tspan>')
  })

  it('renders formatting combined with <br> multiline', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Line1<br><b>Bold Line2</b>]')
    expect(svg).toContain('font-weight="bold"')
    expect(svg).toContain('>Bold Line2</tspan>')
  })

  it('does not include raw tag text in rendered text', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[<b>bold</b>]')
    // Tags should not appear as escaped text content inside <text> elements
    expect(svg).toMatch(/<tspan\b[^>]*\bfont-weight="bold"[^>]*>bold<\/tspan>/)
    expect(svg).not.toMatch(/<text[^>]*>&lt;b&gt;/)
  })

  it('renders plain text without formatting tspan wrappers', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A[Plain text]')
    // Should not have bold/italic formatting tspans (font-weight="500" on the text element is fine)
    expect(svg).not.toContain('font-weight="bold"')
    expect(svg).not.toContain('font-style="italic"')
    expect(svg).not.toContain('text-decoration=')
  })
})

// ============================================================================
// Blanks around a break: source spacing, not text that ends or starts a line
// ============================================================================

describe('the blanks written around a <br> are not drawn', () => {
  const c4 = officialDiagrams().find(d => d.id === 'official/c4:c4.md#0')!.source
  // [context, source, a line that ends at the break, the line after it]
  const CASES: ReadonlyArray<readonly [string, string, string, string]> = [
    ['official C4 person description', c4, 'A customer of the bank,', 'with personal bank accounts.'],
    ['flowchart node', 'flowchart LR\n  A[Hello <br> World] --> B', 'Hello', 'World'],
    ['flowchart edge', 'flowchart LR\n  A -->|Hello  <br/>  World| B', 'Hello', 'World'],
    ['state description', 'stateDiagram-v2\n  s1 : Hello <br> World', 'Hello', 'World'],
    ['sequence message', 'sequenceDiagram\n  A->>B: Hello <br/> World', 'Hello', 'World'],
    ['Gantt section title', 'gantt\n  dateFormat YYYY-MM-DD\n  section Hello <br/> World\n    t :a1, 2024-01-01, 1d', 'Hello', 'World'],
  ]
  it.each(CASES)('%s', async (context, source, before, after) => {
    const svg = await renderMermaidSVGAsync(source)
    // Every drawn line: each <tspan>, or a <text> without tspans.
    const lines = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].flatMap(text => {
      const spans = [...text[1]!.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map(span => span[1]!)
      return spans.length > 0 ? spans : [text[1]!]
    }).filter(line => line.includes(before.split(' ')[0]!) || line.includes(after.split(' ')[0]!))
    expect({ context, lines }).toEqual({ context, lines: expect.arrayContaining([before, after]) })
  })

  it('keeps an entity-coded blank beside a break, through the flowchart writer', () => {
    for (const [written, label] of [['a#32;<br>b', 'a \nb'], ['a<br>#32;b', 'a\n b']] as const) {
      expect(parseMermaid(`graph TD\n  A[${written}]`).nodes.get('A')!.label).toBe(label)
      expect(writeFlowchartLabelText(label)).toBe(written)
    }
  })
})

// ============================================================================
// Tag stripping: unsupported tags removed, formatting tags preserved
// ============================================================================

describe('normalizeBrTags – tag handling', () => {
  it('strips <sub> tags', () => {
    expect(normalizeBrTags('H<sub>2</sub>O')).toBe('H2O')
  })

  it('strips <sup> tags', () => {
    expect(normalizeBrTags('x<sup>2</sup>')).toBe('x2')
  })

  it('strips <small> tags', () => {
    expect(normalizeBrTags('big <small>small</small>')).toBe('big small')
  })

  it('strips <mark> tags', () => {
    expect(normalizeBrTags('some <mark>highlighted</mark> text')).toBe('some highlighted text')
  })

  it('preserves <b> tags for rendering', () => {
    expect(normalizeBrTags('Hello <b>bold</b>')).toContain('<b>')
  })

  it('preserves <i> tags for rendering', () => {
    expect(normalizeBrTags('Hello <i>italic</i>')).toContain('<i>')
  })

  it('preserves <u> tags for rendering', () => {
    expect(normalizeBrTags('Hello <u>under</u>')).toContain('<u>')
  })

  it('preserves <s> tags for rendering', () => {
    expect(normalizeBrTags('Hello <s>strike</s>')).toContain('<s>')
  })
})

describe('displayText', () => {
  it('strips all formatting tags', () => {
    expect(displayText('<b>bold</b> and <i>italic</i>')).toBe('bold and italic')
  })

  it('strips <strong> and <em>', () => {
    expect(displayText('<strong>bold</strong> <em>italic</em>')).toBe('bold italic')
  })

  it('strips <u>, <s>, <del>', () => {
    expect(displayText('<u>under</u> <s>strike</s> <del>del</del>')).toBe('under strike del')
  })

  it('handles nested tags', () => {
    expect(displayText('<b><i>nested</i></b>')).toBe('nested')
  })

  it('returns plain text unchanged', () => {
    expect(displayText('no tags here')).toBe('no tags here')
  })
})

// ============================================================================
// Text metrics: formatting tags excluded, styled run weights included
// ============================================================================

describe('measureMultilineText – formatting tag exclusion', () => {
  const fontSize = 13
  const fontWeight = 500

  it('excludes tag glyphs but accounts for a bold run\'s heavier metrics', () => {
    const bold = measureMultilineText('<b>bold</b>', fontSize, fontWeight)
    const plain = measureMultilineText('bold', fontSize, fontWeight)
    expect(bold.width).toBeGreaterThan(plain.width)
    expect(bold.width).toBe(measureTextWidth('bold', fontSize, 700))
  })

  it('italic tags do not change advance width, including inside bold', () => {
    const boldItalic = measureMultilineText('<b><i>text</i></b>', fontSize, fontWeight)
    const bold = measureMultilineText('<b>text</b>', fontSize, fontWeight)
    const italic = measureMultilineText('<i>text</i>', fontSize, fontWeight)
    const plain = measureMultilineText('text', fontSize, fontWeight)
    expect(boldItalic.width).toBe(bold.width)
    expect(italic.width).toBe(plain.width)
  })
})

// ============================================================================
// HTML entity decoding — prevents double-escaping in SVG output
// ============================================================================

describe('renderMermaidSVGAsync – HTML entity decoding', () => {
  it('decodes &lt; and &gt; in node labels (prevents double-escaping)', async () => {
    // Input has pre-encoded entities (as delivered by react-markdown + rehype-raw)
    const svg = await renderMermaidSVGAsync('graph LR\n  A[AsyncGenerator&lt;AgentEvent&gt;]')

    // SVG should contain single-encoded &lt; (correct XML), NOT double-encoded &amp;lt;
    expect(svg).toContain('AsyncGenerator&lt;AgentEvent&gt;')
    expect(svg).not.toContain('&amp;lt;')
    expect(svg).not.toContain('&amp;gt;')
  })

  it('decodes &amp; in node labels', async () => {
    const svg = await renderMermaidSVGAsync('graph LR\n  A[Tom &amp; Jerry]')

    expect(svg).toContain('Tom &amp; Jerry')
    expect(svg).not.toContain('&amp;amp;')
  })

  it('decodes numeric entity references (decimal)', async () => {
    // &#60; = <, &#62; = >
    const svg = await renderMermaidSVGAsync('graph LR\n  A[List&#60;Item&#62;]')

    expect(svg).toContain('List&lt;Item&gt;')
    expect(svg).not.toContain('&#60;')
    expect(svg).not.toContain('&#62;')
  })

  it('decodes numeric entity references (hex)', async () => {
    // &#x3C; = <, &#x3E; = >
    const svg = await renderMermaidSVGAsync('graph LR\n  A[Map&#x3C;K, V&#x3E;]')

    expect(svg).toContain('Map&lt;K, V&gt;')
    expect(svg).not.toContain('&#x3C;')
    expect(svg).not.toContain('&#x3E;')
  })

  it('decodes entities in edge labels', async () => {
    const svg = await renderMermaidSVGAsync('graph LR\n  A -->|returns &lt;T&gt;| B')

    expect(svg).toContain('returns &lt;T&gt;')
    expect(svg).not.toContain('&amp;lt;')
  })

  it('escapes class diagram ~T~ generics exactly once', async () => {
    const svg = await renderMermaidSVGAsync(`classDiagram
      class MyService~T~
      MyService --> Handler : uses
    `)

    // Class parser converts ~T~ to <T> in the label, then escapeXml encodes it
    expect(svg).toContain('MyService&lt;T&gt;')
  })

  it('handles raw angle brackets the same as decoded entities', async () => {
    // Raw < and decoded &lt; should produce identical SVG output
    const svgRaw = await renderMermaidSVGAsync('graph LR\n  A[List<Item>]')
    const svgEncoded = await renderMermaidSVGAsync('graph LR\n  A[List&lt;Item&gt;]')

    expect(svgRaw).toBe(svgEncoded)
    // ...and that output carries the single-encoded entity
    expect(svgRaw).toContain('List&lt;Item&gt;')
  })
})

// ============================================================================
// Markdown formatting: **bold**, *italic*, ~~strike~~ → HTML tags
// ============================================================================

describe('normalizeBrTags – markdown formatting', () => {
  it('converts **bold** to <b>bold</b>', () => {
    expect(normalizeBrTags('Hello **World**')).toBe('Hello <b>World</b>')
  })

  it('converts *italic* to <i>italic</i>', () => {
    expect(normalizeBrTags('Hello *World*')).toBe('Hello <i>World</i>')
  })

  it('converts ~~strikethrough~~ to <s>strikethrough</s>', () => {
    expect(normalizeBrTags('Hello ~~World~~')).toBe('Hello <s>World</s>')
  })

  it('handles bold and italic together', () => {
    expect(normalizeBrTags('**bold** and *italic*')).toBe('<b>bold</b> and <i>italic</i>')
  })

  it('does not match single * surrounded by spaces (multiplication)', () => {
    expect(normalizeBrTags('a * b * c')).toBe('a * b * c')
  })

  it('handles ***bold italic*** (bold outer, italic inner)', () => {
    const result = normalizeBrTags('***text***')
    // ** matches first → <b>*text</b>, then * italic wraps across tag boundary
    // Functionally correct: parseInlineFormatting() uses boolean state, not tag nesting
    expect(result).toBe('<b><i>text</b></i>')
  })

  it('handles multiple bold segments', () => {
    expect(normalizeBrTags('**one** and **two**')).toBe('<b>one</b> and <b>two</b>')
  })

  it('handles bold with <br> multiline', () => {
    expect(normalizeBrTags('Line1<br>**Bold Line2**')).toBe('Line1\n<b>Bold Line2</b>')
  })

  it('preserves existing HTML <b> tags alongside markdown', () => {
    expect(normalizeBrTags('<b>html</b> and **md**')).toBe('<b>html</b> and <b>md</b>')
  })

  it('does not affect text without markdown formatting', () => {
    expect(normalizeBrTags('plain text')).toBe('plain text')
  })
})

// Upstream formats `**`, `*` and `~~` only inside a flowchart markdown string
// ("`…`", flowchart-markdown-strings.test.ts); a plain label keeps them.
describe('renderMermaidSVGAsync – markdown markers in plain flowchart labels', () => {
  const STYLED = /font-weight="bold"|font-style="italic"|text-decoration="line-through"/

  for (const marked of ['**bold**', '*italic*', '~~strike~~']) {
    it(`keeps ${marked} literal in a node label`, async () => {
      const svg = await renderMermaidSVGAsync(`graph TD\n  A[Hello ${marked} text]`)
      expect(svg).toContain(`>Hello ${marked} text</text>`)
      expect(svg).not.toMatch(STYLED)
    })
  }

  it('keeps **bold** literal in an edge label', async () => {
    const svg = await renderMermaidSVGAsync('graph TD\n  A -->|**important**| B')
    expect(svg).toContain('>**important**</text>')
    expect(svg).not.toMatch(STYLED)
  })
})

// ============================================================================
// Helper functions
// ============================================================================

function extractFirstRectHeight(svg: string): number {
  const match = svg.match(/<rect[^>]*height="(\d+(?:\.\d+)?)"/)
  if (!match) throw new Error('Expected a rendered rectangle with positive height')
  const value = Number(match[1])
  expect(Number.isFinite(value) && value > 0).toBe(true)
  return value
}

function extractFirstRectWidth(svg: string): number {
  const match = svg.match(/<rect[^>]*width="(\d+(?:\.\d+)?)"/)
  if (!match) throw new Error('Expected a rendered rectangle with positive width')
  const value = Number(match[1])
  expect(Number.isFinite(value) && value > 0).toBe(true)
  return value
}

// Properties over random multi-line labels. The metrics are a pure function of
// the lines, so they have exact invariants (height is line-count × line-height)
// and metamorphic ones (adding a line adds exactly one line-height and never
// shrinks the width).
describe('measureMultilineText – properties over random labels', () => {
  const lineArb = fc.array(fc.constantFrom(...'abcDEF 123,.!()'.split('')), { maxLength: 24 }).map(cs => cs.join(''))
  const labelArb = fc.array(lineArb, { minLength: 1, maxLength: 8 }).map(ls => ls.join('\n'))
  const fontSizeArb = fc.integer({ min: 8, max: 40 })
  const fontWeightArb = fc.constantFrom(400, 600, 700)

  it('height is exactly line-count × line-height; width is the widest line; all finite', () => {
    fc.assert(
      fc.property(labelArb, fontSizeArb, fontWeightArb, (text, fontSize, fontWeight) => {
        const m = measureMultilineText(text, fontSize, fontWeight)
        const lines = text.split('\n')
        if (m.lines.length !== lines.length) return false
        if (m.lineHeight !== fontSize * LINE_HEIGHT_RATIO) return false
        if (m.height !== lines.length * m.lineHeight) return false
        const widest = Math.max(...lines.map(l => measureTextWidth(displayText(l), fontSize, fontWeight)))
        if (m.width !== widest) return false
        return Number.isFinite(m.width) && Number.isFinite(m.height) && m.width >= 0 && m.height >= 0
      }),
      fcParameters({ numRuns: 400 }),
    )
  })

  it('adding a line adds exactly one line-height and never shrinks the width', () => {
    fc.assert(
      fc.property(labelArb, lineArb, fontSizeArb, fontWeightArb, (text, extra, fontSize, fontWeight) => {
        const before = measureMultilineText(text, fontSize, fontWeight)
        const after = measureMultilineText(`${text}\n${extra}`, fontSize, fontWeight)
        if (Math.abs(after.height - before.height - fontSize * LINE_HEIGHT_RATIO) > 1e-6) return false
        return after.width >= before.width - 1e-6
      }),
      fcParameters({ numRuns: 400 }),
    )
  })
})

describe('prepared text anchor', () => {
  // The writer reads the anchor from its own attribute string. An attribute
  // whose name merely ends in text-anchor (data-text-anchor) is not the
  // anchor, so it must not move the prepared fragments.
  it('shares one prepared payload and observer walk across backend and final root attributes', () => {
    for (const text of ['Read', '<b>Read</b>\nRetained line', '界 é', ' var(--_text)  url(#bm-shadow) ']) {
      const block = preparePixelText(text, { fontSize: 14, fontWeight: 400, letterSpacing: 1 })
      const backendAttrs = 'text-anchor="middle" fill="var(--_text)"', finalAttrs = 'text-anchor="middle" fill="#123456"'
      const expectedEvents: unknown[] = [], events: unknown[] = []
      const expected = renderMultilineText(block, -0, 50.1234567890123, 14, finalAttrs, .35, false, value => { expectedEvents.push(value) })
      let backend = '', calls = 0
      const actual = renderMultilineText(block, -0, 50.1234567890123, 14, finalAttrs, .35, false, value => { events.push(value) }, undefined,
        (before, automatic, after) => { calls++; backend = before + backendAttrs + automatic + after })
      expect(actual).toBe(expected)
      expect(backend).toBe(renderMultilineText(block, -0, 50.1234567890123, 14, backendAttrs))
      expect(events).toEqual(expectedEvents)
      expect(calls).toBe(1)
    }
  })
  it('reads text-anchor only from the attribute of that name', () => {
    const block = preparePixelText('Wide label', { fontSize: 14, fontWeight: 400, letterSpacing: 1 })
    const plain = renderMultilineText(block, 100, 50, 14, 'text-anchor="middle"')
    for (const decoy of ['data-text-anchor="end" text-anchor="middle"', 'x-text-anchor="start" text-anchor="middle"']) {
      expect(renderMultilineText(block, 100, 50, 14, decoy).replace(/ (?:data|x)-text-anchor="[^"]*"/, '')).toBe(plain)
    }
  })
})
