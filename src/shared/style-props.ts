import { SceneValidationError } from '../scene/scene-validation-core.ts'
import { checkedAuthoredStyle, reportUnusedStyle, unsafeStylePaint, usableFontSize, type DrawnLineProperty, type StylePaint } from './authored-style-paint.ts'
import type { MermaidNode } from '../types.ts'
import { graphClassNames, takesAuthoredPaint, takesDefaultClass } from './graph-classes.ts'

export { AuthoredStyleColorError, checkedAuthoredStyle, unsafeStylePaint, unsafeStylePaintError, type StylePaint } from './authored-style-paint.ts'

export type StyleDeclaration = [property: string, value: string]

export function ownStyleDeclarations(record: Readonly<Record<string, StyleDeclaration[]>> | undefined, name: string): StyleDeclaration[] | undefined {
  return record && Object.hasOwn(record, name) ? record[name] : undefined
}

/** Earlier identical declarations are dominated by their later copy. Other
 * repeats must survive: CSS priority and invalid-value fallback need them. */
export function compactStyleDeclarations(entries: readonly StyleDeclaration[]): StyleDeclaration[] {
  const seen = new Map<string, Set<string>>()
  const retained: StyleDeclaration[] = []
  for (let index = entries.length - 1; index >= 0; index--) {
    const [key, value] = entries[index]!
    let values = seen.get(key)
    if (!values) { values = new Set(); seen.set(key, values) }
    if (!values.has(value)) retained.push([key, value])
    values.add(value)
  }
  return retained.reverse()
}

export function retainedStyleDeclarations(entries: readonly StyleDeclaration[]): StyleDeclaration[] | undefined {
  const compact = compactStyleDeclarations(entries)
  return new Set(compact.map(([key]) => key)).size < compact.length ? compact : undefined
}

export function projectStyleDeclarations(entries: readonly StyleDeclaration[]): Record<string, string> {
  const ordered = new Map<string, string>()
  for (const [key, value] of entries) { ordered.delete(key); ordered.set(key, value) }
  return Object.fromEntries(ordered)
}

/** A repeated declaration takes its last position as well as its last value.
 * Keeping its first position can reverse shorthand/longhand precedence. */
export function mergeStyleProps(...styles: (Readonly<Record<string, string>> | undefined)[]): Record<string, string> {
  const entries = new Map<string, string>()
  for (const style of styles) for (const [key, value] of Object.entries(style ?? {})) {
    entries.delete(key)
    entries.set(key, value)
  }
  return Object.fromEntries(entries)
}

/** Split CSS-like Mermaid style pairs at a `,` or `;` without splitting
 *  functional color commas. Mermaid joins pairs a `;` separates into one
 *  invalid declaration (`fill:#f9fstroke:red`); ours reads them as CSS does. */
function splitStylePairs(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  let escaped = false
  let quote = ''
  for (let index = 0; index < value.length; index++) {
    const char = value[index]
    if (escaped) { escaped = false; continue }
    if (char === '\\') { escaped = true; continue }
    if (quote) { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '(') depth++
    else if (char === ')') depth = Math.max(0, depth - 1)
    else if ((char === ',' || char === ';') && depth === 0) { out.push(value.slice(start, index)); start = index + 1 }
  }
  out.push(value.slice(start))
  return out.map(part => part.replace(/\\,/g, ','))
}

/** Parse Mermaid's `key:value,key:value` paint grammar. */
export function parseStyleProps(source: string, options: { caseInsensitive?: boolean } = {}): Record<string, string> {
  return projectStyleDeclarations(parseStyleDeclarations(source, options))
}

export function parseStyleDeclarations(source: string, options: { caseInsensitive?: boolean } = {}): StyleDeclaration[] {
  const cleaned = source.replace(/;\s*$/, '')
  const props: StyleDeclaration[] = []
  for (const pair of splitStylePairs(cleaned)) {
    const colon = pair.indexOf(':')
    if (colon <= 0) continue
    const rawKey = pair.slice(0, colon).trim()
    const key = options.caseInsensitive ? rawKey.toLowerCase() : rawKey
    const value = pair.slice(colon + 1).trim()
    if (key && value) props.push([key, value])
  }
  return props
}

/** Check every recorded directive: one that applies to a node, group or edge
 * of the graph refuses a value that cannot be drawn, and any other (an unused
 * classDef, a style for an undeclared state, an out-of-range linkStyle)
 * reports it to verify. */
