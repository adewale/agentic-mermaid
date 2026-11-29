import { expect, test } from 'bun:test'
import { parseRailroad } from '../index.ts'
import type { RailroadNotation as Notation, RailroadNode } from '../index.ts'
import { MermaidSyntaxError } from '../shared/syntax-error.ts'
import { DIAGRAM_WORK_LIMITS, DiagramWorkLimitError } from '../shared/diagram-limits.ts'
import { withParserObservation, type ParserObservation } from '../shared/parser-observation.ts'

const fragments: Array<{
  notation: Notation
  header: string
  source: string
  definition: RailroadNode
  malformed: string
  feature: string
  featureDefinition: RailroadNode
}> = [
  { notation: 'railroad', header: 'railroad-beta', source: 'rule = terminal("a") ;', definition: { type: 'terminal', value: 'a' }, malformed: 'rule = terminal("a" ;', feature: 'rule = special("any text");', featureDefinition: { type: 'special', text: 'any text' } },
  { notation: 'ebnf', header: 'railroad-ebnf-beta', source: 'rule = "a" ;', definition: { type: 'terminal', value: 'a' }, malformed: 'rule = ["a" ;', feature: 'rule = "a" - excluded;', featureDefinition: { type: 'exception', base: { type: 'terminal', value: 'a' }, except: { type: 'nonterminal', name: 'excluded' } } },
  { notation: 'abnf', header: 'railroad-abnf-beta', source: 'rule = "a" ;', definition: { type: 'terminal', value: 'a' }, malformed: 'rule = ("a" ;', feature: 'rule = %x41.42;', featureDefinition: { type: 'terminal', value: '%x41.42', literalKind: 'abnf-numeric' } },
  { notation: 'peg', header: 'railroad-peg-beta', source: 'rule <- "a" ;', definition: { type: 'terminal', value: 'a' }, malformed: 'rule <- ("a" ;', feature: 'rule <- &"a";', featureDefinition: { type: 'predicate', operator: '&', element: { type: 'terminal', value: 'a' } } },
]

test.each(fragments)('strict Railroad $notation accepts exact fragments only with explicit notation', ({ notation, header, source, definition }) => {
  const exact = `\n        ${source}\n      `
  expect(parseRailroad(exact, notation)).toEqual({ kind: 'railroad', notation, rules: [{ name: 'rule', definition }] })
  expect(() => parseRailroad(exact)).toThrow(MermaidSyntaxError)
  try {
    parseRailroad(exact)
    throw new Error('Expected missing-header refusal')
  } catch (error) {
    expect(error).toMatchObject({ diagramType: 'railroad', message: expect.stringContaining('header') })
  }
  expect(parseRailroad(`${header}\n${source}`)).toEqual(parseRailroad(exact, notation))
  expect(parseRailroad(`${header}\n${source}`, notation)).toEqual(parseRailroad(exact, notation))
})

test.each(fragments)('strict Railroad $notation selects the visible native header after hidden wrappers', ({ notation, header, source, definition }) => {
  const misleading = notation === 'peg' ? 'railroad-beta' : 'railroad-peg-beta'
  const dialectComment = notation === 'railroad' ? `/*\n${misleading}\n*/\n` : notation === 'ebnf' ? `(*\n${misleading}\n*)\n` : notation === 'abnf' ? `; ${misleading}\n` : `# ${misleading}\n`
  for (const prefix of [`---\ncaption: |\n  ${misleading}\n---\n%% misleading header: ${misleading}\n`, dialectComment]) {
    const exact = prefix + header + '\n' + source
    const events: ParserObservation[] = []
    const body = withParserObservation('railroad', event => events.push(event), () => parseRailroad(exact))
    expect(body).toEqual({ kind: 'railroad', notation, rules: [{ name: 'rule', definition }] })
    expect(body).toEqual(parseRailroad(exact, notation))
    expect(events.find(event => event.unit === 'statement')).toEqual({
      family: 'railroad', unit: 'statement', kind: 'rule', text: source,
      source: { offset: exact.indexOf(source), endOffset: exact.length, unit: 'physical' },
    })
  }
})

