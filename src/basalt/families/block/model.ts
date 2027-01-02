/** The Block family's admitted request on Basalt: the typed body parsed as
 * the Block layout hook parses it, its resolved style, the family config and
 * the request's identity table. Every later stage reads this model. */
import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { type BlockStyles, readBlockDiagram } from '../../../block/parser.ts'
import type { Block, BlockBody } from '../../../block/types.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { assertBlockDiagramWork } from '../../../shared/family-work-limits.ts'
import { authoredFamilySource } from '../../../shared/family-parser-lines.ts'
import { resolveRenderStyle, type ResolvedRenderStyle } from '../../../styles.ts'
import type { RenderOptions } from '../../../types.ts'
import { createIdentityTable } from '../../core/ids.ts'
import type { IdentityTable } from '../../core/tables.ts'

export interface BlockModel {
  body: BlockBody
  styles: BlockStyles
  options: RenderOptions
  style: ResolvedRenderStyle
  styleFace?: Readonly<InternalStyleFace>
  config: Record<string, unknown>
  identities: IdentityTable
  /** Every block under the root, parents before children, in the order the
   * grid places them; their identity rows by the same index. */
  blocks: Array<{ block: Block; parentId?: string; parent?: number }>
  blockOwners: number[]
  /** Identity rows of body.edges, by index. */
  edgeOwners: number[]
}

/** Parse exactly as the Block family's request does, then build the model. */
export function admitBlockModel(ctx: FamilyLayoutContext): BlockModel {
  const read = readBlockDiagram(authoredFamilySource(ctx.source).familyLines), body = read.body
  body.title ??= frontmatterTitle(ctx.source.frontmatter)
  body.accessibilityTitle = ctx.source.accessibility.title
  body.accessibilityDescription = ctx.source.accessibility.descr
  return blockModel(read, ctx.renderOptions, ctx.source.originalText, ctx.styleFace, ctx.source.config.block as Record<string, unknown> | undefined)
}

export function blockModel({ body, styles }: Pick<BlockModel, 'body' | 'styles'>, options: RenderOptions = {}, source = '', styleFace?: Readonly<InternalStyleFace>, config: Record<string, unknown> = {}): BlockModel {
  assertBlockDiagramWork(body)
  const identities = createIdentityTable(source), blocks: BlockModel['blocks'] = [], blockOwners: number[] = []
  // Breadth first from the root, as the grid places them; `parent` is the
  // parent's index in `blocks`, absent under the root.
  const pending: Array<{ block: Block; at?: number }> = [{ block: body.root }]
  for (let i = 0; i < pending.length; i++) {
    const { block, at } = pending[i]!
    for (const child of block.children ?? []) {
      const owner = identities.intern({ id: child.id, role: child.type === 'composite' ? 'group' : 'node', ...(at === undefined ? {} : { parent: blockOwners[at]! }) })
      pending.push({ block: child, at: blocks.length })
      blocks.push({ block: child, ...(at === undefined ? {} : { parentId: block.id, parent: at }) }); blockOwners.push(owner)
    }
  }
  const endpoint = (id: string | undefined) => id === undefined ? undefined : identities.find(id, 'node') ?? identities.find(id, 'group')
  const edgeOwners = body.edges.map(edge => identities.intern({ id: edge.id, role: 'edge', from: endpoint(edge.start), to: endpoint(edge.end) }))
  return { body, styles, options, style: resolveRenderStyle(options, undefined, styleFace), ...(styleFace ? { styleFace } : {}), config, identities, blocks, blockOwners, edgeOwners }
}