export function checkAllGraphAuthoredStyles(graph: {
  nodes: ReadonlyMap<string, Pick<MermaidNode, 'shape' | 'floatingNoteId' | 'noDefaultClass'>>
  edges: readonly { id?: string }[]
  subgraphs: readonly StyledGroup[]
  classAssignments: ReadonlyMap<string, string>
  classDefs: ReadonlyMap<string, Readonly<Record<string, string>>>
  nodeStyles: ReadonlyMap<string, Readonly<Record<string, string>>>
  linkStyles: ReadonlyMap<number | 'default', Readonly<Record<string, string>>>
}): void {
  // A group replaces a node of the same id, so only the group's rules apply.
  const box = (id: string): boolean => {
    const node = graph.nodes.get(id)
    return node !== undefined && takesAuthoredPaint(node) || hasGroup(graph.subgraphs, id)
  }
  const classed = (name: string): boolean => [...graph.classAssignments].some(([id, names]) => graphClassNames(names).includes(name) && (box(id) || graph.edges.some(edge => edge.id === id)))
    || name === 'default' && [...graph.nodes].some(([id, node]) => takesDefaultClass(node) && !hasGroup(graph.subgraphs, id))
  for (const [name, style] of graph.classDefs) checkedAuthoredStyle(style, `classDef ${name}`, () => classed(name), GRAPH_LINES)
  for (const [id, style] of graph.nodeStyles) checkedAuthoredStyle(style, `style ${id}`, () => box(id), GRAPH_LINES)
  for (const [target, style] of graph.linkStyles) checkedAuthoredStyle(style, `linkStyle ${target}`, () => target === 'default' ? graph.edges.length > 0 : target < graph.edges.length, GRAPH_LINES)
}

/** A graph draws an authored stroke width and no authored dash. */
const GRAPH_LINES: readonly DrawnLineProperty[] = ['stroke-width']

interface StyledGroup { id: string; children: readonly StyledGroup[] }
const hasGroup = (groups: readonly StyledGroup[], id: string): boolean => groups.some(group => group.id === id || hasGroup(group.children, id))

interface ClassLikeStyled { id: string; className?: string; inlineStyle?: Readonly<Record<string, string>> }

export function checkAllClassLikeAuthoredStyles(
  classDefs: ReadonlyMap<string, Readonly<Record<string, string>>>,
  nodes: readonly ClassLikeStyled[],
  /** Frames, which take a class or `style` but never `default`. */
  groups: readonly ClassLikeStyled[] = [],
): void {
  const styled = [...nodes, ...groups]
  for (const [name, style] of classDefs) checkedAuthoredStyle(style, `classDef ${name}`, () => name === 'default' && nodes.length > 0 || styled.some(item => graphClassNames(item.className).includes(name)), ['stroke-dasharray'])
  for (const item of styled) checkedAuthoredStyle(item.inlineStyle, `style ${item.id}`)
}

export type MutableStyleParseResult =
  | { ok: true; value: Record<string, string> }
  | { ok: false; reason: 'NOT_STRING' | 'MULTILINE' | 'EMPTY' }
  | { ok: false; reason: 'UNSAFE_PAINT'; paint: StylePaint }

/**
 * Validate a typed-mutation style before it reaches line-oriented Mermaid
 * serialization. Source parsers still consume one already-delimited line via
 * `parseStyleProps`; mutation callers must additionally reject CR/LF so style
 * values cannot inject a new node/entity/class statement. A fill, stroke or
 * text color the scene could not draw is refused here too, when the diagram is
 * built, instead of failing the render later.
 */
export function parseMutableStyleProps(source: unknown): MutableStyleParseResult {
  if (typeof source !== 'string') return { ok: false, reason: 'NOT_STRING' }
  if (/[\r\n]/.test(source)) return { ok: false, reason: 'MULTILINE' }
  const value = parseStyleProps(source)
  if (Object.keys(value).length === 0) return { ok: false, reason: 'EMPTY' }
  const paint = unsafeStylePaint(value)
  return paint ? { ok: false, reason: 'UNSAFE_PAINT', paint } : { ok: true, value }
}

export function serializeStyleProps(style: Record<string, string>): string {
  return Object.entries(style).map(([key, value]) => `${key}:${value}`).join(',')
}

/** `checkedAuthoredStyle` for a family that measures text at an authored size
 *  and weight: both are refused by name where the style is read, before the
 *  text engine sees a value it cannot use. */
export function checkedAuthoredTextStyle(style: Record<string, string>, directive: string, applies: () => boolean = () => true): Record<string, string> {
  checkedAuthoredStyle(style, directive, applies, ['stroke-width', 'stroke-dasharray'])
  const size = style['font-size'], weight = authoredFontWeight(style)
  const badSize = size !== undefined && !usableFontSize(size), badWeight = weight !== undefined && !(weight >= 1 && weight <= 1000)
  if (!badSize && !badWeight) return style
  if (!applies()) {
    if (badSize) reportUnusedStyle(directive, 'font-size', size)
    if (badWeight) reportUnusedStyle(directive, 'font-weight', style['font-weight']!)
    return style
  }
  if (badSize) throw new SceneValidationError([{ code: 'SCENE_PAINT', path: directive, message: `font-size ${JSON.stringify(size)} must be a finite positive number` }])
  throw new Error(`${directive}: font-weight must be normal, bold, or a number from 1 to 1000`)
}

/** The size an admitted style measures text at, or undefined where it names none. */
export function authoredFontSize(style: Readonly<Record<string, string>>): number | undefined {
  return Number.parseFloat(style['font-size'] ?? '') || undefined
}

/** The weight an admitted style measures text at, or undefined where it names none. */
export function authoredFontWeight(style: Readonly<Record<string, string>>): number | undefined {
  const weight = style['font-weight']?.trim().toLowerCase()
  return weight === undefined ? undefined : weight === 'normal' ? 400 : weight === 'bold' ? 700 : Number(weight)
}
