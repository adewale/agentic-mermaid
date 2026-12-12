export { BLOCK_OP_SCHEMAS, BLOCK_OP_KINDS } from '../block/ops.ts'
import { appendGrammarAccessibilityLines, scanAccessibilityDirectives } from '../shared/accessibility-directives.ts'
import { readAuthoredGrammarAccessibility } from '../shared/grammar-text.ts'
import { unknownOpMessage } from './mutation-ops.ts'
import { parseBlockDiagram, readBlockDiagram } from '../block/parser.ts'
import type { Redeclared } from '../block/db.ts'
import { tokenize } from '../block/lexer.ts'
import { T } from '../block/tokens.ts'
import type { Block, BlockBody, BlockInput, BlockMutationOp } from '../block/types.ts'
import type { Accessibility, LayoutWarning, MutationError, Result, VerifyOptions } from './types.ts'
import { err, ok } from './types.ts'
import { labelOverflowCollector } from './body-utils.ts'
import { parseMutableStyleProps, serializeStyleProps } from '../shared/style-props.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { writeBlockText } from '../block/text-codec.ts'

export function parseBlockBody(lines: string[], accessibility: Accessibility = {}): BlockBody | null {
  const scanned = scanAccessibilityDirectives(lines)
  accessibility = readAuthoredGrammarAccessibility({ ...scanned.accessibility, ...accessibility })
  try {
    const body = parseBlockDiagram(['block', ...scanned.familyLines])
    // Validate structural syntax before comment retention invokes the writer.
    renderBlock(body)
    body.accessibilityTitle = accessibility.title
    body.accessibilityDescription = accessibility.descr
    return body
  } catch {
    return null
  }
}
export function blockEntries(body: BlockBody): { node: Block; parent: Block; parentId?: string }[] {
  const out: { node: Block; parent: Block; parentId?: string }[] = []
  const stack = (body.root.children ?? []).map(node => ({ node, parent: body.root, parentId: undefined as string | undefined })).reverse()
  while (stack.length) {
    const entry = stack.pop()!
    out.push(entry)
    for (let i = (entry.node.children?.length ?? 0) - 1; i >= 0; i--) stack.push({ node: entry.node.children![i]!, parent: entry.node, parentId: entry.node.id })
  }
  return out
}
function hasDirectiveLabel(body: BlockBody): boolean {
  return blockEntries(body).some(({ node }) => node.label?.includes('%%{')) || body.edges.some(edge => edge.label?.includes('%%{'))
}
const DELIMITERS: Record<string, [string, string]> = {
  na: ['[', ']'],
  square: ['[', ']'],
  round: ['(', ')'],
  circle: ['((', '))'],
  rect_left_inv_arrow: ['>', ']'],
  diamond: ['{', '}'],
  hexagon: ['{{', '}}'],
  stadium: ['([', '])'],
  subroutine: ['[[', ']]'],
  cylinder: ['[(', ')]'],
  doublecircle: ['(((', ')))'],
  lean_right: ['[/', '/]'],
  lean_left: ['[\\', '\\]'],
  trapezoid: ['[/', '\\]'],
  inv_trapezoid: ['[\\', '/]'],
}
function id(value: string): string {
  // A closing square bracket is ordinary ID text outside a node's label.
  // `space` followed by punctuation instead starts a spacer token.
  if (!value || /[\s()[{}<>:=\-]/.test(value) || value === 'end' || value === 'block' || /^space\b/.test(value) || value === 'columns') throw new Error(`Invalid block id ${value}`)
  return value
}
function quote(value: string): string {
  if (typeof value !== 'string' || value.includes('\u0000')) throw new Error('Block labels must be text without NUL')
  return `"${writeBlockText(value)}"`
}
function declaration(node: Block): string {
  const name = id(node.id),
    label = quote(node.label ?? node.id)
  if (node.type === 'block_arrow') return `${name}<[${label}]>(${(node.directions ?? ['right']).join(',')})`
  const pair = DELIMITERS[node.type ?? 'na']
  if (!pair) throw new Error(`Unknown block shape ${node.type}`)
  return `${name}${pair[0]}${label}${pair[1]}`
}
/** A wide spacer (`space:3`) is read as one cell per column, named after its
 * one generated occurrence (`block_generated_1-0`, `-1`, `-2`). Write such a
 * run back as one wide spacer, so a re-read names its cells alike. */
function spacerRuns(children: readonly Block[]): Block[] {
  const items: Block[] = []
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!
    const occurrence = child.type === 'space' && (child.width ?? 1) === 1 ? /^(block_generated_\d+)-0$/.exec(child.id)?.[1] : undefined
    let width = 1
    while (occurrence && children[i + width]?.type === 'space' && (children[i + width]!.width ?? 1) === 1 && children[i + width]!.id === `${occurrence}-${width}`) width++
    items.push(width > 1 ? { ...child, width } : child)
    i += width - 1
  }
  return items
}

