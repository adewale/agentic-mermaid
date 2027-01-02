import { describe, expect, test } from 'bun:test'

import { renderAsync } from '@resvg/resvg-js'
import { sketchEvidenceRendererOf } from '../scene/sketch-evidence.ts'
import { inspectSketchedScenePaintGeometry } from '../scene/inspection.ts'
import { certifyDirectPaint } from '../scene/paint-certification.ts'
import * as marks from '../scene/marks.ts'
import type { StyleBackend } from '../scene/backend.ts'
import { PAINT_MARGIN } from '../scene/paint-margin.ts'
import { HybridBackend } from '../scene/hybrid-backend.ts'
import { createSketchBackend, RoughBackend, writeSketchInk } from '../scene/rough-backend.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import { renderMermaidSVG } from '../index.ts'
import { getFamily, type BuiltinFamilyId } from '../agent/families.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { sceneNodeSerialization } from '../scene/serialization.ts'
import { visitSceneNodes } from '../scene/walk.ts'
import type { Geometry, ShapeMark } from '../scene/ir.ts'
import { inferBackend, knownStyleDescriptors } from '../scene/style-registry.ts'
import { geometryBounds } from '../scene/bounds.ts'
import { resolvedColorValue } from '../theme.ts'
import type { RenderOptions } from '../types.ts'
import '../index.ts'

describe('styled backend paint fallback', () => {
  test.each(['packet', 'kanban', 'requirement', 'block', 'ishikawa', 'mindmap'] as const)('%s primary surfaces share their semantic container sketch treatment', (family: BuiltinFamilyId) => {
    const request = resolveRenderRequestForExecution(getFamily(family)!.example, { embedFontImport: false }, 'svg'),
      scene = getFamily(family)!.lowerScene!({ positioned: positionResolvedFamily(family, request).positioned, colors: request.appearance.colors, resolved: { renderOptions: request.renderOptions, styleFace: request.appearance.face, familyConfig: request.familyConfig, familyAppearance: request.appearance.family } }),
      surfaces: ShapeMark[] = []
    visitSceneNodes(scene.parts, node => {
      if (node.kind !== 'group' || (node.role !== 'node' && node.role !== 'group')) return
      const surface = node.children.find(child => child.node.kind === 'shape')?.node
      if (surface?.kind !== 'shape') return
      expect(surface.owner).toEqual({ id: node.identity!.id, role: node.role })
      expect(surface.role).toBe(node.role)
      expect(surface.identity).toBeUndefined()
      surfaces.push(surface)
    })
    expect(surfaces.length).toBeGreaterThan(0)
    for (const surface of surfaces) {
      const draw = (seed: number) => RoughBackend.drawNode(surface, { seed, style: { stroke: 'jittered', fill: 'hachure', strokeWidth: 1.5 } })
      expect(draw(17)).not.toBe(sceneNodeSerialization(surface))
      expect(draw(17)).toContain('<path')
      expect(draw(17)).toBe(draw(17))
      expect(draw(18)).not.toBe(draw(17))
      expect(draw(17)).not.toContain('data-id=')
    }
    visitSceneNodes(scene.parts, node => {
      if (node.kind === 'shape' && node.role === 'chrome') expect(RoughBackend.drawNode(node, { seed: 17, style: { stroke: 'jittered' } })).toBe(sceneNodeSerialization(node))
    })
  })

  test('uses semantic stroke paint for class-only connectors', () => {
    const connector = marks.connector({
      id: 'series-line',
      role: 'series',
      geometry: {
        kind: 'path',
        d: 'M 0 0 L 50 50',
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 50 },
        ],
      },
      lineStyle: 'solid',
      paint: {
        stroke: '#ff0000',
        strokeWidth: '3',
      },
    })

    const svg = RoughBackend.drawNode(connector, {
      seed: 7,
      style: { stroke: 'jittered', strokeWidth: 1.5 },
    })

    expect(svg).toContain('stroke="#ff0000"')
    expect(svg).not.toContain('stroke="var(--_line)"')
    expect(svg).toContain('stroke-opacity="0"')
  })

  test('uses semantic fill paint for class-only fill shapes', () => {
    const bar = marks.shape({
      id: 'bar',
      role: 'bar',
      geometry: {
        kind: 'rect',
        x: 10,
        y: 10,
        width: 30,
        height: 20,
      },
      paint: {
        fill: '#00aa00',
      },
    })

    const svg = RoughBackend.drawNode(bar, {
      seed: 11,
      style: { stroke: 'jittered', fill: 'hachure', strokeWidth: 1.5 },
    })

    expect(svg).toContain('stroke="#00aa00"')
    expect(svg).not.toContain('class="xychart-bar"')
  })

})

/** A document's pixels, on `background` when given. Rasterized
 * asynchronously: under Bun a synchronous resvg render keeps its image's
 * memory for the life of the process. */
async function rasterize(doc: string, background?: string) {
  const { width, height, pixels } = await renderAsync(doc, { ...(background ? { background } : {}), font: { loadSystemFonts: false } })
  return { width, height, pixels }
}

// Rasterized ink, read back by resvg rather than from the emitted path data.
// The view grows by `grow` user units on every side so ink past the original
// box is drawn, not clipped; the box is in the original user space.
async function inkBox(svg: string, view: { x: number; y: number; w: number; h: number }, grow: number) {
  const scale = 2, open = svg.match(/<svg\b[^>]*>/)![0]
  const grown = svg.replace(open, open.replace(/\s(?:width|height|viewBox)="[^"]*"/g, '')
    .replace('<svg', `<svg width="${(view.w + 2 * grow) * scale}" height="${(view.h + 2 * grow) * scale}" viewBox="${view.x - grow} ${view.y - grow} ${view.w + 2 * grow} ${view.h + 2 * grow}"`))
    // The page backdrop and root background fill the canvas by design.
    .replace(/<rect\b[^>]*data-backdrop="page"[^>]*\/>/g, '')
  const { width, height, pixels } = await rasterize(grown)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (pixels[(y * width + x) * 4 + 3]! < 8) continue
    x0 = Math.min(x0, x / scale); y0 = Math.min(y0, y / scale); x1 = Math.max(x1, (x + 1) / scale); y1 = Math.max(y1, (y + 1) / scale)
  }
  return { x0: x0 + view.x - grow, y0: y0 + view.y - grow, x1: x1 + view.x - grow, y1: y1 + view.y - grow }
}

