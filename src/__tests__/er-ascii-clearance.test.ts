import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { fcParameters } from './helpers/fc-parameters.ts'
import { renderMermaidASCII } from '../ascii/index.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import type { AsciiRegion } from '../ascii/meta.ts'

interface BoxRect { left: number; top: number; right: number; bottom: number }

function sourceWithShortcut(count: number, middleAttribute: string): string {
  const ids = Array.from({ length: count }, (_, index) => `E${index}`)
  const entities = ids.map((id, index) => `${id} {\n  string ${index === 1 ? middleAttribute : `field_${index}`}\n}`).join('\n')
  const chain = ids.slice(0, -1).map((id, index) => `${id} ||--|| ${ids[index + 1]} : link_${index}`).join('\n')
  return `erDiagram\n${entities}\n${chain}\nE0 ||--|| E2 : shortcut`
}

function expectPristineEntityBox(output: string, id: string, attribute: string): BoxRect {
  const rows = output.split('\n')
  const header = rows.findIndex(row => row.includes(`| ${id} `))
  expect(header, `${id}: header row`).toBeGreaterThanOrEqual(0)
  const label = rows[header]!.indexOf(id)
  const left = rows[header]!.lastIndexOf('|', label), right = rows[header]!.indexOf('|', label)
  expect(left, `${id}: left border`).toBeGreaterThanOrEqual(0)
  expect(right, `${id}: right border`).toBeGreaterThan(left)
  const horizontal = (row: string | undefined) => row?.[left] === '+' && row[right] === '+' && /^-+$/.test(row.slice(left + 1, right))
  let top = header - 1
  while (top >= 0 && !horizontal(rows[top])) top--
  const member = rows.findIndex((row, index) => index > header && row.slice(left + 1, right).trim() === `string ${attribute}`)
  expect(member, `${id}: complete attribute`).toBeGreaterThan(header)
  let bottom = member + 1
  while (bottom < rows.length && !horizontal(rows[bottom])) bottom++
  expect(top, `${id}: top border`).toBeGreaterThanOrEqual(0)
  expect(bottom, `${id}: bottom border`).toBeLessThan(rows.length)
  for (let y = top + 1; y < bottom; y++) {
    const row = rows[y]!
    if (horizontal(row)) continue
    expect(row[left], `${id}: left border row ${y}`).toBe('|')
    expect(row[right], `${id}: right border row ${y}`).toBe('|')
    // Port demand may enlarge a card. Its body still contains exactly the
    // declared header/attribute and padding, never foreign route ink.
    expect(['', id, `string ${attribute}`], `${id}: body row ${y}`).toContain(row.slice(left + 1, right).trim())
  }
  return { left, top, right, bottom }
}

/** Where each relationship caption sits: 'seated' when one whole side of its
 * rectangle runs along its own line (the row just above or below a
 * horizontal run, or beside a vertical run across a blank column), and the
 * other relationships and cards its one-cell clearance touches. */
