import { rectangleFromSize, type Rectangle } from './shared/rectangle.ts'
import type { FlowchartImageFrame } from './types.ts'

// ============================================================================
// Flowchart image and icon nodes (`A@{ img: "…", label: "…", pos, w, h,
// constraint }`, `A@{ icon: "…", form, label: "…", pos, h }`).
//
// One owner for the box a media node reserves: the picture or icon area and
// the label are stacked, never overlapped, and node sizing, label placement,
// the drawn media and the public label bounds all read this geometry.
// ============================================================================

/** Picture side used when the author gives neither `w` nor `h`. The renderer
 * never fetches the image, so it has no natural size to fall back on. */
export const DEFAULT_FLOWCHART_IMAGE_SIZE = 60
/** Space between picture and label; upstream's image shape uses the same. */
export const FLOWCHART_IMAGE_LABEL_GAP = 8
const MAX_FLOWCHART_IMAGE_SIZE = 2048

function imageDimension(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  if (typeof value === 'string' && !/^\s*\d+(?:\.\d+)?\s*(?:px)?\s*$/i.test(value)) return undefined
  const size = Number.parseFloat(String(value))
  return Number.isFinite(size) && size > 0 ? Math.min(size, MAX_FLOWCHART_IMAGE_SIZE) : undefined
}

/** Read `w`/`h`/`pos`/`constraint` from an image node's metadata. A missing
 * side follows the given one (a square, as an unknown aspect ratio is); with
 * neither, the picture area is the default square. */
export function flowchartImageFrame(entries: ReadonlyMap<string, unknown>): FlowchartImageFrame {
  const w = imageDimension(entries.get('w'))
  const h = imageDimension(entries.get('h'))
  const pos = String(entries.get('pos') ?? '').trim()
  const constraint = String(entries.get('constraint') ?? '').trim()
  return {
    width: w ?? h ?? DEFAULT_FLOWCHART_IMAGE_SIZE,
    height: h ?? w ?? DEFAULT_FLOWCHART_IMAGE_SIZE,
    // Upstream places the label above only for `t`; anything else is below.
    pos: pos === 't' ? 't' : 'b',
    constraint: constraint === 'on' ? 'on' : 'off',
  }
}

/** Icon side when the author gives no `w`/`h`; upstream's icon shapes use it. */
export const DEFAULT_FLOWCHART_ICON_SIZE = 48

/** Read an icon node's square area from its metadata as upstream sizes the
 * icon: the larger of `w` and `h`, each defaulting to 48. `pos: t` puts the
 * label above the icon; anything else below. */
export function flowchartIconFrame(entries: ReadonlyMap<string, unknown>): FlowchartImageFrame {
  const size = Math.max(imageDimension(entries.get('w')) ?? DEFAULT_FLOWCHART_ICON_SIZE, imageDimension(entries.get('h')) ?? DEFAULT_FLOWCHART_ICON_SIZE)
  return { width: size, height: size, pos: String(entries.get('pos') ?? '').trim() === 't' ? 't' : 'b', constraint: 'on' }
}

/** An empty label (`label: ""`) measures one blank line; it takes no room. */
function drawnLabel(label: { width: number; height: number }): { width: number; height: number } {
  return label.width > 0 ? label : { width: 0, height: 0 }
}

/** The content box (picture plus label) a node's shape must enclose. */
export function flowchartImageContent(frame: FlowchartImageFrame, measured: { width: number; height: number }): { width: number; height: number } {
  const label = drawnLabel(measured)
  const gap = label.height > 0 ? FLOWCHART_IMAGE_LABEL_GAP : 0
  return { width: Math.max(frame.width, label.width), height: frame.height + gap + label.height }
}

export interface FlowchartImagePlacement {
  /** The reserved picture area in diagram coordinates. */
  image: Rectangle
  /** Vertical centre of the label, which keeps the node's horizontal centre. */
  labelCenterY: number
}

/** Place picture and label inside a positioned node, centred as one stack. */
export function flowchartImagePlacement(
  node: { x: number; y: number; width: number; height: number },
  frame: FlowchartImageFrame,
  measured: { width: number; height: number },
): FlowchartImagePlacement {
  const label = drawnLabel(measured)
  const content = flowchartImageContent(frame, label)
  const top = node.y + (node.height - content.height) / 2
  const gap = content.height - frame.height - label.height
  const imageY = frame.pos === 't' ? top + label.height + gap : top
  const labelCenterY = frame.pos === 't' ? top + label.height / 2 : top + frame.height + gap + label.height / 2
  return {
    image: rectangleFromSize(node.x + (node.width - frame.width) / 2, imageY, frame.width, frame.height),
    labelCenterY,
  }
}
