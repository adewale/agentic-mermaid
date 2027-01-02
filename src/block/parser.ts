import { parserObservationActive, observeParserStatement } from '../shared/parser-observation.ts'
// Adapted from Pele (458322a5b8abb1ae57ddf127c32017ab9fb14a92), copyright (c) 2026 kepano.
// MIT license; see pele-license.txt in this directory.
import { syntaxError } from './errors.ts'
import type { BlockDb, Redeclared } from './db.ts'
import { BlockDb as Database } from './db.ts'
import type { BlockBody } from './types.ts'
import { sourceNames, tokenize } from './lexer.ts'
import { T, TOKEN_NAMES } from './tokens.ts'
import { assertDiagramWorkLimit } from '../shared/diagram-limits.ts'
import { readBlockText } from './text-codec.ts'
import { checkedAuthoredTextStyle, mergeStyleProps, parseStyleProps } from '../shared/style-props.ts'
import type { Block, Statement } from './types.ts'
export type BlockBuilder = Pick<BlockDb, 'typeStr2Type' | 'edgeStrToEdgeData' | 'edgeStrToEdgeStartData' | 'edgeStrToThickness' | 'edgeStrToPattern' | 'generateId' | 'setHierarchy'> & Partial<Pick<BlockDb, 'mentions' | 'offsets' | 'unread' | 'chains'>>
interface NodeInfo {
  id: string
  label?: string
  typeStr?: string
  directions?: string[]
}
/** Whether pinned Mermaid ends a node statement before this link (`LINK` or `START_LINK` text) and
 * starts a new one at a block named by its leading `o` or `x`. Ours reads that letter as the link's
 * start marker; the lexer leaves it out of the link wherever a block has that name. */
export function startsMermaidStatement(link: string): boolean {
  const marker = link.trimStart().charAt(0)
  return marker === 'o' || marker === 'x'
}
export function parseBlockDiagram(input: string | string[]): BlockBody {
  return readBlockDiagram(input).body
}
/** The body, and the blocks a later declaration gave children or a width (read differently by Mermaid). */
export interface BlockRedeclaration {
  id: string
  what: Redeclared[]
  // Source offset of the declaration that added something.
  offset: number | undefined
}
/** The body, the blocks Mermaid reads differently because they are declared again, and where each
 * node statement starts that has a Mermaid statement with more than one link (Mermaid keeps only its
 * last link). */
/** A name a `class` or `style` line gives that no statement declares (`unknown`: the line has no
 * effect on it), that pinned Mermaid reads differently, or that the line gives above every declaration
 * of it Mermaid reads (`early`), and where the line starts. */
export interface BlockStyleTarget {
  id: string
  kind: 'class' | 'style'
  mermaid: 'drops' | 'misses' | 'rejects' | undefined
  unknown: boolean
  early: boolean
  /** Mermaid reads a declaration of the name somewhere in the source. */
  read: boolean
  offset: number | undefined
}
/** The grid's root and its spaces hold room and draw nothing. */
export const drawnBlock = (root: Block, block: Block): boolean => block !== root && block.type !== 'space'
/** A block's admitted style: the default class, its own classes and its own
 * `style`, merged in that order. A block nothing styles has no entry. */
