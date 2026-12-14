import { parserObservationActive, observeParserMutation } from '../shared/parser-observation.ts'
import { assertDiagramWorkLimit } from '../shared/diagram-limits.ts'
// Adapted from Pele (458322a5b8abb1ae57ddf127c32017ab9fb14a92), copyright (c) 2026 kepano.
// MIT license; see pele-license.txt in this directory.
import type { Block, BlockClassDef, BlockModel, Statement } from './types.ts'
export interface BlockDbOptions {
  warn?: (message: string) => void
}
export function typeStr2Type(typeStr: string | undefined): string {
  switch (typeStr) {
    case '[]':
      return 'square'
    case '()':
      return 'round'
    case '(())':
      return 'circle'
    case '>]':
      return 'rect_left_inv_arrow'
    case '{}':
      return 'diamond'
    case '{{}}':
      return 'hexagon'
    case '([])':
      return 'stadium'
    case '[[]]':
      return 'subroutine'
    case '[()]':
      return 'cylinder'
    case '((()))':
      return 'doublecircle'
    case '[//]':
      return 'lean_right'
    case '[\\\\]':
      return 'lean_left'
    case '[/\\]':
      return 'trapezoid'
    case '[\\/]':
      return 'inv_trapezoid'
    case '<[]>':
      return 'block_arrow'
    default:
      return 'na'
  }
}
export function edgeStrToEdgeData(typeStr: string): string {
  switch (typeStr.trim().slice(-1)) {
    case 'x':
      return 'arrow_cross'
    case 'o':
      return 'arrow_circle'
    case '>':
      return 'arrow_point'
    default:
      return ''
  }
}
export function edgeStrToEdgeStartData(typeStr: string): string {
  switch (typeStr.trim().charAt(0)) {
    case 'x':
      return 'arrow_cross'
    case 'o':
      return 'arrow_circle'
    case '<':
      return 'arrow_point'
    default:
      return 'arrow_open'
  }
}
export function edgeStrToThickness(typeStr: string): string {
  return typeStr.includes('==') ? 'thick' : 'normal'
}
export function edgeStrToPattern(typeStr: string): string {
  return typeStr.includes('.-') ? 'dotted' : 'solid'
}
interface Frame {
  list: Block[]
  at: number
  parent: Block
  // The parent's own children array: every declaration of one block adds to it in source order.
  children: Block[]
  columns: number
  // The declaration these statements belong to (the parent itself, or a later declaration of it).
  declaration: Block
  // The later declaration whose children join an earlier block that Mermaid read, if these
  // statements are its: Mermaid drops them.
  merged: Block | undefined
}
function frame(statements: Statement[], parent: Block, declaration = parent, merged?: Block): Frame {
  const list = statements.flat()
  let columns = -1
  for (const block of list) {
    if (block.type === 'column-setting') {
      columns = block.columns ?? -1
      break
    }
  }
  return { list, at: 0, parent, children: (parent.children ??= []), columns, declaration, merged }
}
export type Redeclared = 'children' | 'width' | 'shape' | 'columns'
/** A name a `class` or `style` line gives, whether pinned Mermaid has read a declaration of it above
 * the line (`early` where not), and how Mermaid reads the line: it drops the block the name declares
 * later (`drops`), does not find a block it has (`misses`), or fails the diagram (`rejects`). */