describe('paint margin', () => {
  // Bowing and jitter grow with a mark's size; on marks this large an
  // unbounded sketch strays well past the margin. A backend may draw a mark
  // it cannot sketch within the margin crisp.
  const strokeWidth = 2
  const large = [
    marks.shape({ id: 'wide', role: 'node', geometry: { kind: 'rect', x: 40, y: 40, width: 3000, height: 40 }, paint: { fill: 'none', stroke: '#000', strokeWidth: String(strokeWidth) } }),
    marks.shape({ id: 'round', role: 'node', geometry: { kind: 'circle', cx: 400, cy: 400, r: 360 }, paint: { fill: 'none', stroke: '#000', strokeWidth: String(strokeWidth) } }),
  ]
  const sketches: Array<[string, StyleBackend, { stroke: 'jittered' | 'freehand'; roughness: number; bowing: number; passes: number }]> = [
    ['rough', RoughBackend, { stroke: 'jittered', roughness: 1.25, bowing: 1.2, passes: 2 }],
    ['hybrid', HybridBackend, { stroke: 'freehand', roughness: 1.25, bowing: 1.2, passes: 2 }],
  ]
  test.each(sketches.flatMap(([name, backend, style]) => large.map(mark => ({ name, backend, style, mark }))))('a $name sketch of a large $mark.identity.id mark inks within the margin of its canonical paint', async ({ backend, style, mark }) => {
    const geometry = mark.geometry as { kind: 'rect'; x: number; y: number; width: number; height: number } | { kind: 'circle'; cx: number; cy: number; r: number }
    const canonical = geometry.kind === 'rect'
      ? { x0: geometry.x, y0: geometry.y, x1: geometry.x + geometry.width, y1: geometry.y + geometry.height }
      : { x0: geometry.cx - geometry.r, y0: geometry.cy - geometry.r, x1: geometry.cx + geometry.r, y1: geometry.cy + geometry.r }
    const view = { x: 0, y: 0, w: canonical.x1 + 40, h: canonical.y1 + 40 }
    for (const seed of [1, 2, 3]) {
      const body = backend.drawNode(mark, { seed, style: { ...style, strokeWidth } })
      const ink = await inkBox(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, view, 40)
      // Sketch strokes may be up to twice the canonical width.
      const allowed = PAINT_MARGIN + strokeWidth * 2
      expect([canonical.x0 - ink.x0, canonical.y0 - ink.y0, ink.x1 - canonical.x1, ink.y1 - canonical.y1].every(stray => stray <= allowed)).toBe(true)
    }
  })

  // A sketcher's paths are measured from their typed data and stroke: one
  // that inks past the margin, or whose data cannot be read, is redrawn by the
  // rough sketch instead of drawn as emitted.
  test.each([
    { name: 'ink past the margin', ink: { d: 'M 0 0 L 400 400', strokeWidth: '1' }, drawn: false },
    { name: 'a stroke too wide for the margin', ink: { d: 'M 40 40 L 140 40', strokeWidth: '60' }, drawn: false },
    { name: 'unreadable data', ink: { d: 'L 40 40', strokeWidth: '1' }, drawn: false },
    { name: 'ink within the margin', ink: { d: 'M 40 40 L 140 40 L 140 80 L 40 80 Z', strokeWidth: '2' }, drawn: true },
  ])('a sketcher path with $name is drawn as emitted: $drawn', ({ ink, drawn }) => {
    const mark = marks.shape({ id: 'card', role: 'node', geometry: { kind: 'rect', x: 40, y: 40, width: 100, height: 40 }, paint: { fill: 'none', stroke: '#000', strokeWidth: '2' } })
    const path = { form: 'line' as const, fill: 'none', stroke: '#000', ...ink }
    const backend = createSketchBackend('emitted', () => [path])
    // The backend appends the mark's hooks and identity before the tag closes.
    expect(backend.drawNode(mark, { seed: 1, style: { stroke: 'jittered', roughness: 1, bowing: 1, passes: 1 } }).includes(writeSketchInk(path).slice(0, -3))).toBe(drawn)
  })

  // Layout reserves the margin, so no backend inks past the canvas, even when
  // the author asks for no canvas padding at all.
  const backends = [['default', undefined], ['rough', 'excalidraw'], ['hybrid', 'freehand']] as const
  test.each(BUILTIN_FAMILY_METADATA.flatMap(family => backends.flatMap(([backend, style]) => [undefined, 0].map(padding => ({ family: family.id, example: family.example, backend, style, padding })))))('$family example stays on its canvas under the $backend backend (padding $padding)', async ({ example, style, padding }) => {
    const svg = renderMermaidSVG(example, { embedFontImport: false, ...(style ? { style } : {}), ...(padding === undefined ? {} : { padding }) })
    const [x, y, w, h] = svg.match(/<svg\b[^>]*\sviewBox="([^"]+)"/)![1]!.split(/[\s,]+/).map(Number)
    const ink = await inkBox(svg, { x: x!, y: y!, w: w!, h: h! }, PAINT_MARGIN * 4)
    expect({ left: ink.x0 >= x!, top: ink.y0 >= y!, right: ink.x1 <= x! + w!, bottom: ink.y1 <= y! + h! }).toEqual({ left: true, top: true, right: true, bottom: true })
  })

  // Families that read a canvas margin from their own config keep the paint
  // margin too, however small the configured value.
  const configured: Array<[BuiltinFamilyId, string]> = [
    ['mindmap', 'mindmap:\n    padding: 0'],
    ['architecture', 'architecture:\n    padding: 0'],
    ['c4', 'c4:\n    diagramMarginX: 0\n    diagramMarginY: 0'],
  ]
  test.each(configured.flatMap(([family, config]) => backends.map(([backend, style]) => ({ family, config, backend, style }))))('$family with a zero configured margin stays on its canvas under the $backend backend', async ({ family, config, style }) => {
    const source = `---\nconfig:\n  ${config}\n---\n${getFamily(family)!.example}`
    const svg = renderMermaidSVG(source, { embedFontImport: false, ...(style ? { style } : {}) })
    const [x, y, w, h] = svg.match(/<svg\b[^>]*\sviewBox="([^"]+)"/)![1]!.split(/[\s,]+/).map(Number)
    const ink = await inkBox(svg, { x: x!, y: y!, w: w!, h: h! }, PAINT_MARGIN * 4)
    expect({ left: ink.x0 >= x!, top: ink.y0 >= y!, right: ink.x1 <= x! + w!, bottom: ink.y1 <= y! + h! }).toEqual({ left: true, top: true, right: true, bottom: true })
  })
})

const LOOKS = knownStyleDescriptors().filter(descriptor => descriptor.kind === 'look').map(descriptor => descriptor.inputName)

/** One piece of a shape, drawn on its own. */
function element(geometry: Geometry, attrs: string): string {
  switch (geometry.kind) {
    case 'rect': return `<rect x="${geometry.x}" y="${geometry.y}" width="${geometry.width}" height="${geometry.height}" rx="${geometry.rx ?? 0}" ry="${geometry.ry ?? geometry.rx ?? 0}" ${attrs}/>`
    case 'ellipse': return `<ellipse cx="${geometry.cx}" cy="${geometry.cy}" rx="${geometry.rx}" ry="${geometry.ry}" ${attrs}/>`
    case 'circle': return `<circle cx="${geometry.cx}" cy="${geometry.cy}" r="${geometry.r}" ${attrs}/>`
    case 'line': return `<line x1="${geometry.x1}" y1="${geometry.y1}" x2="${geometry.x2}" y2="${geometry.y2}" ${attrs}/>`
    case 'polygon': return `<polygon points="${geometry.points.map(p => `${p.x},${p.y}`).join(' ')}" ${attrs}/>`
    case 'path': return `<path d="${geometry.d}" ${attrs}/>`
    default: throw new Error(`unexpected piece ${geometry.kind}`)
  }
}

