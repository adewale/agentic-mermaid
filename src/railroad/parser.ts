import { parseAbnf, abnfRules, ABNF_TOKENS } from './abnf.ts'
import { parseEbnf, ebnfRules, EBNF_TOKENS } from './ebnf.ts'
import { parseIr, irRules, IR_TOKENS } from './ir.ts'
import { parsePeg, pegRules, PEG_TOKENS } from './peg.ts'
import { assertDiagramWorkLimit } from '../shared/diagram-limits.ts'
import { readAuthoredGrammarAccessibility } from '../shared/grammar-text.ts'
import { MermaidSyntaxError } from '../shared/syntax-error.ts'
import { tokenize, type TokenType } from '../shared/grammar-reader.ts'
import type { Notation, RailroadBody, RailroadNode } from './types.ts'

const grammars: ReadonlyArray<readonly [Notation, readonly TokenType[]]> = [
  ['railroad', IR_TOKENS], ['ebnf', EBNF_TOKENS], ['abnf', ABNF_TOKENS], ['peg', PEG_TOKENS],
]

// Each grammar owns its hidden wrappers and comments. Inspect its first visible
// token so a header quoted inside those regions cannot select another notation.
function sourceNotation(source: string): Notation | undefined {
  for (const [notation, tokens] of grammars) {
    try {
      if (tokenize(source, tokens, 'railroad', 1).kinds[0] === 0) return notation
    } catch (error) {
      if (!(error instanceof MermaidSyntaxError)) throw error
    }
  }
  return undefined
}

export function assertRailroadWork(rules: RailroadBody['rules']): void {
  let count = 0
  const pending: Array<{ node: RailroadNode; depth: number }> = rules.map(rule => ({ node: rule.definition, depth: 1 }))
  const seen = new Set<object>()
  while (pending.length) {
    const { node, depth } = pending.pop()!
    if (!node || typeof node !== 'object' || seen.has(node)) throw new TypeError('Railroad expressions must form a tree')
    seen.add(node)
    assertDiagramWorkLimit('nodes', ++count)
    assertDiagramWorkLimit('nesting', depth)
    if (node.type === 'repetition' && (!Number.isSafeInteger(node.min) || node.min < 0 || (node.max !== null && (!Number.isSafeInteger(node.max) || node.max < node.min)))) throw new Error('Repetition bounds must be ordered nonnegative safe integers, with null for an unbounded maximum')
    if (node.type === 'sequence' || node.type === 'choice') for (const child of node.type === 'sequence' ? node.elements : node.alternatives) pending.push({ node: child, depth: depth + 1 })
    else if (node.type === 'optional' || node.type === 'repetition' || node.type === 'predicate') pending.push({ node: node.element, depth: depth + 1 })
    else if (node.type === 'exception') { pending.push({ node: node.base, depth: depth + 1 }); pending.push({ node: node.except, depth: depth + 1 }) }
  }
}

/** Strictly parse Railroad using the native grammar and host work limits.
 * Without a notation, require a diagram header and select its grammar.
 * With a notation, accept its header or a fragment; source is never rewritten.
 * Syntax failures propagate rather than becoming opaque editing bodies. */
export function parseRailroad(source: string, notation?: Notation): RailroadBody {
  assertDiagramWorkLimit('sourceCharacters', source.length)
  if (notation !== undefined && notation !== 'railroad' && notation !== 'ebnf' && notation !== 'abnf' && notation !== 'peg') throw new TypeError('Expected railroad, ebnf, abnf or peg notation')
  const selected = notation ?? sourceNotation(source)
  if (selected === undefined) throw new MermaidSyntaxError('Expected a railroad-beta, railroad-ebnf-beta, railroad-abnf-beta or railroad-peg-beta header', { diagramType: 'railroad' })
  const allowFragment = notation !== undefined
  let parsed: { title?: string; accTitle?: string; accDescr?: string }, rules: RailroadBody['rules']
  if (selected === 'ebnf') { const ast = parseEbnf(source, allowFragment); parsed = ast; rules = ebnfRules(ast) }
  else if (selected === 'abnf') { const ast = parseAbnf(source, allowFragment); parsed = ast; rules = abnfRules(ast) }
  else if (selected === 'peg') { const ast = parsePeg(source, allowFragment); parsed = ast; rules = pegRules(ast) }
  else { const ast = parseIr(source, allowFragment); parsed = ast; rules = irRules(ast) }
  assertRailroadWork(rules)
  const accessibility = parsed.accTitle !== undefined || parsed.accDescr !== undefined ? readAuthoredGrammarAccessibility({ title: parsed.accTitle, descr: parsed.accDescr }) : undefined
  return { kind: 'railroad', notation: selected, rules, ...(parsed.title ? { title: parsed.title } : {}), ...(accessibility?.title !== undefined ? { accessibilityTitle: accessibility.title } : {}), ...(accessibility?.descr !== undefined ? { accessibilityDescription: accessibility.descr } : {}) }
}