export interface StyleTarget {
  statement: Block
  id: string
  kind: 'class' | 'style'
  early: boolean
  mermaid?: 'drops' | 'misses' | 'rejects'
}
export class BlockDb implements BlockModel {
  type = 'block' as const
  title: string | undefined
  root: Block = { id: 'root', type: 'composite', children: [], columns: -1 }
  blocks: Block[] = []
  edges: Block[] = []
  classes = new Map<string, BlockClassDef>()
  // Mermaid keeps the root in here too, which makes a block called `root` vanish. Here it stays out.
  byId = new Map<string, Block>()
  typeStr2Type = typeStr2Type
  edgeStrToEdgeData = edgeStrToEdgeData
  edgeStrToEdgeStartData = edgeStrToEdgeStartData
  edgeStrToThickness = edgeStrToThickness
  edgeStrToPattern = edgeStrToPattern
  private warn: ((message: string) => void) | undefined
  // Ids that a class or style statement named before any block had them.
  private pending = new Set<string>()
  // Composite-header link targets that a statement elsewhere declares. They place nothing; their
  // shape and label fill in only what that declaration leaves unsaid (no shape, or no label written).
  mentions = new WeakSet<Block>()
  private mentioned = new Map<string, Block>()
  // Declarations that wrote a label, so a header mention does not replace it.
  private labelled = new WeakSet<Block>()
  // Where each statement block starts in the source, when the parser says.
  offsets = new WeakMap<Block, number>()
  // Declarations Mermaid does not read as blocks of their own: all but the last node of a statement
  // with more than one link as Mermaid splits it (see startsMermaidStatement in the parser), a
  // composite whose header carries a link, and a block only that link names.
  unread = new WeakSet<Block>()
  // Source offsets of the node statements in which Mermaid reads a statement with more than one link.
  chains: number[] = []
  // The last declaration of each block that Mermaid reads with a type, and that type: a later
  // declaration Mermaid does not read can still change the block object ours keeps.
  private typedLast = new Map<string, { declaration: Block; type: string }>()
  // Blocks with a declaration Mermaid reads; a later one is no block of its own to Mermaid.
  private readIds = new Set<string>()
  // Mermaid's width for each block (its first read declaration's), and the declaration ours takes it from.
  private firstWidth = new Map<string, number>()
  private widthFrom = new Map<string, Block>()
  // The first declaration of each block that Mermaid reads, the columns Mermaid takes from it, and
  // the declaration whose `columns` ours draws. Keyed by the block ours keeps, not its id: the
  // diagram root sets columns too, and its id `root` is one an author may give a composite.
  private firstRead = new Map<Block, Block>()
  private firstColumns = new Map<Block, number>()
  private columnsFrom = new Map<Block, Block>()
  // Later declarations that gave a block children, a width or the columns ours draws, and the leaf
  // shape that Mermaid draws where ours keeps a composite. Mermaid keeps only the first declaration's width and columns, drops
  // a later one's children, and takes a block's type from the last declaration it reads that has one.
  redeclared = new Map<Block, { id: string; what: Set<Redeclared> }>()
  private redeclare(declaration: Block, id: string, what: Redeclared): void {
    let found = this.redeclared.get(declaration)
    if (!found) this.redeclared.set(declaration, (found = { id, what: new Set() }))
    found.what.add(what)
  }
  private fillIn(block: Block, mention: Block): void {
    if (block.type === 'na' && mention.type !== 'na') {
      block.type = mention.type
      block.directions = mention.directions
    }
    if (!this.labelled.has(block) && mention.label) {
      block.label = mention.label
      this.labelled.add(block)
    }
  }
  private workIds = new Set<string>()

