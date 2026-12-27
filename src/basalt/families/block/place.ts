/** Block placement on Basalt's slab: every block's text measured and its
 * cell sized for its shape, the authored grid and spans laid out by the
 * shared grid kernel (`block/grid.ts`, which ASCII also reads), and each
 * placed cell written to the slab as a node or frame box owned by its
 * identity. */
import { arrowMask, arrowSize } from '../../../block/arrows.ts'
import { type Cell, layout as layoutGrid } from '../../../block/grid.ts'
import { blockMarkers, blockMarkerTerminal } from '../../../block/markers.ts'
import { blockTextPlan } from '../../../block/text.ts'
import type { Block } from '../../../block/types.ts'
import { preparePixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { authoredFontSize, checkedAuthoredStyle, parseStyleProps } from '../../../shared/style-props.ts'
import { diagramTitleBand, type DiagramTitleBand } from '../../../styles.ts'
import { createPlacedLayout, placeBox, type PlacedLayout } from '../../kits/placed/layout.ts'
import type { BlockModel } from './model.ts'

/** A placed block's authored and measured parts; its geometry is its box row. */
export interface BlockCell {
  id: string
  block: Block
  parentId?: string
  label: PixelTextBlock
  style: Record<string, string>
}

export interface BlockPlacement {
  layout: PlacedLayout
  /** By model.blocks index, as `layout.boxes`. */
  cells: BlockCell[]
  edgeLabels: PixelTextBlock[]
  /** Outer padding, the title band and the grid's size. */
  pad: number
  band?: DiagramTitleBand
  bounds: { width: number; height: number }
  width: number
}

interface View extends Cell {
  block: Block
  label: PixelTextBlock
  style: Record<string, string>
}

const ANGLED = ['diamond', 'hexagon', 'lean_right', 'lean_left', 'trapezoid', 'inv_trapezoid']
const ROUND = ['circle', 'doublecircle']

export function placeBlocks(model: BlockModel): BlockPlacement {
  const { body, options, style, styleFace: face, config } = model, pad = options.padding ?? 32
  const edgeLabels = body.edges.map(edge => preparePixelText(blockTextPlan(edge.label ?? ''), { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, maxWidth: 320, transform: style.edgeTextTransform, letterSpacing: style.edgeLetterSpacing }))
  let terminalLead = 0
  for (const edge of body.edges) terminalLead = Math.max(terminalLead,
    blockMarkerTerminal(blockMarkers[`${edge.arrowTypeStart}:start`]?.id, style.lineWidth, 'start'),
    blockMarkerTerminal(blockMarkers[`${edge.arrowTypeEnd}:end`]?.id, style.lineWidth, 'end'))
  const gap = Math.max(terminalLead ? 2 * (terminalLead + style.edgeBendRadius) : 0, typeof config.padding === 'number' && config.padding >= 0 ? Math.min(config.padding, 200) : 20, ...edgeLabels.filter(b => b.text).map(b => b.width + 40))
  const classes = new Map(body.classDefs.map(d => [d.id, d]))
  // The grid's root and a space draw no text, so they share one empty block.
  const blank = preparePixelText('', { fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight })
  const make = (block: Block): View => {
    const composite = block.type === 'composite', root = block === body.root, space = block.type === 'space'
    const declarations = [...(classes.get('default')?.styles ?? []), ...(block.classes ?? []).flatMap(name => classes.get(name)?.styles ?? []), ...(block.styles ?? [])]
    // The root and a space draw nothing, so nothing they are styled with is read.
    const props = root || space ? {} : checkedAuthoredStyle(parseStyleProps(declarations.join(',')), `style ${block.id}`),
      fontSize = authoredFontSize(props, `style ${block.id}`) ?? (composite ? style.groupHeaderFontSize : style.nodeLabelFontSize)
    const authoredWeight = props['font-weight']?.trim().toLowerCase(),
      fontWeight = authoredWeight === undefined ? (composite ? style.groupHeaderFontWeight : style.nodeLabelFontWeight) : authoredWeight === 'normal' ? 400 : authoredWeight === 'bold' ? 700 : Number(authoredWeight)
    if (!Number.isFinite(fontWeight) || fontWeight < 1 || fontWeight > 1000) throw new Error(`style ${block.id}: font-weight must be normal, bold, or a number from 1 to 1000`)
    const label = root || space ? blank : preparePixelText(blockTextPlan(block.label ?? (composite ? '' : block.id)), {
      fontSize, fontWeight, maxWidth: 320,
      transform: composite ? style.groupTextTransform : style.nodeTextTransform,
      letterSpacing: composite ? style.groupLetterSpacing : style.nodeLetterSpacing,
      fontFamily: composite ? (style.groupFont ?? options.font) : options.font,
    })
    let nw = Math.max(80, label.width + (composite ? style.groupLabelPaddingX : style.nodePaddingX) * 2),
      nh = Math.max(44, label.height + (composite ? style.groupPaddingY : style.nodePaddingY) * 2)
    if (ANGLED.includes(block.type ?? '')) { nw += 48; nh += 24 }
    if (ROUND.includes(block.type ?? '')) nw = nh = Math.max(nw, nh)
    if (block.type === 'cylinder') nh += 24
    if (block.type === 'block_arrow') { const s = arrowSize(arrowMask(block.directions), label.width, label.height); nw = s.w; nh = s.h }
    if (space) { nw = 40; nh = 24 }
    const head = composite && label.text ? label.height + 16 : 0
    return {
      block, label, style: props, children: [], columns: block.columns ?? -1, span: block.widthInColumns ?? 1, space, head,
      insetX: face?.group?.paddingX, insetY: face?.group?.paddingY, nw: root ? 0 : nw, nh: root ? 0 : nh,
      col: 0, row: 0, cols: 0, heights: [], x: 0, y: 0, w: 0, h: 0,
    }
  }
  // The model lists blocks parents first, as the grid wants its tree.
  const root = make(body.root), placed: View[] = []
  for (const { block, parent } of model.blocks) {
    const view = make(block)
    ;(parent === undefined ? root : placed[parent]!).children.push(view)
    placed.push(view)
  }
  const bounds = layoutGrid(root, gap), band = diagramTitleBand(body.title, style)
  const width = Math.max(bounds.width + pad * 2, (band?.width ?? 0) + pad * 2), titleHeight = band?.height ?? 0
  const ox = pad + (width - pad * 2 - bounds.width) / 2, oy = pad + titleHeight
  const layout = createPlacedLayout(model.identities, 'block-canvas', body.edges.length)
  const cells = placed.map((v, index): BlockCell => {
    let w = v.w, h = v.h
    if (ROUND.includes(v.block.type ?? '')) w = h = Math.min(v.w, v.h)
    const { parentId } = model.blocks[index]!
    placeBox(layout, model.blockOwners[index]!, v.block.type === 'composite' ? 'group' : 'node', v.x - w / 2 + ox, v.y - h / 2 + oy, w, h)
    return { id: v.block.id, block: v.block, ...(parentId === undefined ? {} : { parentId }), label: v.label, style: v.style }
  })
  return { layout, cells, edgeLabels, pad, ...(band ? { band } : {}), bounds, width }
}