/** A family's Scene document for a source, and the request it was lowered for. */
function familyScene(family: BuiltinFamilyId, source: string, options: RenderOptions) {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  const scene = getFamily(family)!.lowerScene!({ positioned: positionResolvedFamily(family, request).positioned, colors: request.appearance.colors, resolved: { renderOptions: request.renderOptions, styleFace: request.appearance.face, familyConfig: request.familyConfig, familyAppearance: request.appearance.family } })
  return { request, scene }
}

/** Rasterizes on one pixel grid: a user-space box at `scale` pixels per unit,
 * on white. A rendered document is re-viewed onto the box. */
function boxRaster(box: { x: number; y: number; w: number; h: number }, scale: number) {
  const view = `width="${box.w * scale}" height="${box.h * scale}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}"`
  const raster = async (doc: string) => (await rasterize(doc, '#ffffff')).pixels
  return {
    pieces: (body: string) => raster(`<svg xmlns="http://www.w3.org/2000/svg" ${view}>${body}</svg>`),
    document: async (svg: string) => {
      const open = svg.match(/<svg\b[^>]*>/)![0]
      return raster(svg.replace(open, open.replace(/\s(?:width|height|viewBox)="[^"]*"/g, '').replace('<svg', `<svg ${view}`)))
    },
  }
}

/** A rendered document rastered whole at `scale` pixels per unit, on white,
 * with probes rastered on its pixel grid over just the region they need.
 * resvg cannot re-view every document onto a small box (its markers), so
 * the document is rastered whole; a canvas is reused while consecutive
 * rows ask for the same document, so only one is held at a time. */
let lastCanvas: { svg: string; scale: number; canvas: Awaited<ReturnType<typeof rasterCanvas>> } | undefined
async function canvasOf(svg: string, scale: number) {
  if (lastCanvas?.svg !== svg || lastCanvas.scale !== scale) lastCanvas = { svg, scale, canvas: await rasterCanvas(svg, scale) }
  return lastCanvas.canvas
}
async function rasterCanvas(svg: string, scale: number) {
  const [x, y, w, h] = svg.match(/<svg\b[^>]*\sviewBox="([^"]+)"/)![1]!.split(/[\s,]+/).map(Number) as [number, number, number, number]
  // Whole pixels, so the canvas's grid is exactly `scale` per unit.
  const width = Math.ceil(w * scale), height = Math.ceil(h * scale)
  const raster = async (doc: string, view: string) => {
    const open = doc.match(/<svg\b[^>]*>/)![0]
    return (await rasterize(doc.replace(open, open.replace(/\s(?:width|height|viewBox)="[^"]*"/g, '').replace('<svg', `<svg ${view}`)), '#ffffff')).pixels
  }
  const pixels = await raster(svg, `width="${width}" height="${height}" viewBox="${x} ${y} ${width / scale} ${height / scale}"`)
  return {
    pixels,
    /** Offsets into `pixels` (of each pixel's red channel) where `body`,
     * painted black on white within `region`, is dark. */
    async inside(body: string, region: { x: number; y: number; width: number; height: number }): Promise<number[]> {
      const left = Math.max(0, Math.floor((region.x - x) * scale)), top = Math.max(0, Math.floor((region.y - y) * scale))
      const right = Math.min(width, Math.ceil((region.x + region.width - x) * scale)), bottom = Math.min(height, Math.ceil((region.y + region.height - y) * scale))
      if (right <= left || bottom <= top) return []
      const piece = await raster(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, `width="${right - left}" height="${bottom - top}" viewBox="${x + left / scale} ${y + top / scale} ${(right - left) / scale} ${(bottom - top) / scale}"`)
      const offsets: number[] = []
      for (let row = 0; row < bottom - top; row++) for (let column = 0; column < right - left; column++) {
        if (piece[(row * (right - left) + column) * 4]! <= 64) offsets.push(((top + row) * width + left + column) * 4)
      }
      return offsets
    },
  }
}

/** A geometry's bounds grown by `margin` on every side. */
function grownBounds(geometry: Geometry, margin: number) {
  const box = geometryBounds(geometry)!
  return { x: box.x - margin, y: box.y - margin, width: box.width + 2 * margin, height: box.height + 2 * margin }
}

// A compound shape is painted back to front: a later filled piece (a
// cylinder's body, a stack's front sheet) hides the ink of earlier pieces under
// it. Looks whose fills do not hide (hachure, glaze, open boxes) must still
// not draw that ink. Measured as drawn: the outline is authored in pure red,
// and no red may appear where an earlier piece's outline (widened for sketch
// wobble) lies well inside a later filled piece of the same shape.
describe('hidden ink of compound shapes', () => {
  const RED = '#ff0000', WOBBLE = 3, INSET = 5, SCALE = 2
  const cases: Array<{ name: string; family: BuiltinFamilyId; id: string; source: string }> = [
    { name: 'flowchart cylinder', family: 'flowchart', id: 'A', source: `flowchart LR\n  A[(A database label)]\n  style A stroke:${RED}` },
    { name: 'block cylinder', family: 'block', id: 'b', source: `block-beta\n  b[("A database label")]\n  style b stroke:${RED}` },
    { name: 'C4 database', family: 'c4', id: 'db', source: `C4Container\nContainerDb(db, "Database", "Postgres", "Stores things")\nUpdateElementStyle(db, $borderColor="${RED}")` },
    { name: 'C4 external database', family: 'c4', id: 'db', source: `C4Container\nContainerDb_Ext(db, "External DB", "MySQL", "Legacy")\nUpdateElementStyle(db, $borderColor="${RED}")` },
    ...['h-cyl', 'lin-cyl', 'curv-trap', 'st-rect', 'docs'].map(shape => ({ name: shape, family: 'flowchart' as const, id: 'A', source: `flowchart LR\n  A@{ shape: ${shape}, label: "A longer label" }\n  style A stroke:${RED}` })),
  ]
  test.each(cases.flatMap(entry => LOOKS.map(look => ({ ...entry, look }))))('a filled $name shows no hidden ink in the $look look', async ({ family, id, source, look }) => {
    const options = { embedFontImport: false, ...(look === 'crisp' ? {} : { style: look }) }
    const { scene } = familyScene(family, source, options)
    let shape: ShapeMark | undefined
    visitSceneNodes(scene.parts, node => {
      if (!shape && node.kind === 'shape' && node.geometry.kind === 'compound' && (node.owner?.id === id || node.identity?.id === id)) shape = node
    })
    expect(shape?.transform).toBeUndefined()
    const pieces = shape!.geometry.kind === 'compound' ? shape!.geometry.children : []
    const paints = pieces.map((_, i) => shape!.childPaints?.[i] ?? shape!.paint)

    // Every raster views just the shape, on one pixel grid.
    const box = geometryBounds(shape!.geometry)!
    const raster = boxRaster({ x: Math.floor(box.x) - 10, y: Math.floor(box.y) - 10, w: Math.ceil(box.width) + 20, h: Math.ceil(box.height) + 20 }, SCALE)
    const drawn = await raster.document(renderMermaidSVG(source, options))

    let probed = 0, shown = 0
    for (let i = 0; i < pieces.length; i++) {
      if (!paints[i]!.stroke || paints[i]!.stroke === 'none') continue
      // Where piece i's outline could be drawn: its outline, widened by the wobble.
      const outline = await raster.pieces(element(pieces[i]!, `fill="none" stroke="#000" stroke-width="${WOBBLE * 2}"`))
      // Nearer pieces' own outlines are rightly drawn there.
      const nearer = await raster.pieces(pieces.slice(i + 1).map((piece, k) => paints[i + 1 + k]!.stroke && paints[i + 1 + k]!.stroke !== 'none'
        ? element(piece, `fill="none" stroke="#000" stroke-width="${INSET * 2}"`) : '').join(''))
      for (let j = i + 1; j < pieces.length; j++) {
        if (!paints[j]!.fill || paints[j]!.fill === 'none' || pieces[j]!.kind === 'line') continue
        // Well inside piece j: its fill, less a band along its edge.
        const inside = await raster.pieces(element(pieces[j]!, `fill="#000" stroke="#fff" stroke-width="${INSET * 2}"`))
        for (let p = 0; p < outline.length; p += 4) {
          if (outline[p]! > 64 || inside[p]! > 64 || nearer[p]! < 192) continue
          probed++
          if (drawn[p]! - Math.max(drawn[p + 1]!, drawn[p + 2]!) > 80) shown++
        }
      }
    }
    expect(probed).toBeGreaterThan(0)
    expect({ shown, probed }).toEqual({ shown: 0, probed })
  })
})

// The pieces of one outline (a cylinder's body between its caps, a display's
// screen) follow one fill policy: a look that sketches strokes either leaves
// the box open or redraws its fill, for every piece. No piece may keep its
// crisp filled element while the others lose theirs (an open-box cylinder with
// a filled body under an empty top cap reads as half filled). The crisp look
// draws each filled piece as its own element.
describe('one fill policy for the pieces of an outline', () => {
  const looks = knownStyleDescriptors().filter(descriptor => descriptor.kind === 'look' && (descriptor.spec.stroke === 'jittered' || descriptor.spec.stroke === 'freehand')).map(descriptor => descriptor.inputName)
  const cases: Array<{ name: string; family: BuiltinFamilyId; id: string; source: string }> = [
    { name: 'flowchart cylinder', family: 'flowchart', id: 'A', source: 'flowchart LR\n  A[(A database label)]' },
    { name: 'block cylinder', family: 'block', id: 'b', source: 'block-beta\n  b[("A database label")]' },
    { name: 'C4 database', family: 'c4', id: 'db', source: 'C4Container\nContainerDb(db, "Database", "Postgres", "Stores things")' },
    ...['h-cyl', 'lin-cyl', 'curv-trap', 'docs'].map(shape => ({ name: shape, family: 'flowchart' as const, id: 'A', source: `flowchart LR\n  A@{ shape: ${shape}, label: "A longer label" }` })),
  ]
  test.each(cases.flatMap(entry => ['crisp', ...looks].map(look => ({ ...entry, look }))))('the $name pieces share one fill policy in the $look look', ({ family, id, source, look }) => {
    const options = { embedFontImport: false, ...(look === 'crisp' ? {} : { style: look }) }
    const { scene } = familyScene(family, source, options)
    let shape: ShapeMark | undefined
    visitSceneNodes(scene.parts, node => {
      if (!shape && node.kind === 'shape' && node.geometry.kind === 'compound' && (node.owner?.id === id || node.identity?.id === id)) shape = node
    })
    const pieces = shape!.geometry.kind === 'compound' ? shape!.geometry.children : []
    // One crisp element per piece, one per line.
    const crisp = sceneNodeSerialization(shape!).split('\n')
    const filled = pieces.map((_, i) => i).filter(i => {
      const fill = crisp[i]!.match(/\sfill="([^"]*)"/)?.[1] ?? (shape!.childPaints?.[i] ?? shape!.paint).fill
      return fill !== undefined && fill !== 'none'
    })
    expect(filled.length).toBeGreaterThan(1)
    const svg = renderMermaidSVG(source, options)
    // A piece keeps its crisp filled element when an element of the same tag
    // and geometry paints a fill at full opacity.
    const keptCrisp = filled.filter(i => {
      const tag = crisp[i]!.trim().match(/^<(\w+)/)![1]!
      const geometry = [...crisp[i]!.matchAll(/\s(?:x|y|width|height|cx|cy|r|rx|ry|points|d)="[^"]*"/g)].map(([attribute]) => attribute)
      return [...svg.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].some(([element]) => geometry.every(attribute => element.includes(attribute)) && !/\sfill="none"/.test(element) && !/\sfill-opacity=/.test(element))
    })
    expect(keptCrisp).toEqual(look === 'crisp' ? filled : [])
  })
})

// A mark that means by being filled (a start dot, a fork bar, an actor dot)
// stays a filled mark in every look: hachure strokes or a glaze read as a
// different mark, or, for keyed actor dots, as no color at all. Measured as
// drawn: well inside the filled piece (a band along its edge, where a sketched
// outline may wobble, is left out), nearly every pixel is the piece's own fill
// color, resolved from the look's palette.
describe('solid marks in every look', () => {
  const EDGE = 1.25, SCALE = 4, COLOR_TOLERANCE = 40, MIN_COVERAGE = 0.95
  const state = 'stateDiagram-v2\n  [*] --> A\n  state f <<fork>>\n  A --> f\n  f --> B\n  f --> C\n  state j <<join>>\n  B --> j\n  C --> j\n  j --> [*]'
  const flowchart = 'flowchart LR\n  a@{ shape: fork }\n  b@{ shape: f-circ }\n  c@{ shape: fr-circ }\n  a --> b --> c'
  const journey = 'journey\n  section S\n    Task: 1: Me, You'
  const timeline = 'timeline\n  2002 : LinkedIn\n  2004 : Facebook'
  const c4 = 'C4Context\n  Person(u, "User")\n  System(s, "Shop")\n  Rel(u, s, "Uses")'
  const cases: Array<{ name: string; family: BuiltinFamilyId; source: string; mark: (node: ShapeMark) => boolean; piece: number }> = [
    { name: 'state start dot', family: 'state', source: state, mark: node => node.id === 'node-shape:_start', piece: 0 },
    { name: 'state fork bar', family: 'state', source: state, mark: node => node.id === 'node-shape:f', piece: 0 },
    { name: 'state join bar', family: 'state', source: state, mark: node => node.id === 'node-shape:j', piece: 0 },
    { name: 'state end dot', family: 'state', source: state, mark: node => node.id === 'node-shape:_end', piece: 1 },
    { name: 'flowchart fork bar', family: 'flowchart', source: flowchart, mark: node => node.id === 'node-shape:a', piece: 0 },
    { name: 'flowchart filled circle', family: 'flowchart', source: flowchart, mark: node => node.id === 'node-shape:b', piece: 0 },
    { name: 'flowchart framed circle dot', family: 'flowchart', source: flowchart, mark: node => node.id === 'node-shape:c', piece: 1 },
    { name: 'journey task actor dot', family: 'journey', source: journey, mark: node => node.id.startsWith('actor-dot') && node.channels?.category === 'You', piece: 0 },
    { name: 'journey legend actor dot', family: 'journey', source: journey, mark: node => node.id.startsWith('actor-legend-dot') && node.channels?.category === 'Me', piece: 0 },
    { name: 'timeline period core', family: 'timeline', source: timeline, mark: node => node.id.startsWith('period-marker-core'), piece: 0 },
    // Two element kinds give the diagram a type legend with a person swatch.
    { name: 'C4 person head', family: 'c4', source: c4, mark: node => node.id.endsWith(':person-head'), piece: 0 },
    { name: 'C4 person shoulders', family: 'c4', source: c4, mark: node => node.id.endsWith(':person-shoulders'), piece: 0 },
    { name: 'C4 legend person head', family: 'c4', source: c4, mark: node => node.id.endsWith(':legend-head'), piece: 0 },
    { name: 'C4 legend person shoulders', family: 'c4', source: c4, mark: node => node.id.endsWith(':legend-shoulders'), piece: 0 },
  ]
  // Look by look, so rows that share a diagram share its raster.
  test.each(LOOKS.flatMap(look => cases.map(entry => ({ ...entry, look }))))('a $name stays solid in the $look look', async ({ family, source, mark, piece, look }) => {
    const options = { embedFontImport: false, ...(look === 'crisp' ? {} : { style: look }) }
    const { request, scene } = familyScene(family, source, options)
    let shape: ShapeMark | undefined
    visitSceneNodes(scene.parts, node => { if (!shape && node.kind === 'shape' && mark(node)) shape = node })
    expect(shape?.transform).toBeUndefined()
    const geometry = shape!.geometry.kind === 'compound' ? shape!.geometry.children[piece]! : shape!.geometry
    const fill = resolvedColorValue((shape!.childPaints?.[piece] ?? shape!.paint).fill!, request.appearance.colors)!
    const ink = [1, 3, 5].map(at => parseInt(fill.slice(at, at + 2), 16))

    const canvas = await canvasOf(renderMermaidSVG(source, options), SCALE), drawn = canvas.pixels
    const inside = await canvas.inside(element(geometry, `fill="#000" stroke="#fff" stroke-width="${EDGE * 2}"`), grownBounds(geometry, EDGE))
    let probed = 0, covered = 0
    for (const p of inside) {
      probed++
      if (ink.every((channel, k) => Math.abs(drawn[p + k]! - channel) <= COLOR_TOLERANCE)) covered++
    }
    expect(probed).toBeGreaterThan(0)
    expect(covered / probed).toBeGreaterThanOrEqual(MIN_COVERAGE)
  })
})

// A marker drawn over a line (a timeline period's ring on the rail, a
// sequence activation bar, note or fragment tab on a lifeline) hides the line
// in the crisp look only because its fill is opaque. No look may show the line
// inside the marker. Measured as drawn: the look's render is compared with the
// same render without the line's elements; inside every marker the two must
// agree.
describe('lines hidden behind markers', () => {
  const SCALE = 2, INK = 48
  // The rail's carrier element and the sketched strokes drawn after it.
  const RAIL = /<(?:path|line)\b[^>]*class="timeline-rail"[^>]*\/>(?:\s*<path\b[^>]*\/>)*/g
  // A lifeline's carrier element and the sketched strokes drawn after it.
  const LIFELINE = /<line\b[^>]*data-relationship="lifeline"[^>]*\/>(?:\s*<path\b[^>]*\/>)*/g
  // A branch line's carrier element and the sketched strokes drawn after it.
  const BRANCH = /<line\b[^>]*class="git-branch-line"[^>]*\/>(?:\s*<path\b[^>]*\/>)*/g
  const markerId = (id: string) => (node: ShapeMark) => node.id === id
  const cases: Array<{ name: string; family: BuiltinFamilyId; source: string; line: RegExp; marker: (node: ShapeMark) => boolean }> = [
    { name: 'timeline rail (LR)', family: 'timeline', source: 'timeline\n  2002 : LinkedIn\n  2004 : Facebook\n  2005 : YouTube', line: RAIL, marker: node => node.id.startsWith('period-marker-ring') },
    { name: 'timeline rail (TD)', family: 'timeline', source: 'timeline TD\n  section Early\n  2002 : LinkedIn\n  2004 : Facebook\n  section Later\n  2005 : YouTube', line: RAIL, marker: node => node.id.startsWith('period-marker-ring') },
    { name: 'gitGraph branch line under its commits', family: 'gitgraph', source: 'gitGraph\n  commit\n  commit type: HIGHLIGHT\n  branch dev\n  commit\n  commit type: REVERSE\n  checkout main\n  commit\n  merge dev\n  commit', line: BRANCH, marker: node => node.id.endsWith(':shape') && (node.geometry.kind === 'circle' || node.geometry.kind === 'rect') },
    { name: 'lifeline under an activation', family: 'sequence', source: 'sequenceDiagram\n  participant A\n  participant B\n  A->>B: hi\n  activate B\n  B->>A: work\n  B-->>A: yo\n  deactivate B', line: LIFELINE, marker: markerId('activation:B#0') },
    { name: 'lifeline under a created participant\'s activation', family: 'sequence', source: 'sequenceDiagram\n  A->>B: hi\n  create participant C\n  B->>+C: make\n  C-->>B: ok\n  destroy C\n  B-xC: bye', line: LIFELINE, marker: markerId('activation:C#0') },
    { name: 'lifeline under a note', family: 'sequence', source: 'sequenceDiagram\n  A->>+B: hi\n  Note over B: thinking about it\n  Note over A,B: shared\n  B-->>-A: done', line: LIFELINE, marker: node => node.role === 'note' },
    { name: 'lifeline under a fragment tab', family: 'sequence', source: 'sequenceDiagram\n  loop every minute\n  A->>B: tick\n  end\n  alt ok\n  A->>B: yes\n  else no\n  A->>B: no\n  end', line: LIFELINE, marker: node => node.id.endsWith(':tab') },
    // The self-call's bar is stacked beside the outer bar, which is painted
    // over its left part.
    { name: 'nested activation under its outer activation', family: 'sequence', source: 'sequenceDiagram\n  A->>+B: one\n  B->>+B: self\n  B->>+C: deep\n  C-->>-B: back\n  B-->>-B: done\n  B-->>-A: ret', line: /<g\b[^>]*data-id="activation:B#0"[^>]*>[\s\S]*?<\/g>/g, marker: markerId('activation:B#1') },
  ]
  test.each(cases.flatMap(entry => LOOKS.map(look => ({ ...entry, look }))))('the $name does not show through in the $look look', async ({ family, source, line, marker, look }) => {
    const options = { embedFontImport: false, ...(look === 'crisp' ? {} : { style: look }) }
    const { scene } = familyScene(family, source, options)
    const markers: Geometry[] = []
    visitSceneNodes(scene.parts, node => { if (node.kind === 'shape' && marker(node)) markers.push(node.geometry) })
    expect(markers.length).toBeGreaterThan(0)
    const svg = renderMermaidSVG(source, options)
    const without = svg.replace(line, '')
    expect(without).not.toBe(svg)
    const viewBox = (doc: string) => doc.match(/<svg\b[^>]*\sviewBox="([^"]+)"/)![1]!
    expect(viewBox(without)).toBe(viewBox(svg))
    const canvas = await canvasOf(svg, SCALE), drawn = canvas.pixels, bare = (await rasterCanvas(without, SCALE)).pixels
    // Inside each marker: its area, less the marker's own stroke band (and,
    // at a box's edge, the wobble of a sketched line ending there).
    const interior = (shape: Geometry) => {
      if (shape.kind === 'circle') return element({ ...shape, r: shape.r - 1 }, 'fill="#000"')
      if (shape.kind === 'rect') return element({ ...shape, x: shape.x + 2, y: shape.y + 2, width: shape.width - 4, height: shape.height - 4 }, 'fill="#000"')
      // A note's folded sheet: its area less a 2-unit band inside its outline.
      if (shape.kind === 'polygon') return element(shape, 'fill="#000" stroke="#fff" stroke-width="4"')
      throw new Error(`unexpected marker ${shape.kind}`)
    }
    const inside = new Set((await Promise.all(markers.map(shape => canvas.inside(interior(shape), grownBounds(shape, 0))))).flat())
    let probed = 0, shown = 0
    for (const p of inside) {
      probed++
      if ([0, 1, 2].some(k => Math.abs(drawn[p + k]! - bare[p + k]!) > INK)) shown++
    }
    expect(probed).toBeGreaterThan(0)
    expect({ shown, probed }).toEqual({ shown: 0, probed })
  })

  // The converse: a box whose resolved fill does not hide what is under it
  // (none, transparent, translucent) leaves the line drawn there, as it is
  // everywhere else. Measured as drawn in the crisp look: inside each box the
  // render differs from the same render without the line.
  const fills = (node: string, header = node): RenderOptions => ({ style: { roles: { node: { fillColor: node }, group: { headerFillColor: header } } } })
  const throughCases: Array<{ name: string; family: BuiltinFamilyId; source: string; options: RenderOptions; line: RegExp; marker: (node: ShapeMark) => boolean }> = [
    { name: 'lifeline under a transparent note', family: 'sequence', source: 'sequenceDiagram\n  A->>B: hi\n  Note over A,B: a transparent note\n  B-->>A: ok', options: fills('transparent'), line: LIFELINE, marker: node => node.role === 'note' },
    { name: 'lifeline under an unfilled note', family: 'sequence', source: 'sequenceDiagram\n  A->>B: hi\n  Note over A,B: an open note\n  B-->>A: ok', options: fills('none'), line: LIFELINE, marker: node => node.role === 'note' },
    { name: 'lifeline under a translucent activation', family: 'sequence', source: 'sequenceDiagram\n  participant A\n  participant B\n  A->>B: hi\n  activate B\n  B->>A: work\n  B-->>A: yo\n  deactivate B', options: fills('rgba(255, 255, 255, 0.3)'), line: LIFELINE, marker: markerId('activation:B#0') },
    { name: 'outer activation under a transparent nested one', family: 'sequence', source: 'sequenceDiagram\n  A->>+B: one\n  B->>+B: self\n  B->>+C: deep\n  C-->>-B: back\n  B-->>-B: done\n  B-->>-A: ret', options: fills('transparent'), line: /<(?:rect\b[^>]*data-id="activation:B#0"[^>]*\/>|g\b[^>]*data-id="activation:B#0"[^>]*>[\s\S]*?<\/g>)/g, marker: markerId('activation:B#1') },
    { name: 'timeline rail under rings on a translucent page', family: 'timeline', source: 'timeline\n  2002 : LinkedIn\n  2004 : Facebook\n  2005 : YouTube', options: { bg: '#ffffff4d' }, line: RAIL, marker: node => node.id.startsWith('period-marker-ring') },
  ]
  test.each(throughCases)('the $name stays drawn in the crisp look', async ({ family, source, options: authored, line, marker }) => {
    const options = { embedFontImport: false, ...authored }
    const { scene } = familyScene(family, source, options)
    const markers: Geometry[] = []
    visitSceneNodes(scene.parts, node => { if (node.kind === 'shape' && marker(node)) markers.push(node.geometry) })
    expect(markers.length).toBeGreaterThan(0)
    const svg = renderMermaidSVG(source, options)
    const without = svg.replace(line, '')
    expect(without).not.toBe(svg)
    const canvas = await canvasOf(svg, SCALE), drawn = canvas.pixels, bare = (await rasterCanvas(without, SCALE)).pixels
    for (const shape of markers) {
      const interior = shape.kind === 'circle' ? element({ ...shape, r: shape.r - 1 }, 'fill="#000"')
        : shape.kind === 'rect' ? element({ ...shape, x: shape.x + 2, y: shape.y + 2, width: shape.width - 4, height: shape.height - 4 }, 'fill="#000"')
          // A note's folded sheet: its area less a 2-unit band inside its outline.
          : shape.kind === 'polygon' ? element(shape, 'fill="#000" stroke="#fff" stroke-width="4"')
            : undefined
      expect(interior).toBeDefined()
      const inside = await canvas.inside(interior!, grownBounds(shape, 0))
      expect(inside.some(p => [0, 1, 2].some(k => Math.abs(drawn[p + k]! - bare[p + k]!) > INK / 2))).toBe(true)
    }
  })
})

// A connector's arrowhead is painted over its own line in every look, as in
// crisp: a sketched line must not cross its own head. Measured as drawn, on an
// edge whose line (blue) and head (red) colours differ: where the head alone,
// placed on the connector's route, fully covers a pixel, the drawn pixel is the
// head's red. A crisp endpoint can paint its border over the tip. A sketched
// outline can wobble far enough inward to hide a large part of the head, so
// check the entire marker, including the contact, in the sketched looks.
describe('arrowheads over their own line', () => {
  const SCALE = 4, WOBBLE = 3
  const source = 'flowchart LR\n  a --> b'
  test.each(LOOKS)('the arrowhead lies over its line in the %s look', async look => {
    const options = { embedFontImport: false, line: '#0000ff', accent: '#ff0000', ...(look === 'crisp' ? {} : { style: look }) }
    const { scene } = familyScene('flowchart', source, options)
    let target: ShapeMark | undefined
    visitSceneNodes(scene.parts, node => { if (!target && node.kind === 'shape' && node.id === 'node-shape:b') target = node })
    expect(target?.transform).toBeUndefined()
    const band = grownBounds(target!.geometry, WOBBLE)
    const svg = renderMermaidSVG(source, options)
    // The connector's authored route, and the marker it ends in.
    const route = svg.match(/<(?:polyline|path|line)\b[^>]*\sdata-from="a"[^>]*\sdata-to="b"[^>]*\/>/)![0]
    const marker = svg.slice(svg.indexOf('</defs>')).match(/\smarker-end="url\(#([^)"]+)\)"/)![1]!
    const head = svg.match(new RegExp(`<marker id="${marker}"[\\s\\S]*?</marker>`))![0].match(/\sfill="(#[0-9a-f]{6})"/)![1]!
    const ink = [1, 3, 5].map(at => parseInt(head.slice(at, at + 2), 16))
    const alone = route.replace(/\s(?:stroke-opacity|marker-(?:start|mid|end))="[^"]*"/g, '').replace(/\s*\/>$/, ` stroke-opacity="0" marker-end="url(#${marker})" />`)
    const isSketch = knownStyleDescriptors().some(d => d.kind === 'look' && d.inputName === look && inferBackend(d.spec) !== 'default')
    const mask = isSketch ? '' : `<rect x="${band.x}" y="${band.y}" width="${band.width}" height="${band.height}" fill="#fff" />`
    const probe = `${svg.slice(0, svg.indexOf('</defs>') + '</defs>'.length)}${alone}${mask}</svg>`
    const drawn = (await canvasOf(svg, SCALE)).pixels, headOnly = (await rasterCanvas(probe, SCALE)).pixels
    let probed = 0, shown = 0
    for (let p = 0; p < headOnly.length; p += 4) {
      if (!ink.every((channel, k) => Math.abs(headOnly[p + k]! - channel) <= 8)) continue
      probed++
      if (!ink.every((channel, k) => Math.abs(drawn[p + k]! - channel) <= 48)) shown++
    }
    expect(probed).toBeGreaterThan(0)
    expect({ shown, probed }).toEqual({ shown: 0, probed })
  })
})

test('a sketched arrow cannot move over an endpoint that its nominal tip enters', () => {
  const { scene } = familyScene('flowchart', 'flowchart LR\nA --> B((B))', { style: 'hand-drawn' })
  const draw = sketchEvidenceRendererOf(RoughBackend)!
  for (const inset of [0, 1e-10, 1]) {
    const parts = scene.parts.map(part => {
      if (part.kind !== 'group' || part.identity?.id !== 'B') return part
      return marks.group({ ...part, children: part.children.map(child => {
        const n = child.node
        if (n.kind !== 'shape' || n.geometry.kind !== 'circle') return child
        const node = marks.shape({ id: n.id, role: n.role, identity: false, owner: n.owner, paint: n.paint,
          geometry: { ...n.geometry, cx: n.geometry.cx - inset } })
        return { ...child, node }
      }) })
    })
    const { svg } = draw({ ...scene, parts }, { seed: 7, style: { stroke: 'jittered', fill: 'solid' } })
    const marker = svg.indexOf('marker-end="url('), target = svg.indexOf('data-id="B"')
    expect(marker).toBeGreaterThan(0)
    expect(target).toBeGreaterThan(0)
    expect(marker > target).toBe(inset === 0)
  }
})

// The arrow may move past its own sketch only. An unrelated obstacle
// between the line and its node must stay on top and block certification.
test('a sketched arrow keeps its paint order behind intervening artwork', () => {
  const { scene } = familyScene('flowchart', 'flowchart LR\n  a --> b', { style: 'hand-drawn' })
  const edge = scene.parts.find(n => n.kind === 'connector')!
  const tip = edge.endpoints.end!.point!
  for (const offset of [0, 30]) {
    const obstacle = marks.shape({ id: 'foreign', role: 'node',
      geometry: { kind: 'rect', x: tip.x - 15, y: tip.y - 8 + offset, width: 20, height: 16 },
      paint: { fill: '#080', stroke: '#111', strokeWidth: '2' } })
    const doc = { ...scene, parts: scene.parts.flatMap(node => node === edge ? [node, obstacle] : [node]) }
    const { svg, evidence } = sketchEvidenceRendererOf(RoughBackend)!(doc, { seed: 7, style: { stroke: 'jittered', fill: 'solid' } })
    const inspection = inspectSketchedScenePaintGeometry(doc, evidence)
    const proof = certifyDirectPaint(doc, inspection, undefined, { outputGaps: evidence.unproved })
    const marker = svg.indexOf('marker-end="url('), target = svg.indexOf('data-id="b"')
    expect(marker).toBeGreaterThan(0)
    expect(target).toBeGreaterThan(0)
    expect(marker > target).toBe(offset !== 0)
    if (offset) expect(proof.status).toBe('passed')
    else {
      expect(proof.status).not.toBe('passed')
      expect(proof.issues).toContainEqual(expect.objectContaining({ id: 'a->b', by: 'foreign' }))
    }
  }
})

// A look that sketches strokes (its descriptor asks for jittered or freehand
// strokes) redraws every mindmap node's outline, whatever its shape, as it
// does a flowchart node's: the crisp outline element may remain only as an
// unstroked under-paint of the node's fill.
describe('mindmap node outlines in sketch looks', () => {
  // Each node is `n`; a default node's label is its id.
  const shapes = { default: '', rect: '[Square]', rounded: '(Rounded)', circle: '((Circle))', cloud: ')Cloud words(', bang: '))Bang((', hexagon: '{{Hexagon}}' }
  const looks = knownStyleDescriptors().filter(descriptor => descriptor.kind === 'look' && (descriptor.spec.stroke === 'jittered' || descriptor.spec.stroke === 'freehand')).map(descriptor => descriptor.inputName)
  test.each(Object.entries(shapes).flatMap(([shape, text]) => looks.map(look => ({ shape, text, look }))))('a $shape node is sketched in the $look look', ({ text, look }) => {
    const source = `mindmap\n  root((Root))\n    n${text}\n      ::icon(fa fa-book)`
    const options = { embedFontImport: false, style: look }
    const request = resolveRenderRequestForExecution(source, options, 'svg')
    const scene = getFamily('mindmap')!.lowerScene!({ positioned: positionResolvedFamily('mindmap', request).positioned, colors: request.appearance.colors, resolved: { renderOptions: request.renderOptions, styleFace: request.appearance.face, familyConfig: request.familyConfig, familyAppearance: request.appearance.family } })
    let outline: ShapeMark | undefined
    visitSceneNodes(scene.parts, node => {
      if (!outline && node.kind === 'group' && node.identity?.id === 'n') outline = node.children.find(child => child.node.kind === 'shape')?.node as ShapeMark | undefined
    })
    // The crisp element's geometry attributes, which a crisp drawing repeats.
    const crisp = sceneNodeSerialization(outline!).split('\n')[0]!
    const signature = [...crisp.matchAll(/\s(?:x|y|width|height|cx|cy|r|rx|ry|points|d)="[^"]*"/g)].map(([attr]) => attr).join('')
    const svg = renderMermaidSVG(source, options)
    const node = svg.match(/<g class="mindmap-node[^"]*" data-id="n"[^>]*>([\s\S]*?)<text/)![1]!
    const elements = [...node.matchAll(/<(?:rect|circle|ellipse|polygon|path)\b[^>]*>/g)].map(([element]) => element)
    // A wash look glazes the fill on the crisp geometry, edged in the fill's
    // own pigment; the outline's stroke paint there would be a crisp outline.
    const crispStroked = elements.filter(element => [...element.matchAll(/\s(?:x|y|width|height|cx|cy|r|rx|ry|points|d)="[^"]*"/g)].map(([attr]) => attr).join('') === signature
      && element.includes(` stroke="${outline!.paint.stroke}"`) && !element.includes('stroke:none'))
    expect(crispStroked).toEqual([])
    expect(elements.some(element => element.startsWith('<path'))).toBe(true)
  })
})

// A look that sketches strokes sketches every line of a role it sketches,
// whatever mark kind a family draws it with. A divider between a box's
// compartments (a class's name, attributes and methods; an entity's header and
// rows; a requirement's header and fields; a sequence fragment's sections) is
// part of the box's outline and is drawn as the box is; a rail (a timeline's,
// a gitGraph branch line, a journey baseline, an ishikawa spine, wardley axes)
// is drawn as the lines it carries are. No ruler-straight line may remain at
// the mark's geometry, while the crisp look draws exactly that line.
describe('lines in sketch looks', () => {
  const looks = knownStyleDescriptors().filter(descriptor => descriptor.kind === 'look' && (descriptor.spec.stroke === 'jittered' || descriptor.spec.stroke === 'freehand')).map(descriptor => descriptor.inputName)
  const classSource = 'classDiagram\n  class Animal {\n    +String name\n    +eat() void\n  }'
  const cases: Array<{ name: string; family: BuiltinFamilyId; source: string; mark: string }> = [
    { name: 'class attributes divider', family: 'class', source: classSource, mark: 'class:Animal:divider:attrs' },
    { name: 'class methods divider', family: 'class', source: classSource, mark: 'class:Animal:divider:methods' },
    { name: 'ER entity divider', family: 'er', source: 'erDiagram\n  CUSTOMER {\n    string name PK\n  }', mark: 'entity-divider:CUSTOMER' },
    { name: 'requirement header separator', family: 'requirement', source: 'requirementDiagram\n  requirement r {\n    id: 1\n    text: the text.\n  }', mark: 'separator:r' },
    { name: 'sequence fragment divider', family: 'sequence', source: 'sequenceDiagram\n  A->>B: hi\n  alt ok\n    B-->>A: yes\n  else no\n    B-->>A: no\n  end', mark: 'block:alt#0:divider#0' },
    { name: 'timeline rail', family: 'timeline', source: 'timeline\n  2002 : LinkedIn\n  2004 : Facebook\n  2005 : YouTube', mark: 'rail' },
    { name: 'gitGraph branch line', family: 'gitgraph', source: 'gitGraph\n  commit\n  branch dev\n  commit\n  checkout main\n  merge dev', mark: 'part:["branch:dev","line"]' },
    { name: 'journey baseline', family: 'journey', source: 'journey\n  section S\n    Do: 5: Me', mark: 'journey-baseline' },
    { name: 'ishikawa spine', family: 'ishikawa', source: 'ishikawa\n  Problem\n    Cause\n      Sub', mark: 'spine' },
  ]
  const number = (element: string, name: string) => Number(element.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1])
  const numbers = (text: string | undefined) => (text ?? '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  const sameNumbers = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value, i) => Math.abs(value - b[i]!) < 0.01)
  /** The visible SVG elements drawn exactly at a geometry. */
  const drawnAt = (svg: string, geometry: Geometry) => [...svg.matchAll(/<(line|path|polyline)\b[^>]*>/g)]
    .filter(([element, tag]) => !element.includes('stroke-opacity="0"') && (
      geometry.kind === 'line' ? tag === 'line' && sameNumbers(['x1', 'y1', 'x2', 'y2'].map(name => number(element, name)), [geometry.x1, geometry.y1, geometry.x2, geometry.y2])
        : geometry.kind === 'polyline' ? tag === 'polyline' && sameNumbers(numbers(element.match(/\spoints="([^"]*)"/)?.[1]), geometry.points.flatMap(point => [point.x, point.y]))
          : geometry.kind === 'path' ? tag === 'path' && sameNumbers(numbers(element.match(/\sd="([^"]*)"/)?.[1]), numbers(geometry.d))
            : false))
  test.each(cases.flatMap(entry => ['crisp', ...looks].map(look => ({ ...entry, look }))))('the $name is sketched in the $look look', ({ family, source, mark, look }) => {
    const options = { embedFontImport: false, ...(look === 'crisp' ? {} : { style: look }) }
    const { scene } = familyScene(family, source, options)
    let geometry: Geometry | undefined
    visitSceneNodes(scene.parts, node => {
      if (node.id !== mark) return
      if (node.kind === 'shape') geometry = node.geometry
      if (node.kind === 'connector') geometry = node.route.geometry.kind === 'line' || node.route.geometry.kind === 'polyline' ? node.route.geometry : undefined
    })
    if (!geometry) throw new Error(`no line ${mark}`)
    expect(drawnAt(renderMermaidSVG(source, options), geometry).length).toBe(look === 'crisp' ? 1 : 0)
  })
})

// docs/svg-semantic-contract.md: a sketch draws a mark as several ink
// elements, and every visible one answers the class and data-* selectors of
// the crisp element it replaces; identity (id, data-id, data-role, role,
// aria-*) stays on one element. The expectation is the crisp serialization
// of the same Scene mark, drawn by each sketch look's own backend.
describe('selector hooks of sketched ink', () => {
  const looks = knownStyleDescriptors().filter(descriptor => descriptor.kind === 'look' && inferBackend(descriptor.spec) !== 'default')
  const IDENTITY = /^(?:id|data-id|data-role|role|aria-.*)$/
  const PAINTED = /<(path|line|polyline|polygon|rect|circle|ellipse)\b((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g
  const attributesOf = (raw: string) => new Map([...raw.matchAll(/\s([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!]))
  /** The public selectors that reach one element. */
  const hooksOf = (attributes: ReadonlyMap<string, string>) => [
    ...(attributes.get('class') ?? '').split(/\s+/).filter(Boolean).map(token => `.${token}`),
    ...[...attributes].filter(([name]) => name.startsWith('data-') && !IDENTITY.test(name)).map(([name, value]) => `[${name}="${value}"]`),
  ]
  /** Painted elements outside resources, with whether they show any ink. */
  const painted = (svg: string) => [...svg.replace(/<(defs|clipPath|mask|pattern|marker)\b[\s\S]*?<\/\1>/g, '').matchAll(PAINTED)].map(([, , raw]) => {
    const attributes = attributesOf(raw!)
    const stroked = attributes.get('stroke-opacity') !== '0' && (attributes.get('stroke') ?? 'none') !== 'none'
    const filled = attributes.get('fill-opacity') !== '0' && attributes.get('fill') !== 'none'
    return { attributes, hooks: hooksOf(attributes), visible: stroked || filled }
  })
  test.each(BUILTIN_FAMILY_METADATA.flatMap(family => looks.map(look => ({ family: family.id, example: family.example, look: look.inputName, spec: look.spec }))))('$family ink answers its crisp selectors in the $look look', ({ family, example, spec }) => {
    const backend = inferBackend(spec) === 'hybrid' ? HybridBackend : RoughBackend
    const { scene } = familyScene(family, example, { embedFontImport: false })
    const lost: string[] = []
    visitSceneNodes(scene.parts, node => {
      if (node.kind !== 'shape' && node.kind !== 'connector') return
      const crisp = painted(sceneNodeSerialization(node)).filter(element => element.hooks.length > 0)
      if (crisp.length === 0) return
      const sketched = backend.drawNode(node, { seed: 7, style: spec })
      const ink = painted(sketched).filter(element => element.visible)
      for (const element of ink) {
        if (!crisp.some(source => source.hooks.every(hook => element.hooks.includes(hook)))) lost.push(`${node.id}: ink without the hooks of any crisp element: ${element.hooks.join('') || '(none)'}`)
      }
      for (const hook of new Set(crisp.flatMap(element => element.hooks))) {
        if (ink.length > 0 && !ink.some(element => element.hooks.includes(hook))) lost.push(`${node.id}: no ink answers ${hook}`)
      }
      for (const name of ['id', 'data-id']) {
        const values = [...sketched.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g'))].map(match => match[1])
        if (new Set(values).size !== values.length) lost.push(`${node.id}: duplicate ${name}`)
      }
    })
    expect(lost).toEqual([])
  })
})