function captionSeats(regions: readonly AsciiRegion[]): Array<{ edge: string; text: string; seated: boolean; near: string[] }> {
  const cells = (region: AsciiRegion) => new Set((region.ownedCellSpans ?? []).flatMap(span => Array.from({ length: span.end - span.start }, (_, i) => `${span.start + i},${span.row}`)))
  const edges = regions.filter(region => region.kind === 'edge'), owned = new Map(edges.map(edge => [edge, cells(edge)]))
  const nodes = regions.filter(region => region.kind !== 'edge').map(region => ({ id: region.id, cells: cells(region) }))
  return edges.filter(edge => edge.authoredTextCells?.length).map(edge => {
    const text = edge.authoredTextCells!, inText = new Set(text.map(cell => `${cell.column},${cell.row}`))
    const line = new Set([...owned.get(edge)!].filter(key => !inText.has(key)))
    const x0 = Math.min(...text.map(cell => cell.column)), x1 = Math.max(...text.map(cell => cell.column)), y0 = Math.min(...text.map(cell => cell.row)), y1 = Math.max(...text.map(cell => cell.row))
    const row = (y: number) => Array.from({ length: x1 - x0 + 1 }, (_, i) => `${x0 + i},${y}`), column = (x: number) => Array.from({ length: y1 - y0 + 1 }, (_, i) => `${x},${y0 + i}`)
    const blank = (keys: string[]) => keys.every(key => !regions.some(region => cells(region).has(key)))
    const seated = [row(y0 - 1), row(y1 + 1)].some(side => side.every(key => line.has(key)))
      || [[x0 - 1, x0 - 2], [x1 + 1, x1 + 2]].some(([near, far]) => column(far!).every(key => line.has(key)) && blank(column(near!)))
    const ring = [...row(y0 - 1), ...row(y1 + 1), ...column(x0 - 1), ...column(x1 + 1), `${x0 - 1},${y0 - 1}`, `${x1 + 1},${y0 - 1}`, `${x0 - 1},${y1 + 1}`, `${x1 + 1},${y1 + 1}`]
    const near = [...edges.filter(other => other !== edge && ring.some(key => owned.get(other)!.has(key))).map(other => other.id), ...nodes.filter(node => ring.some(key => node.cells.has(key))).map(node => node.id)]
    return { edge: edge.id, text: [...new Set(text.map(cell => cell.row))].map(y => text.filter(cell => cell.row === y).map(cell => cell.glyph).join('')).join('\n'), seated, near }
  })
}