test.each(fragments)('strict Railroad $notation selects the requested native expression grammar', ({ notation, feature, featureDefinition }) => {
  expect(parseRailroad(feature, notation).rules).toEqual([{ name: 'rule', definition: featureDefinition }])
})

test.each(fragments)('strict Railroad $notation retains native errors and original coordinates', ({ notation, header, malformed }) => {
  const source = `\n${malformed}\n`
  try {
    parseRailroad(source, notation)
    throw new Error('Expected native syntax refusal')
  } catch (error) {
    expect(error).toBeInstanceOf(MermaidSyntaxError)
    expect(error).toMatchObject({ context: { type: 'railroad', line: 2, snippet: malformed } })
  }
  expect(() => parseRailroad(`${header}\n${malformed}`)).toThrow(MermaidSyntaxError)
  expect(() => parseRailroad(`${header}\n${malformed}`, notation)).toThrow(MermaidSyntaxError)
})

test.each(fragments)('strict Railroad $notation preserves accessibility and exact native observation offsets', ({ notation, source, definition }) => {
  const exact = `%% leading comment\naccTitle: Readable\naccDescr { First  paragraph\n\nSecond paragraph }\n${source}`
  const events: ParserObservation[] = []
  const body = withParserObservation('railroad', event => events.push(event), () => parseRailroad(exact, notation))
  expect(body).toEqual({ kind: 'railroad', notation, accessibilityTitle: 'Readable', accessibilityDescription: 'First  paragraph\n\nSecond paragraph', rules: [{ name: 'rule', definition }] })
  expect(events.filter(event => event.unit === 'statement')).toEqual([{
    family: 'railroad', unit: 'statement', kind: 'rule', text: source,
    source: { offset: exact.indexOf(source), endOffset: exact.length, unit: 'physical' },
  }])
  expect(events.filter(event => event.kind === 'append-rule')).toHaveLength(1)
  expect(events.filter(event => event.kind === 'add-rule')).toHaveLength(1)
  expect(() => parseRailroad(`${exact}\n@`, notation)).toThrow(MermaidSyntaxError)
})

test('strict Railroad keeps the native IR AST before singleton normalization', () => {
  const events: ParserObservation[] = []
  const body = withParserObservation('railroad', event => events.push(event), () => parseRailroad('rule = sequence(terminal("a"));', 'railroad'))
  expect(body.rules).toEqual([{ name: 'rule', definition: { type: 'terminal', value: 'a' } }])
  expect(events.find(event => event.kind === 'append-rule')?.value).toEqual({
    $type: 'RailroadRule', name: 'rule', definition: {
      $type: 'RailroadSequenceExpr', elements: [{ $type: 'RailroadTerminalExpr', value: 'a' }],
    },
  })
})

test.each(fragments)('strict Railroad $notation rejects another notation header', ({ notation, source }) => {
  const otherHeader = notation === 'peg' ? 'railroad-beta' : 'railroad-peg-beta'
  expect(() => parseRailroad(`${otherHeader}\n${source}`, notation)).toThrow(MermaidSyntaxError)
})

test('strict Railroad admits source size, expression count and nesting with the existing host limits', () => {
  const oversized = '%% ' + 'x'.repeat(DIAGRAM_WORK_LIMITS.sourceCharacters)
  expect(() => parseRailroad(oversized, 'railroad')).toThrow(DiagramWorkLimitError)
  expect(() => parseRailroad(oversized)).toThrow(DiagramWorkLimitError)
  expect(() => parseRailroad('rule = sequence(' + Array.from({ length: DIAGRAM_WORK_LIMITS.nodes + 1 }, () => 'terminal("a")').join(',') + ');', 'railroad')).toThrow(DiagramWorkLimitError)
  expect(() => parseRailroad('rule = ' + 'optional('.repeat(DIAGRAM_WORK_LIMITS.nesting) + 'terminal("a")' + ')'.repeat(DIAGRAM_WORK_LIMITS.nesting) + ';', 'railroad')).toThrow(DiagramWorkLimitError)
  expect(() => parseRailroad('rule = 3*1"a";', 'abnf')).toThrow('Repetition bounds')
})