/** The edge end markers the writer spells (`<`, `o`, `x`, or none). */
const BLOCK_EDGE_MARKERS: readonly string[] = ['arrow_open', 'arrow_point', 'arrow_circle', 'arrow_cross']

export function renderBlock(body: BlockBody): string {
  const lines = ['block']
  appendGrammarAccessibilityLines(lines, body)
  const stack: { node: Block; depth: number; close?: boolean }[] = [{ node: body.root, depth: 0 }]
  while (stack.length) {
    const { node, depth, close } = stack.pop()!,
      pad = '  '.repeat(depth)
    if (close) {
      lines.push(`${pad}end`)
      continue
    }
    if (node === body.root || node.type === 'composite') {
      // Mermaid needs a statement between `block:` and `end`, and has no spelling for an empty composite.
      if (node !== body.root && !node.children?.length) throw new Error(`Composite block ${node.id} has no children; Mermaid cannot write an empty composite. Add the replacement child before removing the last one (in one batch too: each edit is written), or remove the composite`)
      if (node !== body.root) lines.push(`${pad}block:${id(node.id)}${node.label ? `[${quote(node.label)}]` : ''}${node.widthInColumns && node.widthInColumns !== 1 ? `:${node.widthInColumns}` : ''}`)
      const inner = node === body.root ? depth + 1 : depth + 1
      if (node.columns !== undefined) lines.push(`${'  '.repeat(inner)}columns ${node.columns < 0 ? 'auto' : node.columns}`)
      if (node !== body.root) stack.push({ node, depth, close: true })
      const items = spacerRuns(node.children ?? [])
      for (let i = items.length - 1; i >= 0; i--) stack.push({ node: items[i]!, depth: inner })
    } else if (node.type === 'space') lines.push(`${pad}space${node.width && node.width !== 1 ? `:${node.width}` : ''}`)
    else lines.push(`${pad}${declaration(node)}${node.widthInColumns && node.widthInColumns !== 1 ? `:${node.widthInColumns}` : ''}`)
  }
  const named = body.edges.some(edge => edge.arrowTypeStart === 'arrow_circle' || edge.arrowTypeStart === 'arrow_cross') ? new Set(blockEntries(body).map(entry => entry.node.id)) : undefined
  for (const edge of body.edges) {
    const start = edge.arrowTypeStart === 'arrow_point' ? '<' : edge.arrowTypeStart === 'arrow_circle' ? 'o' : edge.arrowTypeStart === 'arrow_cross' ? 'x' : ''
    const end = edge.arrowTypeEnd === 'arrow_point' ? '>' : edge.arrowTypeEnd === 'arrow_circle' ? 'o' : edge.arrowTypeEnd === 'arrow_cross' ? 'x' : ''
    const base = edge.thickness === 'thick' ? '===' : edge.pattern === 'dotted' ? '-.-' : '---'
    const link = `${start}${base}${end}`
    // A labelled link carries its start marker on its closing half, which both readers take as the
    // start. An unlabelled `o` or `x` start has no Mermaid spelling: only a link read from such source
    // has one, and ours reads it back only while no block has that name.
    if (edge.label) lines.push(`  ${id(edge.start!)} ${base.slice(0, 2)} ${quote(edge.label)} ${link} ${id(edge.end!)}`)
    else if (named?.has(start)) throw new Error(`Block edge ${edge.start} → ${edge.end} cannot start with \`${start}\`: this diagram has a block named \`${start}\`, so the marker would read back as that block`)
    else lines.push(`  ${id(edge.start!)} ${link} ${id(edge.end!)}`)
  }
  for (const def of body.classDefs) if (def.styles.length) lines.push(`  classDef ${def.id} ${def.styles.join(',')}`)
  for (const { node } of blockEntries(body)) {
    if (node.type === 'space') continue
    for (const className of node.classes ?? []) lines.push(`  class ${id(node.id)} ${className}`)
    if (node.styles?.length) lines.push(`  style ${id(node.id)} ${node.styles.join(',')}`)
  }
  return lines.join('\n') + '\n'
}
function checkedBlock(input: BlockInput, depth = 0): Block {
  if (!input || typeof input !== 'object' || depth > 64) throw new Error('Block input must be a bounded object')
  id(input.id)
  if (input.label !== undefined) quote(input.label)
  if (input.type !== undefined && input.type !== 'composite' && input.type !== 'space' && input.type !== 'block_arrow' && !(input.type in DELIMITERS)) throw new Error('Invalid block shape')
  if (input.widthInColumns !== undefined && (!Number.isInteger(input.widthInColumns) || input.widthInColumns < 1 || input.widthInColumns > 1000)) throw new Error('Block span must be 1..1000')
  if (input.columns !== undefined && (!Number.isInteger(input.columns) || input.columns === 0 || input.columns < -1 || input.columns > 1000)) throw new Error('Columns must be -1 (auto) or 1..1000')
  if (input.directions?.some(d => !['right', 'left', 'up', 'down', 'x', 'y'].includes(d))) throw new Error('Invalid block arrow direction')
  if (input.children && (!Array.isArray(input.children) || input.children.length > 10000)) throw new Error('Block children exceed work limit')
  const children = (input.children ?? []).map(child => checkedBlock(child, depth + 1))
  if (input.type === 'composite' && !children.length) throw new Error('A composite needs at least one child in pinned Mermaid; supply children with add_block')
  if (input.type !== 'composite' && children.length) throw new Error('Only composite blocks can contain children')
  if (input.width !== undefined && (!Number.isInteger(input.width) || input.width < 1 || input.width > 10000)) throw new Error('Space width must be 1..10000')
  return { type: 'square', label: input.id, widthInColumns: 1, ...input, children }
}
export function mutateBlock(body: BlockBody, op: BlockMutationOp): Result<BlockBody, MutationError> {
  const next = structuredClone(body),
    entries = blockEntries(next),
    byId = new Map(entries.map(e => [e.node.id, e]))
  const find = (name: string) => {
    const entry = byId.get(name)
    if (!entry) throw new Error(`Block ${name} not found`)
    return entry
  }
  const parent = (name?: string) => {
    if (name === undefined) return next.root
    const node = find(name).node
    if (node.type !== 'composite') throw new Error('Parent must be a composite block')
    return node
  }
  const insert = (node: Block, owner: Block, index?: number) => {
    const children = (owner.children ??= [])
    const at = index ?? children.length
    if (!Number.isInteger(at) || at < 0 || at > children.length) throw new Error('Invalid block index')
    children.splice(at, 0, node)
  }
  try {
    switch (op.kind) {
      case 'set_columns':
        checkedBlock({ id: 'validate', columns: op.columns })
        parent(op.parentId).columns = op.columns
        break
      case 'add_block': {
        const node = checkedBlock(op.block)
        if (byId.has(node.id)) throw new Error('Block id already exists')
        insert(node, parent(op.parentId), op.index)
        break
      }
      case 'update_block': {
        const node = find(op.id).node
        const changes = checkedBlock({ ...node, ...op.changes })
        Object.assign(node, changes)
        break
      }
      case 'rename_block': {
        id(op.to)
        const node = find(op.from).node
        if (op.to !== op.from && byId.has(op.to)) throw new Error('Block id already exists')
        node.id = op.to
        for (const edge of next.edges) {
          if (edge.start === op.from) edge.start = op.to
          if (edge.end === op.from) edge.end = op.to
        }
        break
      }
      case 'remove_block': {
        const entry = find(op.id),
          ids = new Set([op.id])
        for (const e of entries) if (e.parentId && ids.has(e.parentId)) ids.add(e.node.id)
        if (!op.cascade && (ids.size > 1 || next.edges.some(e => ids.has(e.start!) || ids.has(e.end!)))) throw new Error('Block has children or edges; pass cascade: true')
        entry.parent.children = entry.parent.children!.filter(n => n !== entry.node)
        next.edges = next.edges.filter(e => !ids.has(e.start!) && !ids.has(e.end!))
        break
      }
      case 'move_block': {
        const entry = find(op.id),
          destination = parent(op.parentId)
        let at = op.parentId
        while (at !== undefined) {
          if (at === op.id) throw new Error('Cannot move a block into its descendant')
          at = find(at).parentId
        }
        entry.parent.children = entry.parent.children!.filter(n => n !== entry.node)
        insert(entry.node, destination, op.index)
        break
      }
      case 'add_edge': {
        find(op.from)
        find(op.to)
        for (const marker of [op.arrowStart, op.arrowEnd]) if (marker !== undefined && !BLOCK_EDGE_MARKERS.includes(marker)) throw new Error(`Block edge marker ${JSON.stringify(marker)} is not one of ${BLOCK_EDGE_MARKERS.join(', ')}`)
        // Mermaid reads a leading `o` or `x` as a block of that name; only a labelled link's closing
        // half carries a circle or cross start that Mermaid reads.
        if ((op.arrowStart === 'arrow_circle' || op.arrowStart === 'arrow_cross') && !op.label) throw new Error(`Mermaid cannot write an unlabelled Block link that starts with ${op.arrowStart}; give the edge a label to make it writable`)
        if (op.label !== undefined) quote(op.label)
        let i = 1
        while (next.edges.some(e => e.id === `edge-${i}`)) i++
        next.edges.push({ id: `edge-${i}`, type: 'edge', start: op.from, end: op.to, label: op.label ?? '', thickness: op.style === 'thick' ? 'thick' : 'normal', pattern: op.style === 'dotted' ? 'dotted' : 'solid', arrowTypeStart: op.arrowStart ?? 'arrow_open', arrowTypeEnd: op.arrowEnd ?? 'arrow_point' })
        break
      }
      case 'remove_edge':
        if (!next.edges.some(e => e.id === op.id)) throw new Error('Edge not found')
        next.edges = next.edges.filter(e => e.id !== op.id)
        break
      case 'define_class': {
        if (!/^\w+$/.test(op.name)) throw new Error('Invalid class name')
        const parsed = parseMutableStyleProps(op.style)
        if (!parsed.ok) throw new Error(`Invalid style: ${parsed.reason}`)
        const styles = serializeStyleProps(parsed.value).split(',')
        const def = next.classDefs.find(d => d.id === op.name)
        if (def) def.styles = styles
        else next.classDefs.push({ id: op.name, styles, textStyles: [] })
        break
      }
      case 'set_node_class':
        if (op.className !== null && !/^\w+$/.test(op.className)) throw new Error('Invalid class name')
        find(op.id).node.classes = op.className === null ? [] : [op.className]
        break
      case 'set_node_style': {
        const node = find(op.id).node
        if (op.style === null) node.styles = []
        else {
          const parsed = parseMutableStyleProps(op.style)
          if (!parsed.ok) throw new Error(`Invalid style: ${parsed.reason}`)
          node.styles = serializeStyleProps(parsed.value).split(',')
        }
        break
      }
      default:
        throw new Error(unknownOpMessage('block', op))
    }
    const identities = new Set<string>()
    for (const { node } of blockEntries(next)) {
      if (identities.has(node.id)) throw new Error(`Duplicate block id ${node.id}`)
      identities.add(node.id)
    }
    const reparsed = parseBlockDiagram(renderBlock(next))
    reparsed.edges.forEach((edge, i) => {
      edge.id = next.edges[i]!.id
    })
    reparsed.accessibilityTitle = next.accessibilityTitle
    reparsed.accessibilityDescription = next.accessibilityDescription
    return ok(reparsed)
  } catch (error) {
    return err({ code: 'INVALID_OP', message: error instanceof Error ? error.message : String(error) })
  }
}
export function verifyBlock(body: BlockBody, opts: VerifyOptions): LayoutWarning[] {
  const warnings: LayoutWarning[] = [],
    overflow = labelOverflowCollector(warnings, opts)
  const entries = blockEntries(body),
    ids = new Set(entries.map(e => e.node.id))
  if (!entries.length) warnings.push({ code: 'EMPTY_DIAGRAM' })
  for (const { node } of entries) if (node.type !== 'space' && node.label) overflow(node.id, node.label)
  for (const edge of body.edges) if (!ids.has(edge.start!) || !ids.has(edge.end!)) warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'undeclared endpoint', message: `Block edge ${edge.id} references an undeclared endpoint` })
  return warnings
}
export function blockUnsupportedSyntaxWarnings(source: string): LayoutWarning[] {
  const warnings = sourceWarnings(source)
  if (!/acc(?:Title|Descr)|%%\{/i.test(source)) return warnings
  const normalized = normalizeMermaidSource(source)
  if (normalized.accessibility.title !== undefined || normalized.accessibility.descr !== undefined) warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_accessibility', message: 'Block accessibility metadata is carried in Agentic Mermaid metadata comments on export. External Mermaid ignores this metadata; diagram topology is preserved.' })
  try {
    if (source.includes('%%{') && hasDirectiveLabel(parseBlockDiagram(normalized.familyLines))) warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_directive_text', message: 'Block labels containing a directive opener are read literally. The writer protects their quoted payloads with entity codes for pinned Mermaid.' })
  } catch { /* Grammar failures are diagnosed by the render path. */ }
  return warnings
}
const REDECLARED: Record<Redeclared, string> = {
  children: 'drops its children',
  width: 'keeps the first width',
  shape: 'draws the composite as this leaf shape',
}
// Pinned Mermaid's lexer reads a leading `o` or `x` of a link as a block of that name, and takes a
// labelled link's start marker from its closing half. Ours draws the authored start marker. Mermaid
// also spreads a composite header's link statement into the composite, losing the composite's id,
// the link and the linked blocks; ours keeps them. Mermaid keeps only a block's first declaration
// and drops a later one's width and children; ours keeps them.
function sourceWarnings(source: string): LayoutWarning[] {
  const lines = source.split(/\r?\n/)
  const header = lines.findIndex(line => /^\s*block(?:-beta)?\b/.test(line))
  if (header < 0) return []
  const body = lines.slice(header).join('\n')
  // Source neither reader accepts says nothing about how Mermaid reads it.
  let read: ReturnType<typeof readBlockDiagram>
  try {
    read = readBlockDiagram(body)
  } catch {
    return []
  }
  const { types, texts, starts } = tokenize(body)
  const warnings: LayoutWarning[] = []
  const lineAt = (offset: number) => header + 1 + (body.slice(0, offset).match(/\n/g)?.length ?? 0)
  const lineOf = (k: number) => lineAt(starts[k]!)
  // One warning for each block on each line that redeclares it.
  const redeclared = new Map<string, { id: string; line: number | undefined; what: Set<Redeclared> }>()
  for (const { id, what, offset } of read.redeclared) {
    const line = offset === undefined ? undefined : lineAt(offset), key = `${line}\u0000${id}`
    const found = redeclared.get(key) ?? { id, line, what: new Set<Redeclared>() }
    redeclared.set(key, found)
    for (const w of what) found.what.add(w)
  }
  for (const { id, line, what } of redeclared.values()) {
    const parts = [...what].map(w => REDECLARED[w]).join(' and ')
    warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_redeclared', ...(line !== undefined ? { line } : {}), message: `Block \`${id}\` is declared more than once; for this declaration pinned Mermaid ${parts}. Agentic Mermaid keeps what each declaration gives it, and a composite keeps its children; declare \`${id}\` once to read the same in both.` })
  }
  // A composite whose only children are placed elsewhere first has no Mermaid spelling.
  for (const { node } of blockEntries(read.body)) {
    if (node.type !== 'composite' || node.children?.length) continue
    const offset = /^block_generated_/.test(node.id) ? undefined : body.search(new RegExp(`block:\\s*${node.id.replace(/[^\w]/g, '\\$&')}(?![\\w])`))
    warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_empty_composite', ...(offset !== undefined && offset >= 0 ? { line: lineAt(offset) } : {}), message: `Composite \`${node.id}\` has no children of its own: each block it declares is placed where it first appears, elsewhere. Mermaid has no spelling for an empty composite, so this diagram is kept as authored and cannot be edited structurally; declare those blocks only inside the composite.` })
  }
  // Links in the statement Mermaid reads: a node after a link continues it, and a link whose start
  // marker Mermaid reads as a block (`x-->`) starts a new one there.
  let links = 0,
    statement = -1,
    inHeader = false,
    chained = false
  for (let k = 0; k < types.length; k++) {
    if (types[k] === T.NODE_ID && types[k - 1] !== T.LINK) {
      links = 0
      statement = k
      inHeader = types[k - 1] === T.ID_BLOCK
      chained = false
    } else if (types[k] === T.LINK) {
      let opening = k
      if (types[k - 1] === T.STR || types[k - 1] === T.MD_STR) while (opening > 0 && types[opening] !== T.START_LINK) opening--
      const marker = texts[opening]!.charAt(0)
      links = marker === 'o' || marker === 'x' ? 1 : links + 1
      // A header's link is reported as such; Mermaid loses all of it.
      if (links === 2 && !inHeader && !chained) {
        chained = true
        warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_link_chain', line: lineOf(statement), message: 'Pinned Mermaid keeps only the last link of a chained Block statement, from a block with no id, and drops the other links and the blocks they name; Agentic Mermaid keeps every link. Write one link per statement to read the same in both.' })
      }
    }
    if (types[k] === T.ID_BLOCK) {
      let j = k + 2
      const close = types[j] === T.NODE_DSTART ? T.NODE_DEND : types[j] === T.BLOCK_ARROW_START ? T.BLOCK_ARROW_END : undefined
      if (close !== undefined) while (j < types.length && types[j] !== close) j++
      if (close !== undefined) j++
      if (types[j] === T.SIZE) j++
      if (types[j] === T.LINK || types[j] === T.START_LINK) {
        const id = texts[k + 1]!
        warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_header_link', line: lineOf(k), message: `Pinned Mermaid loses composite \`${id}\`'s id, label and width, this link, and any block that only this link names, when a \`block:\` header carries a link; Agentic Mermaid keeps them and writes the link on its own line.` })
      }
      continue
    }
    const type = types[k]!, marker = texts[k]!.trimStart().charAt(0)
    const opening = type === T.START_LINK || (type === T.LINK && types[k - 1] !== T.STR && types[k - 1] !== T.MD_STR)
    if (!opening || !(marker === 'o' || marker === 'x' || (marker === '<' && type === T.START_LINK))) continue
    const line = lineOf(k)
    warnings.push({
      code: 'UNSUPPORTED_SYNTAX',
      syntax: 'block_link_start_marker',
      line,
      message: marker === '<'
        ? 'Pinned Mermaid takes a labelled Block link\'s start marker from its closing half and drops this `<`; Agentic Mermaid draws it.'
        : `Pinned Mermaid reads the \`${marker}\` before this Block link as a block named \`${marker}\`; Agentic Mermaid reads it as the link's start marker.`,
    })
  }
  return warnings
}