  private admitNode(id: string): void {
    if (this.workIds.has(id)) return
    assertDiagramWorkLimit('nodes', this.workIds.size + 1)
    this.workIds.add(id)
  }
  private edgeCount = new Map<string, number>()
  private ids = 0
  private colors = 0
  reservedIds = new Set<string>()
  constructor(options: BlockDbOptions = {}) {
    this.warn = options.warn
  }
  // Mermaid's ids are random. These are counted, so the same text always gives the same output.
  generateId(): string {
    let value: string
    do value = 'block_generated_' + ++this.ids
    while (this.reservedIds.has(value) || this.byId.has(value))
    this.reservedIds.add(value)
    if (parserObservationActive('block')) observeParserMutation('block', 'generate-id', value)
    return value
  }
  addStyleClass(id: string, styleAttributes = ''): void {
    let found = this.classes.get(id)
    if (!found) {
      found = { id, styles: [], textStyles: [] }
      this.classes.set(id, found)
    }
    for (const attribute of styleAttributes.split(',')) {
      const semi = attribute.indexOf(';')
      const fixed = (semi === -1 ? attribute : attribute.slice(0, semi) + attribute.slice(semi + 1)).trim()
      if (attribute.includes('color')) found.textStyles.push(fixed.replace('fill', 'bgFill').replace('color', 'fill'))
      found.styles.push(fixed)
      if (parserObservationActive('block')) observeParserMutation('block', 'define-class', { id, attribute: fixed })
    }
  }
  // Mermaid looks the whole list up as one name, so it fails on `style a, b` and on a name it has not
  // read a declaration of yet. Here each name is styled, and a block declared later takes the style.
  addStyle2Node(itemIds: string, styles = '', statement?: Block): void {
    const list = styles.replace(/;\s*$/, '').split(',')
    const rejects = itemIds.includes(',') || !this.mermaidIds.has(itemIds)
    for (const raw of itemIds.split(',')) {
      const id = raw.trim()
      this.named(id).styles = list
      if (statement) this.styleTargets.push({ statement, id, kind: 'style', early: !this.readIds.has(id), ...(rejects ? { mermaid: 'rejects' as const } : {}) })
      if (parserObservationActive('block')) observeParserMutation('block', 'set-node-style', { id, styles: list })
    }
  }
  // Mermaid looks each id up before trimming it, so `class a, b hot` misses b, and makes an empty block
  // of each name it does not find: a later declaration of that name is then no block of its own. Here
  // the name is trimmed first, and a block declared later takes the class.
  setCssClass(itemIds: string, cssClassName: string, statement?: Block): void {
    for (const raw of itemIds.split(',')) {
      const id = raw.trim()
      const target: StyleTarget | undefined = statement && { statement, id, kind: 'class', early: !this.readIds.has(id) }
      if (raw !== id || !this.mermaidIds.has(id)) {
        if (target && this.mermaidIds.has(id)) target.mermaid = 'misses'
        else if (target) this.early.set(id, target)
        this.mermaidIds.add(id)
      }
      if (target) this.styleTargets.push(target)
      ;(this.named(id).classes ??= []).push(cssClassName)
      if (parserObservationActive('block')) observeParserMutation('block', 'add-node-class', { id, className: cssClassName })
    }
  }
  // The names pinned Mermaid's database holds as the statements are read: the root, each block it
  // reads a declaration of, and the empty block a `class` line makes of a name it does not find.
  private mermaidIds = new Set<string>(['root'])
  // Names a `class` line gave Mermaid an empty block for: Mermaid draws no later declaration of them.
  private early = new Map<string, StyleTarget>()
  // Every name each `class` and `style` line gives, in source order.
  styleTargets: StyleTarget[] = []
  // A class or style for a name not yet declared waits for the block; one for a name nothing declares
  // has no effect.
  private named(id: string): Block {
    let block = this.byId.get(id)
    if (block === undefined) {
      this.admitNode(id)
      block = { id, type: 'na', children: [] }
      this.byId.set(id, block)
      this.pending.add(id)
    }
    return block
  }
  /** Whether Mermaid reads a declaration of this name anywhere in the source. */
  reads(id: string): boolean {
    return this.readIds.has(id)
  }
  unresolvedStyleTargets(): string[] {
    return [...this.pending]
  }
  setHierarchy(statements: Statement[]): void {
    const stack = [frame(statements, this.root)]
    this.firstRead.set(this.root, this.root)
    while (stack.length > 0) {
      const f = stack[stack.length - 1]!
      if (f.at === f.list.length) {
        if (parserObservationActive('block')) observeParserMutation('block', 'set-children', { id: f.parent.id, children: f.children.map(n => n.id) })
        stack.pop()
        continue
      }
      const block = f.list[f.at++]!
      if (f.columns > 0 && block.type !== 'column-setting' && typeof block.widthInColumns === 'number' && block.widthInColumns > f.columns) {
        this.warn?.(`Block ${block.id} width ${block.widthInColumns} exceeds configured column width ${f.columns}`)
      }
      switch (block.type) {
        case 'classDef':
          this.addStyleClass(block.id, block.css)
          continue
        case 'applyClass':
          this.setCssClass(block.id, block.styleClass ?? '', block)
          continue
        case 'applyStyles':
          if (block.stylesStr) this.addStyle2Node(block.id, block.stylesStr, block)
          continue
        case 'column-setting': {
          // Mermaid takes a block's columns from the first declaration it reads (its last `columns`
          // line there) and ignores a later one's. Ours keeps those too, and a later declaration's
          // `columns` where no earlier declaration of the block wrote one; it never replaces one.
          const from = this.columnsFrom.get(f.parent)
          if (this.firstRead.get(f.parent) === f.declaration) this.firstColumns.set(f.parent, block.columns ?? -1)
          if (f.merged && from !== undefined && from !== f.declaration) continue
          this.columnsFrom.set(f.parent, f.declaration)
          f.parent.columns = block.columns ?? -1
          if (parserObservationActive('block')) observeParserMutation('block', 'set-columns', { id: f.parent.id, columns: f.parent.columns })
          continue
        }
        case 'edge': {
          assertDiagramWorkLimit('edges', this.edges.length + 1)
          const count = (this.edgeCount.get(block.id) ?? 0) + 1
          this.edgeCount.set(block.id, count)
          block.id = count + '-' + block.id
          this.edges.push(block)
          if (parserObservationActive('block')) observeParserMutation('block', 'add-edge', block)
          continue
        }
      }
      if (this.mentions.has(block)) {
        // A class or style line leaves a placeholder that the declaration replaces.
        const known = this.pending.has(block.id) ? undefined : this.byId.get(block.id)
        if (known) this.fillIn(known, block)
        else if (!this.mentioned.has(block.id)) this.mentioned.set(block.id, block)
        continue
      }
      // A composite opened by a bare `block` has no id of its own.
      block.id ??= this.generateId()
      if (block.type !== 'space') this.admitNode(block.id)
      if (block.label) this.labelled.add(block)
      else block.label = block.type === 'composite' ? '' : block.id
      const known = this.byId.get(block.id)
      const fresh = known === undefined || this.pending.delete(block.id)
      const mention = fresh ? this.mentioned.get(block.id) : undefined
      if (mention) this.fillIn(block, mention)
      // Mermaid takes a block's width, children and columns from the first declaration it reads.
      const superseded = this.readIds.has(block.id) || this.unread.has(block)
      if (!superseded) {
        this.firstWidth.set(block.id, block.widthInColumns ?? 1)
        this.firstRead.set(fresh ? block : known!, block)
      }
      if (!this.unread.has(block)) {
        this.readIds.add(block.id)
        this.mermaidIds.add(block.id)
        const early = this.early.get(block.id)
        if (early) early.mermaid = 'drops'
        this.early.delete(block.id)
      }
      if (fresh) this.widthFrom.set(block.id, block)
      if (!fresh) {
        // A block declared again keeps what the author gave it: a later width and children, and a
        // composite keeps its children when a later statement gives it a leaf shape.
        if (block.type !== 'na' && (known.type !== 'composite' || block.type === 'composite')) known.type = block.type
        if (block.label !== block.id) known.label = block.label
        if (block.widthInColumns !== undefined && block.widthInColumns !== 1 && block.widthInColumns !== known.widthInColumns) {
          known.widthInColumns = block.widthInColumns
          this.widthFrom.set(block.id, block)
        }
      } else {
        if (known) {
          block.classes = known.classes
          block.styles = known.styles
        }
        if (block.type === 'composite') block.colorIndex = this.colors++
        this.byId.set(block.id, block)
      }
      if (block.type !== 'na' && block.type !== 'space' && !this.unread.has(block)) this.typedLast.set(block.id, { declaration: block, type: block.type! })
      if (parserObservationActive('block')) observeParserMutation('block', 'upsert-block', { parentId: f.parent.id, block: this.byId.get(block.id) })
      const inner = block.children
      block.children = []
      if (block.type === 'space') {
        const width = block.width ?? 1
        assertDiagramWorkLimit('nodes', this.workIds.size + Math.max(width, 0))
        if (f.merged && width > 0) this.redeclare(f.merged, f.parent.id, 'children')
        for (let j = 0; j < width; j++) {
          const copy = { ...block, id: block.id + '-' + j, width: 1, children: [] }
          this.admitNode(copy.id)
          this.byId.set(copy.id, copy)
          f.children.push(copy)
          if (parserObservationActive('block')) observeParserMutation('block', 'attach-space', { parentId: f.parent.id, block: copy })
        }
      } else if (fresh) {
        if (f.merged) this.redeclare(f.merged, f.parent.id, 'children')
        f.children.push(block)
        if (parserObservationActive('block')) observeParserMutation('block', 'attach-child', { parentId: f.parent.id, block })
      }
      if (inner && inner.length > 0) stack.push(fresh ? frame(inner, block) : frame(inner, known!, block, superseded ? block : undefined))
    }
    for (const [id, from] of this.widthFrom) {
      const first = this.firstWidth.get(id)
      if (first !== undefined && first !== (this.byId.get(id)!.widthInColumns ?? 1)) this.redeclare(from, id, 'width')
    }
    // A composite with children that ours lays out in columns Mermaid does not use for it.
    for (const [block, from] of this.columnsFrom) {
      if (block.type === 'composite' && block.children?.length && (block.columns ?? -1) !== (this.firstColumns.get(block) ?? -1)) this.redeclare(from, block.id, 'columns')
    }
    for (const [id, last] of this.typedLast) if (last.type !== 'composite' && this.byId.get(id)?.type === 'composite') this.redeclare(last.declaration, id, 'shape')
    this.blocks = this.root.children ?? []
    if (parserObservationActive('block')) observeParserMutation('block', 'complete-hierarchy', { root: this.root, edges: this.edges, classes: this.classes })
  }
}
