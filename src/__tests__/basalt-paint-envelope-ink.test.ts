import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { paintPrimitiveReadSource } from '../scene/inspection.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { renderOnBasalt } from './helpers/basalt-public.ts'
import { colorPixelBoxInRaster, colorPixelCountInRaster, renderSvgPixels, type PixelPredicate } from './helpers/raster.ts'

// The graph writer records each occurrence's painted envelope once, from the
// numbers it wrote; the viewBox is their union and the checker reads them.
// This oracle draws each occurrence alone and checks its rendered ink lies
// inside the recorded envelope: the whole occurrence against its envelope,
// each compound piece against its own, and a connector's markers (its line
// made transparent) against its marker regions.
//
// Tolerance: one device pixel, 1 / ZOOM user units. Ink is the box of pixels
// with any coverage, so an edge exactly on the envelope may still touch the
// pixel beyond it. Text is drawn in the bundled fonts the envelope assumes.
const ZOOM = 4, TOLERANCE = 1 / ZOOM, MARGIN = 16
const DRAWN = new Set(['rect', 'text', 'path', 'polygon', 'polyline', 'line', 'circle', 'ellipse'])
const font = { loadSystemFonts: false, fontDirs: [join(import.meta.dir, '..', '..', 'assets', 'fonts')], defaultFontFamily: 'Inter' }
const ink: PixelPredicate = (_r, _g, _b, a) => a > 0
// Every fourth official flowchart and state example: real diagrams in every
// shape, connector and marker kind the docs draw, within a unit-test budget.
const diagrams = officialDiagrams().filter(diagram => diagram.family === 'flowchart' || diagram.family === 'state').filter((_, at) => at % 4 === 0)

test('every recorded paint envelope contains the ink of what it records', () => {
  const dom = new JSDOM(''), counts: Record<string, number> = {}, overflow: string[] = []
  for (const diagram of diagrams) {
    const output = renderOnBasalt(diagram.source, { embedFontImport: false }).output, read = output.paintRead!
    const xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml'), root = xml.documentElement
    for (const backdrop of [...xml.querySelectorAll('[data-backdrop]')]) backdrop.remove()
    const drawn = [...xml.querySelectorAll('*')].filter(element => DRAWN.has(element.localName) && !element.closest('defs, marker') && element.parentElement?.localName !== 'text')
    // The tape's written events and the drawn elements correspond one to one, in order.
    // Every leaf and surface is drawn; an invisible connector is not.
    const elementOf: number[] = [], recorded = output.inputs.recorded, connectors = output.components.observation.operations
    let written = 0, at = 0
    for (const event of output.emission.tape) {
      const source = event.kind === 'backdrop' ? undefined : recorded.events[at++]!
      const drawn = source?.kind === 'leaf' || source?.kind === 'surface' || source?.kind === 'connector' && connectors[source.noteLeader ? recorded.operations.length + source.index : source.index]!.written
      elementOf.push(drawn ? written++ : -1)
    }
    expect(written).toBe(drawn.length)
    const draw = (elements: readonly number[], box: Rectangle, lineless = false): Rectangle | undefined => {
      const keep = new Set(elements.map(at => drawn[at]!)), removed: Array<[Element, Node, Node | null]> = []
      for (const element of drawn) if (!keep.has(element)) { removed.push([element, element.parentNode!, element.nextSibling]); element.remove() }
      const x = box.x - MARGIN, y = box.y - MARGIN, width = box.width + 2 * MARGIN, height = box.height + 2 * MARGIN, header = ['width', 'height', 'viewBox'].map(name => [name, root.getAttribute(name)!] as const)
      root.setAttribute('width', String(width * ZOOM)); root.setAttribute('height', String(height * ZOOM)); root.setAttribute('viewBox', `${x} ${y} ${width} ${height}`)
      if (lineless) for (const element of keep) element.setAttribute('stroke-opacity', '0')
      const svg = new dom.window.XMLSerializer().serializeToString(xml)
      if (lineless) for (const element of keep) element.removeAttribute('stroke-opacity')
      for (const [name, value] of header) root.setAttribute(name, value)
      for (const [element, parent, next] of removed.reverse()) parent.insertBefore(element, next)
      const raster = renderSvgPixels(svg, { background: 'rgba(0,0,0,0)', font })
      if (!colorPixelCountInRaster(raster, ink)) return undefined
      const pixels = colorPixelBoxInRaster(raster, ink)
      return { x: x + pixels.left / ZOOM, y: y + pixels.top / ZOOM, width: pixels.width / ZOOM, height: pixels.height / ZOOM, right: x + (pixels.right + 1) / ZOOM, bottom: y + (pixels.bottom + 1) / ZOOM }
    }
    const check = (kind: string, id: string, envelope: Rectangle, painted: Rectangle | undefined): void => {
      if (!painted) return
      counts[kind] = (counts[kind] ?? 0) + 1
      const beyond = Math.max(envelope.x - painted.x, envelope.y - painted.y, painted.right - envelope.right, painted.bottom - envelope.bottom)
      if (beyond > TOLERANCE) overflow.push(`${diagram.id} ${id} ${kind}: ink ${beyond} beyond its envelope`)
    }
    for (const [order, occurrence] of output.inputs.program.occurrences.entries()) {
      const primitive = read.inspection.primitives[order]!
      if (!primitive.bounds || primitive.visibility === 'conditional') continue
      const elements: number[] = []
      for (let at = occurrence.eventStart; at < occurrence.eventEnd; at++) if (elementOf[at]! >= 0) elements.push(elementOf[at]!)
      check(primitive.kind, primitive.id, primitive.bounds, draw(elements, primitive.bounds))
      const source = paintPrimitiveReadSource(primitive)
      if (source?.kind === 'shape' && elements.length > 1) source.pieceEnvelopes?.forEach((envelope, at) => { if (envelope) check('piece', primitive.id, envelope, draw([elements[at]!], envelope)) })
      if (source?.kind === 'connector') {
        const regions = source.markerRegions().flatMap(region => region.bounds ? [region.bounds] : [])
        if (regions.length) {
          const envelope = regions.reduce((union, next) => ({ x: Math.min(union.x, next.x), y: Math.min(union.y, next.y), right: Math.max(union.right, next.right), bottom: Math.max(union.bottom, next.bottom), width: 0, height: 0 }))
          const box = { ...envelope, width: envelope.right - envelope.x, height: envelope.bottom - envelope.y }
          check('markers', primitive.id, box, draw(elements, box, true))
        }
      }
    }
  }
  expect(overflow).toEqual([])
  // Coverage: every kind the envelope function records was drawn and checked.
  for (const kind of ['shape', 'text', 'connector', 'piece', 'markers']) expect(counts[kind] ?? 0).toBeGreaterThan(0)
}, 120_000)