export type BlockStyles = ReadonlyMap<Block, Readonly<Record<string, string>>>
export function readBlockDiagram(input: string | string[]): { body: BlockBody; styles: BlockStyles; redeclared: BlockRedeclaration[]; chains: number[]; styleTargets: BlockStyleTarget[] } {
  const source = Array.isArray(input) ? input.join('\n') : input
  const db = new Database()
  // A generated id never takes a name the source gives anywhere, so it names only its own block.
  db.reservedIds = sourceNames(tokenize(source))
  parseBlock(source.endsWith('\n') ? source : source + '\n', db)
  const unknown = new Set(db.unresolvedStyleTargets())
  const styleTargets = db.styleTargets.filter(t => t.mermaid || t.early || unknown.has(t.id)).map(t => ({ id: t.id, kind: t.kind, mermaid: t.mermaid, unknown: unknown.has(t.id), early: t.early, read: db.reads(t.id), offset: db.offsets.get(t.statement) }))
  const blocks = [db.root], own = new Map<Block, Record<string, string>>(), classes = new Map<string, Record<string, string>>(), styles = new Map<Block, Record<string, string>>()
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!
    if (block.styles?.length) own.set(block, checkedAuthoredTextStyle(parseStyleProps(block.styles.join(',')), `style ${block.id}`, () => drawnBlock(db.root, block)))
    blocks.push(...block.children ?? [])
  }
  for (const { id, styles } of db.classes.values()) classes.set(id, checkedAuthoredTextStyle(parseStyleProps(styles.join(',')), `classDef ${id}`, () => blocks.some(block => drawnBlock(db.root, block) && (id === 'default' || block.classes?.includes(id)))))
  if (own.size || classes.size) for (const block of blocks) {
    if (drawnBlock(db.root, block)) styles.set(block, mergeStyleProps(classes.get('default'), ...(block.classes ?? []).map(name => classes.get(name)), own.get(block)))
  }
  const redeclared = [...db.redeclared].map(([declaration, { id, what }]) => ({ id, what: [...what], offset: db.offsets.get(declaration) }))
  redeclared.sort((a, b) => (a.offset ?? Number.MAX_SAFE_INTEGER) - (b.offset ?? Number.MAX_SAFE_INTEGER))
  return { body: { kind: 'block', root: db.root, edges: db.edges, classDefs: [...db.classes.values()], title: db.title }, styles, redeclared, chains: db.chains, styleTargets }
}
interface Frame {
  list: Statement[]
  header: Statement | undefined
}
const STATEMENT_START = "'NODE_ID', 'COLUMNS', 'SPACE_BLOCK', 'BLOCK_DIAGRAM_KEY', 'id-block', 'classDef', 'class', 'style'"
// The grammar inlines a document's last statement when it is a list.
function closeDocument(list: Statement[]): Statement[] {
  const last = list[list.length - 1]!
  if (!Array.isArray(last)) return list
  list.pop()
  return list.concat(last)
}
export function parseBlock(src: string, db: BlockBuilder): void {
  const { types, texts, starts } = tokenize(src)
  let i = 0
  const fail = (expected: string): never => {
    const t = types[i]!
    if (t === T.ERROR) throw syntaxError('block', src, starts[i]!, '', true)
    throw syntaxError('block', src, starts[i]!, `Expecting ${expected}, got '${TOKEN_NAMES[t]!}'`)
  }
  const expect = (type: number): string => {
    if (types[i]! !== type) fail(`'${TOKEN_NAMES[type]!}'`)
    return texts[i++]!
  }
  const node = (): NodeInfo => {
    const id = expect(T.NODE_ID)
    if (types[i]! === T.NODE_DSTART) {
      const open = texts[i++]!
      const label = readBlockText(expect(T.STR))
      return { id, label, typeStr: open + expect(T.NODE_DEND) }
    }
    if (types[i]! === T.BLOCK_ARROW_START) {
      const open = texts[i++]!
      const label = readBlockText(expect(T.STR))
      const directions = [expect(T.DIR)]
      while (types[i]! === T.DIR) directions.push(texts[i++]!)
      return { id, label, typeStr: open + expect(T.BLOCK_ARROW_END), directions }
    }
    return { id }
  }
  // Ids that a statement declares, and the blocks a composite header only links to. A header's link
  // target is an edge endpoint: it becomes a block of its own only where nothing else declares it.
  const declared = new Set<string>()
  const targets: Block[] = []
  // A composite header is a node statement too; its first node keeps its width as the composite's.
  const nodeStatement = (header = false): Statement => {
    const at = starts[i]!
    const first = node()
    declared.add(first.id)
    const size = types[i]! === T.SIZE ? parseInt(texts[i++]!, 10) : 1
    let from: Block = {
      id: first.id,
      label: first.label,
      type: db.typeStr2Type(first.typeStr),
      directions: first.directions,
      widthInColumns: size,
    }
    db.offsets?.set(from, at)
    let chain: Block[] | undefined
    // The Mermaid statement this node is in: the chain index of its first node of ours, its link
    // count, and where it starts.
    let statement = 0,
      links = 0,
      statementAt = at,
      chainedAt: number | undefined
    const close = (end: number): void => {
      if (links < 2 || !chain) return
      // Mermaid reads only the last node of a statement with more than one link.
      for (let k = statement; k < end; k += 2) db.unread?.add(chain[k]!)
      chainedAt ??= statementAt
    }
    while (types[i]! === T.LINK || types[i]! === T.START_LINK) {
      const linkAt = starts[i]!
      // Mermaid's lexer reads a link's leading `o` or `x` as a block of that name (ours reads it as a
      // start marker only where no block has that name): Mermaid's statement ends before it, and a
      // new one starts at that block, which is not ours.
      if (startsMermaidStatement(texts[i]!)) {
        close(chain ? chain.length - 1 : 0)
        statement = chain ? chain.length + 1 : 2
        links = 0
        statementAt = linkAt
      }
      links++
      let label = ''
      let opening = ''
      if (types[i++]! === T.START_LINK) {
        opening = texts[i - 1]!
        expect(T.LINK_LABEL)
        label = readBlockText(expect(T.STR))
        expect(T.LINK)
      }
      const link = texts[i - 1]!
      const toAt = starts[i]!
      const to = node()
      const arrowTypeEnd = db.edgeStrToEdgeData(link)
      // Mermaid takes a labelled link's start marker from its closing half, so `A <-- "l" --> B` loses
      // the `<`. Here the opening half's marker counts; the closing half's is the fallback.
      const openingStart = opening ? db.edgeStrToEdgeStartData(opening) : 'arrow_open'
      const arrowTypeStart = openingStart !== 'arrow_open' ? openingStart : db.edgeStrToEdgeStartData(link)
      const thickness = db.edgeStrToThickness(link)
      const pattern = db.edgeStrToPattern(link)
      // Mermaid keeps only the last link of `A --> B --> C` and loses its start. Here every link counts.
      if (!chain) {
        chain = [{ id: from.id, label: from.label, type: from.type, directions: from.directions, ...(header ? { widthInColumns: size } : {}) }]
        db.offsets?.set(chain[0]!, at)
      }
      from = { id: to.id, label: to.label, type: db.typeStr2Type(to.typeStr), directions: to.directions }
      db.offsets?.set(from, toAt)
      if (header) targets.push(from)
      else declared.add(to.id)
      chain.push(
        {
          id: chain[chain.length - 1]!.id + '-' + to.id,
          start: chain[chain.length - 1]!.id,
          end: to.id,
          label,
          type: 'edge',
          thickness,
          pattern,
          directions: to.directions,
          arrowTypeEnd,
          arrowTypeStart,
        },
        from,
      )
    }
    if (chain) close(chain.length - 1)
    // A header's link is reported as such: Mermaid loses all of it.
    if (chainedAt !== undefined && !header) db.chains?.push(chainedAt)
    return chain ?? from
  }
  expect(T.KEY)
  if (parserObservationActive('block')) observeParserStatement('block', 'header', texts[0]!, { offset: starts[0]!, endOffset: starts[0]! + texts[0]!.length, unit: 'physical' })
  // Composites nest without recursion: each open one keeps the statement list of its parent.
  const open: Frame[] = []
  let list: Statement[] = []
  while (true) {
    const begin = i,
      kind = types[i]!
    if (kind !== T.EOF && parserObservationActive('block')) observeParserStatement('block', TOKEN_NAMES[kind]!, texts[begin]!, { offset: starts[begin]!, endOffset: starts[begin]! + texts[begin]!.length, unit: 'physical' })
    switch (types[i]!) {
      case T.NODE_ID:
        list.push(nodeStatement())
        break
      case T.COLUMNS:
        list.push({ type: 'column-setting', columns: parseInt(texts[i++]!, 10) } as Block)
        break
      case T.SPACE_BLOCK: {
        const width = parseInt(texts[i++]!, 10)
        list.push({ id: db.generateId(), type: 'space', label: '', width, children: [] })
        break
      }
      case T.KEY:
        i++
        assertDiagramWorkLimit('nesting', open.length + 1)
        open.push({ list, header: undefined })
        list = []
        break
      case T.ID_BLOCK:
        i++
        assertDiagramWorkLimit('nesting', open.length + 1)
        if (types[i]! !== T.NODE_ID) fail("'NODE_ID'")
        open.push({ list, header: nodeStatement(true) })
        list = []
        break
      case T.end: {
        const frame = open.pop()
        if (frame === undefined || list.length === 0) return fail(STATEMENT_START)
        i++
        const id = db.generateId()
        const children = closeDocument(list) as Block[]
        list = frame.list
        // Mermaid spreads a header's link statement into the composite and loses its id, the link and
        // the linked blocks. Here the header's first node is the composite, and its links follow it.
        const header = Array.isArray(frame.header) ? frame.header[0] : frame.header
        const composite: Block = header === undefined ? { id, type: 'composite', label: '', children } : { ...(header as Block), type: 'composite', children }
        const offset = header === undefined ? undefined : db.offsets?.get(header as Block)
        if (offset !== undefined) db.offsets?.set(composite, offset)
        if (Array.isArray(frame.header)) db.unread?.add(composite)
        list.push(composite)
        if (Array.isArray(frame.header)) list.push(frame.header.slice(1))
        break
      }
      case T.CLASSDEF: {
        i++
        const id = expect(T.CLASSDEF_ID).trim()
        list.push({ type: 'classDef', id, css: expect(T.CLASSDEF_STYLEOPTS).trim() })
        break
      }
      case T.CLASS: {
        i++
        const id = expect(T.CLASSENTITY_IDS).trim()
        const statement: Block = { type: 'applyClass', id, styleClass: expect(T.STYLECLASS).trim() }
        db.offsets?.set(statement, starts[begin]!)
        list.push(statement)
        break
      }
      case T.STYLE: {
        i++
        const id = expect(T.STYLE_ENTITY_IDS).trim()
        const statement: Block = { type: 'applyStyles', id, stylesStr: expect(T.STYLE_DEFINITION_DATA).trim() }
        db.offsets?.set(statement, starts[begin]!)
        list.push(statement)
        break
      }
      case T.EOF:
        if (open.length > 0) fail(STATEMENT_START + ", 'end'")
        if (list.length === 0) fail(STATEMENT_START)
        // Mermaid loses a block that only a composite header's link names.
        for (const target of targets) if (declared.has(target.id)) db.mentions?.add(target)
        else db.unread?.add(target)
        db.setHierarchy(closeDocument(list))
        return
      default:
        fail(list.length === 0 ? STATEMENT_START : STATEMENT_START + (open.length > 0 ? ", 'end'" : ", 'EOF'"))
    }
  }
}