describe('ER terminal relationship clearance (B05/ER5)', () => {
  test('routes a non-adjacent same-row relationship around the middle entity', () => {
    const output = renderMermaidASCII(sourceWithShortcut(9, 'middle_value'), { useAscii: true, colorMode: 'none' })
    const middle = expectPristineEntityBox(output, 'E1', 'middle_value')
    const shortcutRow = output.split('\n').findIndex(row => row.includes('shortcut'))
    const shortcutColumn = output.split('\n')[shortcutRow]!.indexOf('shortcut')
    expect(shortcutRow < middle.top || shortcutRow > middle.bottom || shortcutColumn + 'shortcut'.length <= middle.left || shortcutColumn > middle.right).toBe(true)
  })

  test('preserves every foreign entity rectangle across deterministic grid sizes', () => {
    fc.assert(fc.property(
      fc.integer({ min: 9, max: 16 }),
      fc.stringMatching(/^[a-z]{3,12}$/),
      (count, suffix) => {
        const middleAttribute = `protected_${suffix}`
        const output = renderMermaidASCII(sourceWithShortcut(count, middleAttribute), { useAscii: true, colorMode: 'none' })
        for (let index = 1; index < count; index++) {
          if (index === 2) continue // E0 and E2 are the shortcut endpoints; every other box is foreign.
          expectPristineEntityBox(output, `E${index}`, index === 1 ? middleAttribute : `field_${index}`)
        }
      },
    ), fcParameters({ numRuns: 30 }))
  })

  // Official ER #0 drew "uses" all the way round LINE-ITEM and #11 framed
  // PERSON with "is" and "makes": cards were placed in source order, so
  // related cards sat diagonally apart with unrelated cards between them.
  // Every render also began with four blank margin rows. Grouped #18 ran
  // "title2" -> C2 along C1's bottom border and up its side (#2 and #3 ran
  // PRODUCT -> LINE_ITEM along ORDER once the gaps held their captions): a
  // line keeps a blank cell from every card it does not join, and crosses
  // only the group frames it enters.
  test('official ER examples route no relationship round or along an unrelated card', () => {
    const examples = extractOfficialCorpus().filter(fence => fence.family === 'er')
    expect(examples.filter(fence => /\bsubgraph\b/.test(fence.source)).length).toBeGreaterThan(3)
    for (const { id, source } of examples) for (const useAscii of [false, true]) {
      const { ascii, regions } = renderMermaidASCIIWithMeta(source, { useAscii, colorMode: 'none' })
      expect({ id, useAscii, firstRow: (ascii.split('\n')[0] ?? '').trim() !== '' }).toEqual({ id, useAscii, firstRow: true })
      const nodes = regions.filter(region => region.kind === 'node'), frames = regions.filter(region => region.kind === 'cluster')
      const parent = new Map(regions.filter(region => region.kind !== 'edge').map(region => [region.id, region.parentId]))
      const lineage = (id: string): string[] => { const ids = [id]; for (let at = parent.get(id); at; at = parent.get(at)) ids.push(at); return ids }
      const bounds = (region: AsciiRegion) => ({ id: region.id, left: region.canvasColStart, right: region.canvasColEnd - 1, top: region.canvasRow, bottom: region.canvasRow + (region.rowSpan ?? 1) - 1 })
      for (const edge of regions.filter(region => region.kind === 'edge')) {
        const text = new Set((edge.authoredTextCells ?? []).map(cell => `${cell.column},${cell.row}`))
        const cells = (edge.ownedCellSpans ?? []).flatMap(span => Array.from({ length: span.end - span.start }, (_, i) => ({ x: span.start + i, y: span.row }))).filter(cell => !text.has(`${cell.x},${cell.y}`))
        if (!cells.length) continue
        const top = Math.min(...cells.map(cell => cell.y)), bottom = Math.max(...cells.map(cell => cell.y))
        const left = Math.min(...cells.map(cell => cell.x)), right = Math.max(...cells.map(cell => cell.x))
        const joined = new Set([...lineage(edge.from!), ...lineage(edge.to!)])
        const unrelated = nodes.filter(node => !joined.has(node.id)).map(bounds)
        const enclosed = unrelated.filter(node => node.top >= top && node.bottom <= bottom && node.left >= left && node.right <= right)
        const beside = unrelated.filter(node => cells.some(({ x, y }) => ((x === node.left - 1 || x === node.right + 1) && y >= node.top && y <= node.bottom) || ((y === node.top - 1 || y === node.bottom + 1) && x >= node.left && x <= node.right)))
        const crossed = frames.filter(frame => !joined.has(frame.id)).map(bounds)
          .filter(frame => cells.some(({ x, y }) => ((x === frame.left || x === frame.right) && y >= frame.top && y <= frame.bottom) || ((y === frame.top || y === frame.bottom) && x >= frame.left && x <= frame.right)))
        expect({ id, useAscii, edge: edge.id, enclosed: enclosed.map(node => node.id), beside: beside.map(node => node.id), crossed: crossed.map(frame => frame.id) })
          .toEqual({ id, useAscii, edge: edge.id, enclosed: [], beside: [], crossed: [] })
      }
    }
  })

  // A caption is read as its line's: it sits along one straight run of its
  // own relationship, clear of every other line and card. The parallel
  // relationships of fixture er-backends found no room near their own lines,
  // so "reviews" floated above the cards and "belongs" beside the self-loop,
  // and most official captions (#0's "places", "contains" and "uses") sat a
  // blank row off their line, on the cards' top border row. Groups spaced
  // their cards 8 cells apart whatever the captions: er-compound-backends'
  // "records" and grouped #19's "links" floated outside their frames.
  test('every relationship caption sits on its own line, clear of other lines and cards', () => {
    const fixture = (name: string) => ({ id: `fixture/${name}`, source: readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8') })
    const examples = [fixture('er-backends'), fixture('er-compound-backends'), ...extractOfficialCorpus().filter(fence => fence.family === 'er')]
    for (const { id, source } of examples) for (const useAscii of [false, true]) {
      for (const seat of captionSeats(renderMermaidASCIIWithMeta(source, { useAscii, colorMode: 'none' }).regions)) {
        expect({ id, useAscii, ...seat }).toEqual({ id, useAscii, ...seat, seated: true, near: [] })
      }
    }
  })
})
