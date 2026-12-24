import { describe, expect, spyOn, test } from 'bun:test'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, layoutMermaid, layoutMermaidWithReceipt, parseRegisteredMermaid, describeMermaidFacts, verifyMermaid } from '../agent/core.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { getFamily, replaceFamilyForTest } from '../agent/families.ts'
import type { FamilyDescriptor } from '../agent/families.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import { renderLoadedFamilySvg } from '../browser-lazy/render-core.ts'
import { measureQuality } from '../agent/quality.ts'
import { layoutC4Diagram, type PositionedC4Diagram } from '../c4/layout.ts'
import { parseC4Diagram } from '../c4/parser.ts'
import { c4LabelBox } from '../c4/pixel-labels.ts'
import * as pixelLabels from '../c4/pixel-labels.ts'
import { placeC4Boxes } from '../c4/placement.ts'
import { angleRoutes, proposeC4Compaction, straightenRoutes } from '../c4/compaction.ts'
import type { PositionedGroup } from '../types.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import * as routing from '../c4/routing.ts'
import { C4RouteWorkLimitError } from '../c4/routing.ts'
import { collectSamples } from '../../eval/layout-compare/run.ts'
import { groupRespectFindings } from '../family-rubric.ts'

interface Box { x: number; y: number; width: number; height: number }
const flatGroups = (groups: PositionedGroup[]): PositionedGroup[] => groups.flatMap(group => [group, ...flatGroups(group.children)])
const overlaps = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > .01 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > .01
function painted(svg: string) {
  const tags = scanSvgStartTags(svg).map(tag => ({ name: tag.name, attrs: Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value])) }))
  const rect = (attrs: Record<string, string>): Box => ({ x: Number(attrs.x), y: Number(attrs.y), width: Number(attrs.width), height: Number(attrs.height) })
  return {
    halos: tags.flatMap((tag, index) => tag.attrs['data-role'] === 'edge-label' && tags[index + 1]?.name === 'rect' ? [{ ...rect(tags[index + 1]!.attrs), id: tag.attrs['data-edge-id']! }] : []),
    cards: tags.filter(tag => tag.name === 'rect' && tag.attrs['data-id']?.endsWith(':surface')).map(tag => rect(tag.attrs)),
    routes: tags.filter(tag => tag.name === 'polyline' && tag.attrs['data-c4-macro']).map(tag => ({ id: tag.attrs['data-id']!, points: tag.attrs.points!.split(' ').map(pair => pair.split(',').map(Number) as [number, number]), start: tag.attrs['data-arrow-start'] === 'true', end: tag.attrs['data-arrow-end'] === 'true' })),
  }
}
/** Each emitted arrowhead's polygon in page coordinates, the half width of its
 * round-joined stroke, and the element its tip touches. */
function emittedMarkerInk(svg: string): Array<{ element: string; polygon: Array<[number, number]>; pad: number }> {
  const tags = scanSvgStartTags(svg).map(tag => ({ name: tag.name, attrs: Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value])) }))
  const resources = new Map(tags.flatMap((tag, index) => tag.name === 'marker' && tags[index + 1]?.name === 'polygon' ? [[tag.attrs.id!, { attrs: tag.attrs, polygon: tags[index + 1]!.attrs }] as const] : []))
  const ink: Array<{ element: string; polygon: Array<[number, number]>; pad: number }> = []
  for (const tag of tags.filter(tag => tag.name === 'polyline' && tag.attrs['data-c4-macro'])) {
    const points = tag.attrs.points!.split(' ').map(pair => pair.split(',').map(Number) as [number, number])
    for (const end of ['start', 'end'] as const) {
      const href = tag.attrs[`marker-${end}`]
      if (!href) continue
      const marker = resources.get(href.slice(5, -1))!, tip = points.at(end === 'start' ? 0 : -1)!
      const before = (end === 'start' ? points.slice(1) : points.slice(0, -1).reverse()).find(point => point[0] !== tip[0] || point[1] !== tip[1])!
      const angle = end === 'start' ? Math.atan2(before[1] - tip[1], before[0] - tip[0]) : Math.atan2(tip[1] - before[1], tip[0] - before[0])
      const scale = marker.attrs.markerUnits === 'userSpaceOnUse' ? 1 : Number(tag.attrs['stroke-width'] ?? 1)
      const values = marker.polygon.points!.replaceAll(',', ' ').trim().split(/\s+/).map(Number), transformed: Array<[number, number]> = []
      for (let index = 0; index < values.length; index += 2) {
        const x = (values[index]! - Number(marker.attrs.refX ?? 0)) * scale, y = (values[index + 1]! - Number(marker.attrs.refY ?? 0)) * scale
        transformed.push([tip[0] + x * Math.cos(angle) - y * Math.sin(angle), tip[1] + x * Math.sin(angle) + y * Math.cos(angle)])
      }
      ink.push({ element: tag.attrs[end === 'start' ? 'data-from' : 'data-to']!, polygon: transformed, pad: Number(marker.polygon['stroke-width'] ?? 0) * scale / 2 })
    }
  }
  return ink
}
function emittedMarkerBoxes(svg: string): Box[] {
  return emittedMarkerInk(svg).map(({ polygon, pad }) => {
    const xs = polygon.map(point => point[0]), ys = polygon.map(point => point[1])
    const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad
    return { x, y, width: Math.max(...xs) + pad - x, height: Math.max(...ys) + pad - y }
  })
}
const ANCESTOR = 'C4Deployment\nNode(parent,"Parent","Cloud") {\nContainer(child,"Child","JS")\n}\nRel(child,parent,"Reports up")'
const PARALLEL = 'C4Deployment\nNode(parent,"Parent","Cloud") {\nContainer(child,"Child","JS")\n}\nRel(parent,child,"Deploys")\nRel(child,parent,"Reports")\nBiRel(parent,child,"Coordinates")\nRel(parent,parent,"Maintains")'
const DENSE = `C4Container\nSystem_Boundary(app,"Application") {\n${Array.from({ length: 7 }, (_, i) => `Container(n${i},"Service ${i}","HTTP")`).join('\n')}\n}\n${Array.from({ length: 7 }, (_, from) => Array.from({ length: 6 - from }, (_, j) => `Rel(n${from},n${from + j + 1},"Interaction ${from} to ${from + j + 1}","HTTPS")`).join('\n')).join('\n')}`

describe('C4 measured pixel layout quality', () => {
  test('xmiksay-396 retains the original fixed-label rescue budget before compaction', () => {
    const source = collectSamples().find(sample => sample.id === 'fixture/xmiksay-mermaid-396-c4.mmd')!.source
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value)
    const zone = layout.groups.find(group => group.id === 'zone2')!
    expect<number>(zone.w).toBe(946.46142578125)
  })

  // Ten boundaries of four containers with 150 relationships, the most a C4
  // layout admits, between containers of different boundaries: the routes
  // themselves exhaust the shared route work. A thousand repeated
  // relationships between one pair of 201 cards refuse from their count.
  test.each([
    ['150 relationships between boundaries exhaust the route work', ['C4Container', ...Array.from({ length: 10 }, (_, b) => `System_Boundary(b${b},"B${b}") {\n${Array.from({ length: 4 }, (_, i) => `Container(c${b}_${i},"C ${b} ${i}","T")`).join('\n')}\n}`), ...Array.from({ length: 150 }, (_, j) => `Rel(c${j % 10}_${j % 4},c${(j * 3 + 1) % 10}_${(j + 2) % 4},"R${j}")`)].join('\n'), /physical corridor checks exceed 400000/],
    ['1000 repeated relationships refuse before layout', ['C4Context', ...Array.from({ length: 201 }, (_, i) => `System(n${i},"Card ${i}")`), ...Array.from({ length: 1000 }, () => 'Rel(n0,n1,"Repeated")')].join('\n'), /1000 relationships exceed the 150 a C4 layout routes/],
  ])('eager and lazy rendering refuse instead of retaining an unchecked route: %s', async (_name, source, message) => {
    expect(() => renderMermaidSVG(source)).toThrow(C4RouteWorkLimitError)
    expect(() => renderMermaidSVG(source)).toThrow(message)
    const { default: browser } = await import('../browser-lazy/families/c4.ts')
    await expect(renderLoadedFamilySvg(source, {}, browser)).rejects.toMatchObject({ name: 'C4RouteWorkLimitError', code: 'C4_ROUTE_WORK_LIMIT', message: expect.stringMatching(message) })
  })

  // The graph route passes straightened and shortened C4 routes through
  // header bands and titles they do not know, and the routes were then put
  // back while their certificates kept what those passes claimed: official
  // fence #1's E-Mail System -> Customer route, drawn with three bends over
  // the top of the cards between them, claimed a clear straight lane.
  test.each([0, 1, 2, 3, 4])('official C4 fence %d certifies each route as drawn', index => {
    const parsed = parseRegisteredMermaid(extractOfficialCorpus().find(fence => fence.id === `c4:official-syntax/c4.md#${index}`)!.source)
    if (!parsed.ok) throw new Error('Expected structured official C4 source')
    for (const edge of layoutMermaid(parsed.value, { debug: true }).edges) {
      const route = edge.route!, bends = edge.path.length - 2
      expect(route.bendCount, edge.id).toBe(bends)
      expect(route.invariant === 'straight', edge.id).toBe(bends === 0)
      if (bends) expect('directLaneClear' in route && route.directLaneClear, edge.id).not.toBe(true)
    }
  })

  test.each([2, 4])('official C4 fence %s keeps final relationship shafts clear of unrelated cards', index => {
    const source = extractOfficialCorpus().find(fence => fence.id === `c4:official-syntax/c4.md#${index}`)!.source
    expect(() => renderMermaidSVG(source)).not.toThrow()
    expect(verifyMermaid(source).ok).toBe(true)
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'c4') throw new Error('Expected structured official C4 source')
    const layout = layoutMermaid(parsed.value, { debug: true })
    expect(layout.edges).toHaveLength(parsed.value.body.relationships.length)
    for (const edge of layout.edges) {
      const authored = parsed.value.body.relationships.find(relationship => relationship.id === edge.id)!
      expect([edge.from, edge.to]).toEqual([authored.source, authored.target])
      expect(edge.label?.text).toContain(authored.label)
      for (const [id, point] of [[edge.from, edge.path[0]!], [edge.to, edge.path.at(-1)!]] as const) {
        const card = layout.nodes.find(node => node.id === id)!
        expect(point[0] >= card.x - .01 && point[0] <= card.x + card.w + .01 && point[1] >= card.y - .01 && point[1] <= card.y + card.h + .01).toBe(true)
        // A database's top and bottom faces curve up to 8px inside its box.
        expect(Math.min(Math.abs(point[0] - card.x), Math.abs(point[0] - card.x - card.w), Math.abs(point[1] - card.y), Math.abs(point[1] - card.y - card.h))).toBeLessThan(card.shape === 'database' ? 8.01 : .01)
      }
      for (const card of layout.nodes) {
        if (card.id === edge.from || card.id === edge.to) continue
        for (let i = 1; i < edge.path.length; i++) {
          const [ax, ay] = edge.path[i - 1]!, [bx, by] = edge.path[i]!
          const crossed = ax === bx
            ? ax > card.x + .01 && ax < card.x + card.w - .01 && Math.min(Math.max(ay, by), card.y + card.h) - Math.max(Math.min(ay, by), card.y) > .01
            : ay === by && ay > card.y + .01 && ay < card.y + card.h - .01 && Math.min(Math.max(ax, bx), card.x + card.w) - Math.max(Math.min(ax, bx), card.x) > .01
          expect(crossed, `${edge.id} crosses ${card.id}`).toBe(false)
        }
      }
    }
  })

  // mermaid-v13#997: a relationship that crosses a boundary ran through the
  // boundary's header text when only cards were route obstacles. A route
  // entering or leaving a boundary may cross its band edge to edge,
  // vertically, clear of the title text; nothing else meets a band.
  test.each(['fixture/mermaid-v13-997.mmd', 'fixture/mermaid-7492.mmd', ...[0, 1, 2, 3, 4].map(index => `c4:official-syntax/c4.md#${index}`)])('%s keeps every relationship off every boundary header but across it beside the title', id => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value)
    const frames = new Map(layout.groups.map(group => [group.id, group]))
    const bands = (layout.labels ?? []).filter(label => label.id.startsWith('boundary-label:')).map(label => ({ id: label.id, frame: frames.get(label.id.slice('boundary-label:'.length))!, title: label.bounds!, ...label.container! }))
    expect(bands.length).toBeGreaterThan(0)
    const inside = (frame: { x: number; y: number; w: number; h: number }, [x, y]: readonly [number, number]) => x > frame.x + .01 && x < frame.x + frame.w - .01 && y > frame.y + .01 && y < frame.y + frame.h - .01
    for (const edge of layout.edges) for (let i = 1; i < edge.path.length; i++) {
      const [ax, ay] = edge.path[i - 1]!, [bx, by] = edge.path[i]!
      const run = { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) }
      for (const band of bands) {
        const entered = run.x + run.width > band.x + .01 && run.x < band.x + band.w - .01 && run.y + run.height > band.y + .01 && run.y < band.y + band.h - .01
        const crosses = inside(band.frame, edge.path[0]!) !== inside(band.frame, edge.path.at(-1)!)
        const besideTitle = crosses && run.width === 0 && run.y <= band.y + .01 && run.y + run.height >= band.y + band.h - .01 && (run.x < band.title.x || run.x > band.title.x + band.title.w)
        expect(entered && !besideTitle, `${edge.id} enters ${band.id}`).toBe(false)
      }
    }
  })

  // xmiksay-396: zone-2's title covered all of Workflow's top face, so
  // Workflow -> CI server left that face, ran left along under the band and
  // crossed it at the frame's corner; Tool gateway -> Case manager ran 9px
  // under zone-1's band over two cards. A top face under the title of a
  // header its route crosses gives way to the side face towards the free
  // band, and no route runs along the strip between a band and its first row.
  test.each([...['mermaid-3221', 'mermaid-5289', 'mermaid-7183', 'mermaid-7492', 'mermaid-8419', 'mermaid-v13-1177', 'mermaid-v13-997', 'pele-51', 'xmiksay-mermaid-396-c4'].map(name => `fixture/${name}.mmd`), ...[0, 1, 2, 3, 4].map(index => `c4:official-syntax/c4.md#${index}`)])('%s runs no relationship along under a boundary title', id => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'EDGE_UNDER_GROUP_TITLE').map(warning => warning.message)).toEqual([])
  })

  // A relationship between two cards of one boundary stays inside the
  // innermost boundary holding both, and none passes through a boundary that
  // holds neither of its ends. Official fence #4: API Application ->
  // Database left Big Bank plc; #0: two routes left BankBoundary0 and one
  // passed through BankBoundary2.
  test.each([...['mermaid-3221', 'mermaid-5289', 'mermaid-7183', 'mermaid-7492', 'mermaid-8419', 'mermaid-v13-1177', 'mermaid-v13-997', 'pele-51', 'xmiksay-mermaid-396-c4'].map(name => `fixture/${name}.mmd`), ...[0, 1, 2, 3, 4].map(index => `c4:official-syntax/c4.md#${index}`)])('%s keeps every relationship within its boundaries', id => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    expect(groupRespectFindings(layoutMermaid(parsed.value))).toEqual([])
  })

  // mermaid#7492: Web Application -> E-Mail System left the boundary westward
  // on the faces facing each other and circled the canvas (4.35x its ports'
  // distance) although a route out past the header band's end is short.
  // Official fences #1 and #3: relationships 2.1-2.6x their ports' distance
  // never tried other faces, although free faces gave routes about half as
  // long. Customer -> Mobile App in #1 must pass round the end of the header
  // band above Mobile App, so the shortest route is that long. In #2 Single
  // Page Application -> Accounts Summary Controller (2.46x) had no grid line
  // outside the route already in the left gutter, so its face trial went
  // round the right of the canvas; Mobile App ->
  // Accounts Summary Controller must pass round an end of the API
  // Application header band, so every route it has is at least 2.8x. Mobile
  // App -> Sign In Controller must pass round an end too; it leaves by Mobile
  // App's free right face and passes the right end with three bends (2.18x),
  // which costs less than four bends round the left end.
  test.each([
    ['fixture/mermaid-7492.mmd', []],
    ['c4:official-syntax/c4.md#1', ['c4-rel-3']],
    ['c4:official-syntax/c4.md#2', ['c4-rel-7', 'c4-rel-8']],
    ['c4:official-syntax/c4.md#3', []],
  ] as const)('%s: relationships take short clear routes instead of detouring', (id, forced: readonly string[]) => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value)
    const detours = layout.edges.filter(edge => !forced.includes(edge.id)).flatMap(edge => {
      const length = edge.path.slice(1).reduce((sum, [x, y], i) => sum + Math.abs(x - edge.path[i]![0]) + Math.abs(y - edge.path[i]![1]), 0)
      const [sx, sy] = edge.path[0]!, [ex, ey] = edge.path.at(-1)!
      const ratio = length / (Math.abs(ex - sx) + Math.abs(ey - sy))
      return ratio > 2 ? [`${edge.id} ${ratio.toFixed(2)}x`] : []
    })
    expect(detours).toEqual([])
  })

  // Relationship faces are chosen by one route search over the planned faces
  // and every free face of each end. mermaid-v13#997: User -> Ext faced Ext's
  // left face across the boundary and needed four bends round Web and DB,
  // which was short enough (under 1.5x) never to try another face. Entering
  // Ext from above, across the boundary's band beside its title, needs two.
  test('a relationship takes the free faces with the cheapest route in one search (mermaid-v13#997)', () => {
    const parsed = parseRegisteredMermaid(collectSamples().find(sample => sample.id === 'fixture/mermaid-v13-997.mmd')!.source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value), edge = layout.edges.find(item => item.from === 'u' && item.to === 'x')!
    const target = layout.nodes.find(node => node.id === 'x')!, end = edge.path.at(-1)!
    expect(edge.path.length - 2).toBeLessThanOrEqual(2)
    expect(end[1]).toBeCloseTo(target.y, 1)
  })

  // Official fence #0 stacked every child of BankBoundary0 in one column
  // (976 x 2935 px): a child boundary made every shape take a line of its
  // own. Fence #4 stacked its deployment nodes because its one Rel_U became
  // the whole diagram's direction. Shapes pack in lines of c4ShapeInRow, then
  // child boundaries in lines of c4BoundaryInRow; a directional relationship
  // orders only its own pair.
  test('official fences #0 and #4 pack their lines across the page', () => {
    const layoutOf = (index: number) => {
      const parsed = parseRegisteredMermaid(extractOfficialCorpus().find(fence => fence.id === `c4:official-syntax/c4.md#${index}`)!.source)
      if (!parsed.ok) throw new Error('Expected structured official C4 source')
      return layoutMermaid(parsed.value)
    }
    const context = layoutOf(0), at = (layout: typeof context, id: string) => layout.nodes.find(node => node.id === id) ?? layout.groups.find(group => group.id === id)!
    // c4ShapeInRow=3: three customers on the first line, then D and the system.
    expect(new Set(['customerA', 'customerB', 'customerC'].map(id => at(context, id).y)).size).toBe(1)
    expect(at(context, 'customerD').y).toBe(at(context, 'SystemAA').y)
    expect(at(context, 'customerD').y).toBeGreaterThan(at(context, 'customerA').y)
    expect(at(context, 'b1').y).toBeGreaterThan(at(context, 'SystemAA').y)
    const deployment = layoutOf(4)
    expect(at(deployment, 'comp').y).toBe(at(deployment, 'mob').y)
    expect(at(deployment, 'plc').y).toBeGreaterThan(at(deployment, 'mob').y + at(deployment, 'mob').h)
    // Rel_U(web, spa) still puts the web node below the browser.
    expect(at(deployment, 'web').y).toBeGreaterThan(at(deployment, 'spa').y)
  })

  // Every gap was as wide as the widest label of the whole diagram needed
  // (twice its extent plus 48px), and the canvas kept the placement's 40px
  // outer allowance on every side: official fence #0 fitted to 1920 x 1080
  // drew its smallest text at 7.4px. A gap widens only for the labels of the
  // relationships that cross it, and the canvas fits what is drawn.
  test('official fence #0 widens only the gaps its relationships cross and fits its canvas to the drawing', () => {
    const parsed = parseRegisteredMermaid(extractOfficialCorpus().find(fence => fence.id === 'c4:official-syntax/c4.md#0')!.source)
    if (!parsed.ok) throw new Error('Expected structured official C4 source')
    const layout = layoutMermaid(parsed.value), at = (id: string) => layout.nodes.find(node => node.id === id) ?? layout.groups.find(group => group.id === id)!
    // No relationship runs between BankBoundary2 and BankBoundary3, or
    // between the E-mail system and Banking System D: base spacing.
    expect(at('b3').y - at('b2').y - at('b2').h).toBeCloseTo(56, 6)
    expect(at('SystemD').x - at('SystemC').x - at('SystemC').w).toBeCloseTo(56, 6)
    // "Sends e-mails [SMTP]" is drawn in the line under the Internet Banking
    // System, so that gap holds its two-line label and no longer twice it.
    const smtp = layout.edges.find(edge => edge.from === 'SystemAA' && edge.to === 'SystemC')!.label!.bounds!
    expect(at('b1').y - at('SystemAA').y - at('SystemAA').h).toBeGreaterThanOrEqual(smtp.h + 16)
    expect(at('b1').y - at('SystemAA').y - at('SystemAA').h).toBeLessThan(smtp.h * 2 + 48)
    // A margin from the frame on the left and below it (the legend is beside).
    expect(at('b0').x).toBeCloseTo(24, 6)
    expect(layout.bounds.h - at('b0').y - at('b0').h).toBeCloseTo(24, 6)
  })

  // Fitted to a 1920 x 1080 screen, official fences #0 and #4 drew their
  // smallest text at 8.7 and 8.1px. Each boundary's header band held its
  // title plus 16px above and the line leading plus 16px below, and a title
  // wrapped at 260px even in a frame its children made wider (#4's
  // "Customer's computer" took three lines in a 360px frame). A band holds
  // its title's ink and the padding round it, as graph group headers do, and
  // a title wraps only where its frame is narrower.
  test.each([0, 1, 2, 3, 4])('official fence #%i fitted to 1920 x 1080 draws its smallest text at 9px or more', index => {
    const source = extractOfficialCorpus().find(fence => fence.id === `c4:official-syntax/c4.md#${index}`)!.source
    const tags = scanSvgStartTags(renderMermaidSVG(source)), attrs = (name: string) => tags.flatMap(tag => tag.attributes.filter(attr => attr.name === name).map(attr => attr.value))
    const [, , width, height] = attrs('viewBox')[0]!.split(/\s+/).map(Number) as [number, number, number, number]
    const smallest = Math.min(...attrs('font-size').map(Number))
    expect(smallest * Math.min(1920 / width, 1080 / height)).toBeGreaterThanOrEqual(9)
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured official C4 source')
    const layout = layoutMermaid(parsed.value)
    for (const title of layout.labels!.filter(label => label.id.startsWith('boundary-label:'))) {
      // The title's lines are 1.3 font sizes apart; its ink ends one font
      // size below the last line's top.
      const ink = title.bounds!.h - title.bounds!.h / title.text.split('\n').length * (1 - 1 / 1.3)
      expect(title.container!.h - ink, title.id).toBeCloseTo(16, 1)
    }
    if (index === 4) expect(layout.labels!.find(label => label.id === 'boundary-label:comp')!.text.split('\n')).toHaveLength(2)
  })

  // A gap took twice the widest caption of any relationship crossing it,
  // wherever that caption was drawn: mermaid-7492's E-mail system and
  // Mainframe stood 308px apart with no caption between them, and
  // xmiksay-396's gap between zone-2 and zone-1 was 588px for "Findings,
  // evidence metadata, ..." drawn at the canvas's left. A gap wider than the
  // base spacing holds a caption, a route or an arrowhead.
  // (mermaid-7492's Mainframe stands over the run that enters it from below,
  // 16px outside the boundary's wall, its port at the end of its face's
  // middle half, so its gap is held from outside it.)
  test.each(['mermaid-v13-997'])('fixture/%s.mmd widens a gap only where a relationship is drawn in it', name => {
    const parsed = parseRegisteredMermaid(collectSamples().find(sample => sample.id === `fixture/${name}.mmd`)!.source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value), items = [...layout.nodes, ...layout.groups], byId = new Map(items.map(item => [item.id, item]))
    const drawn = layout.edges.flatMap(edge => [...edge.path.map(([x, y]) => ({ x, y })), ...(edge.label ? [edge.label] : [])])
    const holds = (x0: number, x1: number, y0: number, y1: number) => drawn.some(point => point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1)
    const members = new Set(layout.groups.flatMap(group => group.members))
    for (const siblings of [items.filter(item => !members.has(item.id)), ...layout.groups.map(group => group.members.map(id => byId.get(id)!))]) {
      const lines = [...new Set(siblings.map(item => item.y))].sort((a, b) => a - b).map(y => siblings.filter(item => item.y === y).sort((a, b) => a.x - b.x))
      lines.forEach((line, index) => {
        const top = line[0]!.y, bottom = Math.max(...line.map(item => item.y + item.h))
        for (let k = 1; k < line.length; k++) {
          const left = line[k - 1]!.x + line[k - 1]!.w, right = line[k]!.x
          if (right - left > 56.5) expect(holds(left, right, top, bottom), `${line[k - 1]!.id} | ${line[k]!.id}`).toBe(true)
        }
        const next = lines[index + 1]
        if (next && Math.min(...next.map(item => item.y)) - bottom > 56.5) expect(holds(-Infinity, Infinity, bottom, Math.min(...next.map(item => item.y))), `below ${line.map(item => item.id)}`).toBe(true)
      })
    }
  })

  // The drawing was placed and routed, measured for the gaps its captions
  // sat in, and placed and routed again, up to six times: xmiksay-396
  // searched its routes five times (688,000 grid steps against a limit of
  // 400,000 for one drawing) and official fence #2 alternated between two
  // placements until the cap. A layout now searches its routes once and
  // closes the room no caption took by compaction.
  test.each([...['mermaid-3221', 'mermaid-5289', 'mermaid-7183', 'mermaid-7492', 'mermaid-8419', 'mermaid-v13-1177', 'mermaid-v13-997', 'pele-51', 'xmiksay-mermaid-396-c4'].map(name => `fixture/${name}.mmd`), ...[0, 1, 2, 3, 4].map(index => `c4:official-syntax/c4.md#${index}`)])('%s searches its routes once', id => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const drawings = spyOn(routing, 'routeC4Pixels')
    try {
      layoutC4Diagram(parseC4Diagram(source))
      expect(drawings).toHaveBeenCalledTimes(1)
    } finally {
      drawings.mockRestore()
    }
  })

  // What the redo reached, fitted to 1920 x 1080: official fences #0 and #4
  // at 9.2 and 9.1px, xmiksay-396 at 6.7px with 50 crossings and 83 bends
  // (after 5.2px on a 4043 x 1668 canvas before it), mermaid-7492 with 9
  // bends. Compacting the routed drawing closes each gap to what is drawn in
  // it; a route taking another port of its face where that saves a bend or a
  // crossing, and a bent route drawn straight once its two cards stand
  // level, hold the crossings and lower the bends (official fence #2, 11
  // bends in the accessible-high-contrast look before compaction, drew 13
  // after it until a route on a shared face or into a side face could be
  // straightened).
  test.each([
    ['c4:official-syntax/c4.md#0', 9.5, 1, 9, 'default'],
    ['c4:official-syntax/c4.md#4', 9.5, 0, 8, 'default'],
    ['fixture/xmiksay-mermaid-396-c4.mmd', 7.4, 50, 72, 'default'],
    ['fixture/mermaid-7492.mmd', 11, 0, 4, 'default'],
    ['c4:official-syntax/c4.md#2', 11, 3, 11, 'default'],
    ['c4:official-syntax/c4.md#2', 12, 3, 12, 'accessible-high-contrast'],
    // Drawn straight once its cards close up, E-Mail System -> Customer's
    // caption fits on the run beside its arrowhead but not at its middle.
    ['fixture/mermaid-7492.mmd', 11, 0, 4, 'accessible-high-contrast'],
  ] as const)('%s fitted to 1920 x 1080 draws its smallest text at %fpx or more, with at most %i crossings and %i bends in the %s look', (id, size, crossings, bends, look) => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const options = look === 'default' ? {} : { style: [look] }
    const tags = scanSvgStartTags(renderMermaidSVG(source, options)), attrs = (attr: string) => tags.flatMap(tag => tag.attributes.filter(item => item.name === attr).map(item => item.value))
    const [, , width, height] = attrs('viewBox')[0]!.split(/\s+/).map(Number) as [number, number, number, number]
    expect(Math.min(...attrs('font-size').map(Number)) * Math.min(1, 1920 / width, 1080 / height)).toBeGreaterThanOrEqual(size)
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const quality = measureQuality(layoutMermaid(parsed.value, options))
    expect(quality.edgeCrossings).toBeLessThanOrEqual(crossings)
    expect(quality.routeGeometry!.bends).toBeLessThanOrEqual(bends)
  })

  // mermaid#7492: Web Application -> Mainframe enters Mainframe from below,
  // up a run 16px outside the boundary's right wall. Compaction held that
  // port at the face's centre, so Mainframe stood 228px from the E-mail
  // system with nothing drawn between them (1244px canvas, 1204px before
  // the drawing was compacted). A port alone on its face slides within the
  // face's middle half, so Mainframe stands as near the E-mail system as
  // that run lets it, and a lone port keeps where the routing put it where
  // the room allows: Customer -> Single-Page App beside the boundary's
  // title, not in the middle of its room.
  test('a port alone on its face slides along it, so its card is not held apart by a run beside it (mermaid#7492)', () => {
    const parsed = parseRegisteredMermaid(collectSamples().find(sample => sample.id === 'fixture/mermaid-7492.mmd')!.source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value), at = (id: string) => layout.nodes.find(node => node.id === id) ?? layout.groups.find(group => group.id === id)!
    const mainframe = at('mainframe'), mail = at('mailSystem'), boundary = at('c1'), route = (from: string, to: string) => layout.edges.find(edge => edge.from === from && edge.to === to)!.path
    const [portX, portY] = route('webApp', 'mainframe').at(-1)!
    expect(portY).toBeCloseTo(mainframe.y + mainframe.h, 1)
    expect(portX).toBeGreaterThanOrEqual(boundary.x + boundary.w + 16 - .01)
    // Mainframe stands at the base spacing from the E-mail system, or as
    // near it as its port's middle half reaches the run.
    expect(Math.min(mainframe.x - mail.x - mail.w - 56, mainframe.x + mainframe.w * .75 - portX)).toBeCloseTo(0, 1)
    // Held at the face's centre, the port would stand Mainframe a quarter of
    // its width further right: about 1320px at Inter advances, where the
    // slid port draws 1245px (1174px at the class estimate, its 71px growth
    // the cards' and captions' measured text).
    expect(layout.bounds.w).toBeLessThan(1280)
    // Customer -> Mainframe enters the middle of Mainframe's top face.
    expect(route('customer', 'mainframe').at(-1)![0]).toBeCloseTo(mainframe.x + mainframe.w / 2, 1)
    const title = layout.labels!.find(label => label.id === 'boundary-label:c1')!.bounds!, [spaX] = route('customer', 'spa')[0]!
    expect(route('customer', 'spa')).toHaveLength(2)
    expect(spaX - title.x - title.w).toBeCloseTo(12, 1)
  })

  // Official fence #2 was routed with Mobile App standing right of Accounts
  // Summary Controller and Database right of Security Component; once the
  // drawing closed up, both pairs stood level, but only a two-bend step
  // between faces a route had to itself was drawn straight. Mobile App ->
  // Accounts Summary Controller shares both faces with another route (a
  // 14px jog in the default look), and in the accessible-high-contrast
  // look Security Component -> Database turned into Database's side face
  // and Mobile App's route into Accounts Summary Controller's side face (13
  // bends, 11 before 3624ab673). A bent route between two cards whose
  // facing faces now share a line in their middle halves is drawn straight
  // there when the run keeps every separation.
  test.each([
    ['default', 'ma', 'accounts'],
    ['accessible-high-contrast', 'security', 'db'],
  ] as const)('official fence #2 in the %s look draws %s -> %s straight between the faces its cards now face each other by', (look, from, to) => {
    const parsed = parseRegisteredMermaid(extractOfficialCorpus().find(fence => fence.id === 'c4:official-syntax/c4.md#2')!.source)
    if (!parsed.ok) throw new Error('Expected structured official C4 source')
    const layout = layoutMermaid(parsed.value, look === 'default' ? {} : { style: [look] }), path = layout.edges.find(edge => edge.from === from && edge.to === to)!.path
    expect(path).toHaveLength(2)
    expect(path[0]![0]).toBe(path[1]![0])
    for (const [card, [x]] of [[layout.nodes.find(node => node.id === from)!, path[0]!], [layout.nodes.find(node => node.id === to)!, path[1]!]] as const) {
      expect(x).toBeGreaterThanOrEqual(card.x + card.w / 4 - .01)
      expect(x).toBeLessThanOrEqual(card.x + card.w * 3 / 4 + .01)
    }
  })

  // Compaction keeps the order of what is drawn, so a direction hint
  // survives it: without the hint's order C slides up beside A, the room
  // between them being free.
  test('a direction hint between two cards holds after the drawing is compacted', () => {
    const layout = layoutC4Diagram(parseC4Diagram('C4Context\nSystem(a,"A")\nSystem(b,"B")\nSystem(c,"C")\nSystem(d,"D")\nRel(a,b,"Uses")\nLay_D(a,c)\nLay_R(b,d)'))
    const at = (id: string) => layout.nodes.find(node => node.id === id)!
    expect(at('c').y).toBeGreaterThanOrEqual(at('a').y + at('a').height + layout.config.rowGap - .01)
    expect(at('d').x).toBeGreaterThanOrEqual(at('b').x + at('b').width + layout.config.gap - .01)
    expect(layout.diagnostics).toEqual([])
  })

  // A bent route straightens only where the straight run crosses no route
  // the bent one did not. S -> T steps out to x=200 and back; A crosses that
  // step twice and the straight run once. B crosses only the straight run:
  // both runs then cross routes twice, but B is a new crossing.
  test.each([
    ['without B, crossing A once instead of twice', false, 2],
    ['with B, crossing a route the bent run did not', true, 6],
  ] as const)('a bent route between facing cards is straightened %s', (_, withB, length) => {
    const card = (id: string, y: number) => ({ id, label: id, shape: 'rectangle' as const, x: 0, y, width: 100, height: 60 })
    const route = (id: string, source: string, target: string, points: Array<[number, number]>) => ({ id, source, target, style: 'solid' as const, hasArrowStart: false, hasArrowEnd: false, points: points.map(([x, y]) => ({ x, y })) })
    const edges = [
      route('e', 's', 't', [[50, 60], [50, 100], [200, 100], [200, 300], [50, 300], [50, 400]]),
      route('a', 'p', 'q', [[150, 250], [150, 50], [120, 50], [120, 150], [-50, 150]]),
      ...withB ? [route('b', 'p', 'q', [[20, 250], [100, 250]])] : [],
    ]
    straightenRoutes({ nodes: [card('s', 0), card('t', 400)], groups: [], edges }, {
      gap: { x: 40, y: 40 }, padding: 16, titlePadding: 8, minimumWidth: 100, lineWidth: 1, parents: new Map(), lines: [], order: [],
      title: () => [0, 0], endAnchored: new Set(), offset: () => ({ x: 0, y: 0 }), lead: () => 8,
      face: (id, side) => side === 'B' || side === 'T' ? { range: [25, 75], at: x => ({ x, y: id === 's' ? 60 : 400 }) } : undefined,
    })
    expect(edges[0]!.points).toHaveLength(length)
  })

  // A route bent round what stood between its cards turns once where the
  // closed drawing leaves room for the corner, crossing no route its bent
  // route did not (mermaid#7492's Web Application -> Mainframe, three bends
  // round the routed drawing's Database, in the accessible-high-contrast
  // look). S -> T steps right, down and right again; B crosses only the
  // corner's run down into T.
  test.each([
    ['without B, out of S level and down into T', false, [[100, 30], [350, 30], [350, 200]]],
    ['with B, which only the turned route would cross', true, [[100, 30], [150, 30], [150, 120], [350, 120], [350, 200]]],
  ] as const)('a bent route between cards facing on neither axis turns once %s', (_, withB, points) => {
    const card = (id: string, x: number, y: number) => ({ id, label: id, shape: 'rectangle' as const, x, y, width: 100, height: 60 })
    const route = (id: string, source: string, target: string, at: ReadonlyArray<readonly [number, number]>) => ({ id, source, target, style: 'solid' as const, hasArrowStart: false, hasArrowEnd: false, points: at.map(([x, y]) => ({ x, y })) })
    const edges = [route('e', 's', 't', [[100, 30], [150, 30], [150, 120], [350, 120], [350, 200]]), ...withB ? [route('b', 'p', 'q', [[300, 100], [420, 100]])] : []]
    let leads = 0
    const markers = spyOn(pixelLabels, 'c4MarkerRectangles')
    try {
      angleRoutes({ nodes: [card('s', 0, 0), card('t', 300, 200)], groups: [], edges }, {
        gap: { x: 40, y: 40 }, padding: 16, titlePadding: 8, minimumWidth: 100, lineWidth: 1, parents: new Map(), lines: [], order: [],
        title: () => [0, 0], endAnchored: new Set(), offset: () => ({ x: 0, y: 0 }), lead: () => { leads++; return 8 },
        face: (id, side) => id === 's' && side === 'R' ? { range: [15, 45], at: y => ({ x: 100, y }) } : id === 't' && side === 'T' ? { range: [325, 375], at: x => ({ x, y: 200 }) } : undefined,
      })
      // Sliding the ports leaves both terminal clearances unchanged.
      expect(leads).toBeLessThanOrEqual(2)
      // B never moves during the trials. Its obstacles need measuring only once.
      if (withB) expect(markers.mock.calls.filter(([other]) => other === edges[1]).length).toBeLessThanOrEqual(1)
    } finally {
      markers.mockRestore()
    }
    expect(edges[0]!.points.map(point => [point.x, point.y])).toEqual(points.map(point => [...point]))
  })

  test.each([[79.989, 640], [79.991, 0]] as const)('a card between distant rows keeps the last horizontal constraint at y=%s', (y, expectedX) => {
    const card = (id: string, x: number, y: number) => ({ id, label: id, shape: 'rectangle' as const, x, y, width: 40, height: 40 })
    const nodes = Array.from({ length: 64 }, (_, i) => card(String(i), i % 8 * 200, Math.floor(i / 8) * 200))
    // One card among the second row's entries is just within or outside
    // the first row's clearance. It must either follow eight 80px pitches
    // or fit beneath the first card, independent of its neighbours in order.
    nodes.splice(14, 0, card('extra', 1600, y))
    const proposal = proposeC4Compaction({ nodes, groups: [], edges: [] }, {
      gap: { x: 40, y: 40 }, padding: 16, titlePadding: 8, minimumWidth: 100, lineWidth: 1, parents: new Map(), lines: [], order: [],
      title: () => [0, 0], endAnchored: new Set(), offset: () => ({ x: 0, y: 0 }), lead: () => 8, face: () => undefined,
    })
    expect(proposal.nodes.find(node => node.id === 'extra')!.x).toBe(expectedX)
  })

  // A caption the routed drawing left crossed by another route keeps that
  // route across it, but not at a fixed distance from the route's end:
  // xmiksay-396's gw -> local caption, crossed by Risk connector ->
  // Database's run, held Model gateway 686px from Risk connector's port. Here
  // S -> D's run crosses G -> L's caption; L closes to the card gap beside S
  // and the run still passes under the whole caption.
  test('a caption crossed by another route lets the cards close while the route stays across it', () => {
    const card = (id: string, x: number, y: number) => ({ id, label: id, shape: 'rectangle' as const, x, y, width: 100, height: 100 })
    const route = (id: string, source: string, target: string, points: Array<[number, number]>) => ({ id, source, target, style: 'solid' as const, hasArrowStart: false, hasArrowEnd: false, points: points.map(([x, y]) => ({ x, y })) })
    const nodes = [card('s', 0, 200), card('l', 600, 200), card('g', 600, 0), card('d', 900, 200)]
    const crossed = { ...route('gl', 'g', 'l', [[650, 100], [650, 200]]), label: 'local', labelBlock: preparePixelText('local', { display: 'literal', fontSize: 12, fontWeight: 400 }), labelPosition: { x: 650, y: 150 } }
    const edges = [crossed, route('sd', 's', 'd', [[50, 200], [50, 150], [950, 150], [950, 200]])]
    const routed = { nodes, groups: [], edges }
    const original = structuredClone(routed)
    const proposal = proposeC4Compaction(routed, {
      gap: { x: 40, y: 40 }, padding: 16, titlePadding: 8, minimumWidth: 100, lineWidth: 1, parents: new Map(), lines: [], order: [],
      title: () => [0, 0], endAnchored: new Set(), offset: () => ({ x: 0, y: 0 }), lead: () => 8,
      face: (_, side, at) => side === 'B' || side === 'T' ? { range: [at.x + 25, at.x + 75], at: x => ({ x, y: side === 'T' ? at.y : at.y + 100 }) } : undefined,
    })
    // A later visibility rejection must still have the whole routed drawing.
    expect(routed).toEqual(original)
    const byId = new Map(proposal.nodes.map(node => [node.id, node]))
    const [s, l] = [byId.get('s')!, byId.get('l')!], caption = c4LabelBox(proposal.edges[0]!)!, run = proposal.edges[1]!.points
    expect(l.x - s.x - s.width).toBeCloseTo(40, 1)
    expect(run[1]!.y).toBeGreaterThan(caption.y)
    expect(run[1]!.y).toBeLessThan(caption.y + caption.height)
    expect(Math.min(run[1]!.x, run[2]!.x)).toBeLessThanOrEqual(caption.x)
    expect(Math.max(run[1]!.x, run[2]!.x)).toBeGreaterThanOrEqual(caption.x + caption.width)
  })

  // The port slide that turns a lone relationship's jog into one straight
  // run keeps the rules its route was searched under: it crosses no
  // relationship more often than the bent route did. Here c5 -> c4's slid
  // run crossed c7 -> c6, c10 -> c7, c8 -> c7 and c2 -> c7, none of which its
  // bent route crosses (a reduced random C4 diagram).
  test('the port slide crosses no relationship the bent route avoided', () => {
    const parsed = parseRegisteredMermaid(['C4Context', 'System_Boundary(b1, "b1") {', '  System(c3, "c3 sys")', '  System(c4, "c4 sys")', '  System(c8, "c8 sys")', '}', 'System_Boundary(b2, "b2") {', '  System(c2, "c2 sys")', '}',
      'Person(c1, "c1 node")', 'System(c5, "c5 node")', 'Person(c6, "c6 node")', 'System(c7, "c7 node")', 'System(c10, "c10 node")',
      'Rel(c7, c6, "calls")', 'Rel(c10, c7, "calls")', 'Rel(c8, c7, "sends")', 'Rel(c5, c4, "calls")', 'Rel(c7, c2, "uses")', 'Rel(c2, c7, "sends")'].join('\n'))
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const edges = layoutMermaid(parsed.value).edges
    const runs = (path: readonly (readonly [number, number])[]) => path.slice(1).map((end, at) => [path[at]!, end] as const)
    const cross = ([[ax, ay], [bx, by]]: readonly [readonly [number, number], readonly [number, number]], [[cx, cy], [dx, dy]]: readonly [readonly [number, number], readonly [number, number]]) => {
      const [v, h] = ax === bx ? [[ax, ay, by], [cy, cx, dx]] : [[cx, cy, dy], [ay, ax, bx]]
      return v[0]! > Math.min(h[1]!, h[2]!) && v[0]! < Math.max(h[1]!, h[2]!) && h[0]! > Math.min(v[1]!, v[2]!) && h[0]! < Math.max(v[1]!, v[2]!)
    }
    const slid = edges.find(edge => edge.from === 'c5' && edge.to === 'c4')!
    const crossed = edges.filter(edge => edge !== slid && runs(slid.path).some(run => runs(edge.path).some(other => (run[0][0] === run[1][0]) !== (other[0][0] === other[1][0]) && cross(run, other))))
    expect(crossed.map(edge => `${edge.from}->${edge.to}`)).toEqual([])
  })

  // A route keeps its runs off its own cards' outlines, which its leads
  // reach at their true size. Official fence #0 with tighter gaps ran
  // E-mail system -> Banking Customer A up along the E-mail system's edge.
  test.each([...['mermaid-7492', 'xmiksay-mermaid-396-c4'].map(name => `fixture/${name}.mmd`), ...[0, 1, 2, 3, 4].map(index => `c4:official-syntax/c4.md#${index}`)])('%s runs no route along its own card', id => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    const layout = layoutMermaid(parsed.value)
    for (const edge of layout.edges) for (const card of layout.nodes.filter(node => node.id === edge.from || node.id === edge.to)) for (let i = 1; i < edge.path.length; i++) {
      const [ax, ay] = edge.path[i - 1]!, [bx, by] = edge.path[i]!
      const along = ax === bx
        ? Math.min(Math.max(ay, by), card.y + card.h) - Math.max(Math.min(ay, by), card.y) > 10 && [card.x, card.x + card.w].some(x => Math.abs(x - ax) < 8)
        : Math.min(Math.max(ax, bx), card.x + card.w) - Math.max(Math.min(ax, bx), card.x) > 10 && [card.y, card.y + card.h].some(y => Math.abs(y - ay) < 8)
      expect(along, `${edge.id} runs along ${card.id}`).toBe(false)
    }
  })

  // A caption sits on its own route: its painted halo meets one of the
  // route's runs. Official fence #0's UpdateRelStyle offsets (-50, -40) for
  // "Sends e-mails [SMTP]" were written for Mermaid's straight line and left
  // the caption 60px from its route beside another; the seat search also
  // offered seats 6 and 20px beside a run. Eleven captions of six real
  // diagrams sat more than 4px off their routes.
  test.each([...['mermaid-3221', 'mermaid-5289', 'mermaid-7183', 'mermaid-7492', 'mermaid-8419', 'mermaid-v13-1177', 'mermaid-v13-997', 'pele-51', 'xmiksay-mermaid-396-c4'].map(name => `fixture/${name}.mmd`), ...[0, 1, 2, 3, 4].map(index => `c4:official-syntax/c4.md#${index}`)])('%s seats every caption on its own route', id => {
    const source = id.startsWith('fixture/') ? collectSamples().find(sample => sample.id === id)!.source : extractOfficialCorpus().find(fence => fence.id === id)!.source
    const svg = renderMermaidSVG(source), { halos, routes } = painted(svg)
    for (const halo of halos) {
      const route = routes.find(item => item.id === halo.id)!
      const gap = Math.min(...route.points.slice(1).map(([bx, by], i) => {
        const [ax, ay] = route.points[i]!
        return Math.hypot(Math.max(halo.x - Math.max(ax, bx), 0, Math.min(ax, bx) - halo.x - halo.width), Math.max(halo.y - Math.max(ay, by), 0, Math.min(ay, by) - halo.y - halo.height))
      }))
      expect(gap, `${halo.id} caption off its route`).toBeLessThanOrEqual(4)
    }
    expect(verifyMermaid(source).warnings.filter(item => item.code === 'CONTENT_OCCLUDED')).toEqual([])
  })

  // Official fence #4: Oracle - Primary holds only the Database, and its
  // centred title (and bigbank-db01's above it) covered the middle of the
  // Database's top face, so API Application -> Database could not enter
  // straight from above and came round to its left face. A start-anchored
  // title leaves the right of the band free, and a lone top port under a
  // crossed title moves beside it.
  test('official fence #4 enters the database straight down beside its boundary titles', () => {
    const parsed = parseRegisteredMermaid(extractOfficialCorpus().find(fence => fence.id === 'c4:official-syntax/c4.md#4')!.source)
    if (!parsed.ok) throw new Error('Expected structured official C4 source')
    const layout = layoutMermaid(parsed.value), edge = layout.edges.find(item => item.from === 'api' && item.to === 'db')!
    const db = layout.nodes.find(node => node.id === 'db')!, api = layout.nodes.find(node => node.id === 'api')!
    expect(edge.path).toHaveLength(2)
    const [x0, y0] = edge.path[0]!, [x1, y1] = edge.path[1]!
    expect(x0).toBe(x1)
    expect(y0).toBeCloseTo(api.y + api.h, 1)
    expect(y1).toBeLessThan(db.y + 9)
    expect(x1).toBeGreaterThan(db.x + db.w * 0.1)
    expect(x1).toBeLessThan(db.x + db.w * 0.9)
    // Unaligned boundary titles start at the frame's left padding.
    for (const id of ['bigbankdb01', 'oracle']) {
      const frame = layout.groups.find(group => group.id === id)!, title = layout.labels!.find(label => label.id === `boundary-label:${id}`)!.bounds!
      expect(title.x).toBeCloseTo(frame.x + 16, 0)
    }
  })

  // docs/diagram-families.md's C4 example: the arrowhead on the Orders
  // database's side wall reached the wall's stroke band as every attached
  // arrowhead does, but the database was one elliptical-arc outline path, so
  // paint certification could not prove the later-painted body clear of it
  // (POTENTIAL_OCCLUSION). Each row puts arrowheads on another face of a
  // database; the caps are curved, so ports off their centre sit inside the box.
  test.each([
    ['a side wall inside a boundary', 'C4Container\n  Person(customer, "Customer")\n  System_Boundary(shop, "Online shop") {\n    Container(api, "API", "TypeScript", "Accepts orders")\n    ContainerDb(db, "Orders", "PostgreSQL")\n  }\n  Rel(customer, api, "Places order", "HTTPS")\n  Rel(api, db, "Stores order", "SQL")', 1],
    ['the top cap, two parallel and one reciprocal', 'C4Container\n  UpdateLayoutConfig($c4ShapeInRow="1")\n  Container(api, "API")\n  ContainerDb(db, "DB")\n  Rel(api, db, "Writes")\n  Rel(api, db, "Reads")\n  Rel(db, api, "Notifies")', 2],
    ['the bottom cap, two parallel and one reciprocal', 'C4Container\n  UpdateLayoutConfig($c4ShapeInRow="1")\n  ContainerDb(db, "DB")\n  Container(api, "API")\n  Rel(api, db, "Writes")\n  Rel(api, db, "Reads")\n  Rel(db, api, "Notifies")', 2],
    ['a bidirectional start marker', 'C4Context\n  SystemDb(db, "Store")\n  System(app, "App")\n  BiRel(db, app, "Syncs")', 1],
  ] as const)('an arrowhead on %s of a database stays in its outline band and certifies', (_name, source, count) => {
    // The certificate is read, so the render asks for it (plan decision 45).
    const { receipt, svg } = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source)), layout = layoutMermaidWithReceipt(source)
    expect(receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
    expect(layout.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
    const db = layout.layout.nodes.find(node => node.id === 'db')!
    // The cylinder with the routing's 8px caps: its body, and its outline as
    // segments (the caps sampled finely). Ink inside the cylinder farther from
    // the outline than the 0.375px half width of the default 0.75px outline
    // is over the fill, beyond the band the outline paints.
    const half = 0.375, cx = db.x + db.w / 2, rx = db.w / 2, top = db.y + 8, bottom = db.y + db.h - 8
    type Point = readonly [number, number]
    const cap = (cy: number, from: number): Point[] => Array.from({ length: 2049 }, (_, k) => [cx + rx * Math.cos(from + k * Math.PI / 2048), cy + 8 * Math.sin(from + k * Math.PI / 2048)] as const)
    const outline: Array<readonly [Point, Point]> = [[[db.x, top], [db.x, bottom]], [[db.x + db.w, top], [db.x + db.w, bottom]],
      ...[cap(top, Math.PI), cap(top, 0), cap(bottom, 0)].flatMap(points => points.slice(1).map((point, k) => [points[k]!, point] as const))]
    const distance = ([px, py]: [number, number]) => Math.min(...outline.map(([[ax, ay], [bx, by]]) => {
      const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
      return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay))
    }))
    const inside = ([px, py]: [number, number]) => px > db.x && px < db.x + db.w && py >= top && py <= bottom || [top, bottom].some(cy => ((px - cx) / rx) ** 2 + ((py - cy) / 8) ** 2 < 1)
    const within = (point: [number, number], inset: number) => inside(point) && distance(point) > inset + 1e-6
    const markers = emittedMarkerInk(svg).filter(marker => marker.element === 'db')
    expect(markers).toHaveLength(count)
    for (const { polygon, pad } of markers) {
      // The polygon's edges, swept by the round-joined stroke.
      const ink = polygon.flatMap((a, i) => {
        const b = polygon[(i + 1) % polygon.length]!
        return Array.from({ length: 17 }, (_, t) => [a[0] + (b[0] - a[0]) * t / 16, a[1] + (b[1] - a[1]) * t / 16] as const)
      }).flatMap(([x, y]) => Array.from({ length: 16 }, (_, k) => [x + pad * Math.cos(k * Math.PI / 8), y + pad * Math.sin(k * Math.PI / 8)] as [number, number]))
      expect(ink.filter(point => within(point, half))).toEqual([])
      // The tip meets the outline rather than stopping short of it.
      expect(ink.some(point => within(point, 0))).toBe(true)
    }
  })

  test('the official deployment fence draws no two relationships along one line', () => {
    const source = extractOfficialCorpus().find(fence => fence.id === 'c4:official-syntax/c4.md#4')!.source
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected structured official C4 source')
    const layout = layoutMermaid(parsed.value)
    const runs = layout.edges.flatMap(edge => edge.path.slice(1).map((end, i) => ({ id: edge.id, a: edge.path[i]!, b: end })))
    for (const [i, p] of runs.entries()) for (const q of runs.slice(i + 1)) {
      if (p.id === q.id) continue
      const axis = p.a[0] === p.b[0] && q.a[0] === q.b[0] && p.a[0] === q.a[0] ? 1 : p.a[1] === p.b[1] && q.a[1] === q.b[1] && p.a[1] === q.a[1] ? 0 : undefined
      if (axis === undefined) continue
      const shared = Math.min(Math.max(p.a[axis]!, p.b[axis]!), Math.max(q.a[axis]!, q.b[axis]!)) - Math.max(Math.min(p.a[axis]!, p.b[axis]!), Math.min(q.a[axis]!, q.b[axis]!))
      expect(shared, `${p.id} and ${q.id} share a line`).toBeLessThanOrEqual(0.01)
    }
  })

  test('public C4 projections retain the text drawn on cards, frames, routes, title and legend', () => {
    const source = 'C4Deployment\ntitle Runtime\nNode(parent,"Production","Linux") {\nContainer(api,"API","Go")\n}\nPerson(user,"User")\nRel(user,api,"Calls","HTTPS")'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const layout = layoutMermaid(parsed.value)
    const quality = measureQuality(layout)
    expect(quality.labelMeasurement.measuredNodes).toBe(2)
    expect(quality.labelMeasurement.unmeasuredNodes).toBe(0)
    expect(quality.labelMeasurement.measuredEdges).toBe(1)
    expect(quality.labelMeasurement.unmeasuredEdges).toBe(0)
    expect(layout.labels?.some(label => label.id === 'boundary-label:parent' && label.text.includes('Production'))).toBe(true)
    expect(layout.labels?.some(label => label.id === 'title' && label.text === 'Runtime')).toBe(true)
    expect(layout.labels?.some(label => label.id === 'legend:heading' && label.text === 'Legend')).toBe(true)
    expect(layout.labels!.filter(label => label.id.startsWith('legend:entry:')).length).toBeGreaterThan(0)
    expect(quality.labelLegibility).toBe(1)
    expect(verifyMermaid(parsed.value).warnings.some(warning => warning.code === 'RENDER_FAILED')).toBe(false)
  })

  test('person and database label bounds use their emitted glyph offsets', () => {
    const source = 'C4Context\nPerson(user,"User")\nContainerDb(store,"Store","SQL")'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const layout = layoutMermaid(parsed.value), svg = renderMermaidSVG(source)
    for (const [id, shape] of [['user', 'person'], ['store', 'container']] as const) {
      const start = svg.indexOf(`class="node c4-${shape}"`)
      expect(start).toBeGreaterThan(0)
      const text = scanSvgStartTags(svg.slice(start)).find(tag => tag.name === 'text')!
      const attrs = Object.fromEntries(text.attributes.map(attribute => [attribute.name, attribute.value]))
      const bounds = layout.nodes.find(node => node.id === id)!.labelBounds!
      expect(bounds.x + bounds.w / 2).toBeCloseTo(Number(attrs.x), 8)
      expect(bounds.y + bounds.h / 2).toBeCloseTo(Number(attrs.y), 8)
    }
  })

  test.each(['off-canvas-text', 'missing-relation', 'duplicate-relation', 'endpoint', 'marker', 'node-text', 'group-text', 'edge-text', 'text-display', 'text-transform', 'title-text', 'legend-text', 'legend-heading', 'missing-title', 'missing-legend'] as const)('eager and lazy C4 reject %s before lowering once', async mutation => {
    const source = 'C4Deployment\ntitle Runtime\nNode(parent,"Production","Linux") {\nContainer(api,"API","Go")\n}\nPerson(user,"User")\nRel(user,api,"Calls","HTTPS")'
    const eager = getFamily('c4')!
    const { default: browser } = await import('../browser-lazy/families/c4.ts')
    for (const [descriptor, lazy] of [[eager, false], [browser, true]] as const) {
      let layoutCalls = 0
      let loweringCalls = 0
      const invalid: FamilyDescriptor = {
        ...descriptor,
        layout: context => {
          layoutCalls++
          const result = descriptor.layout!(context)
          const positioned = ('positioned' in result ? result.positioned : result) as PositionedC4Diagram
          const node = positioned.nodes[0]!
          if (mutation === 'off-canvas-text') node.labelBlock = { ...node.labelBlock!, width: positioned.width * 10 }
          if (mutation === 'missing-relation') positioned.edges = []
          if (mutation === 'duplicate-relation') positioned.edges.push({ ...positioned.edges[0]! })
          if (mutation === 'endpoint') positioned.edges[0]!.target = 'user'
          if (mutation === 'marker') positioned.edges[0]!.hasArrowEnd = false
          if (mutation === 'node-text' || mutation === 'group-text' || mutation === 'edge-text') {
            const owner = mutation === 'node-text' ? node : mutation === 'group-text' ? positioned.groups[0]! : positioned.edges[0]!
            const block = owner.labelBlock!
            owner.labelBlock = preparePixelText('Zebra', { display: 'literal', fontSize: block.fontSize, fontWeight: block.fontWeight })
          }
          if (mutation === 'text-display' || mutation === 'text-transform') {
            const block = node.labelBlock!
            node.labelBlock = { ...block, prepared: { ...block.prepared, ...(mutation === 'text-display' ? { display: 'formatted' as const } : { transform: 'uppercase' as const }) } }
          }
          if (mutation === 'title-text') positioned.title!.block = preparePixelText('Zebra', { display: 'literal', fontSize: 18, fontWeight: 600 })
          if (mutation === 'legend-text') positioned.legend!.entries[0]!.block = preparePixelText('Zebra', { display: 'literal', fontSize: 11, fontWeight: 400 })
          if (mutation === 'legend-heading') positioned.legend!.heading = preparePixelText('Zebra', { display: 'literal', fontSize: 13, fontWeight: 600 })
          if (mutation === 'missing-title') delete positioned.title
          if (mutation === 'missing-legend') delete positioned.legend
          return { positioned }
        },
        lowerScene: context => {
          loweringCalls++
          return descriptor.lowerScene!(context)
        },
      }
      if (lazy) await expect(renderLoadedFamilySvg(source, {}, invalid)).rejects.toBeInstanceOf(LayoutCertificationError)
      else {
        const restore = replaceFamilyForTest('c4', invalid)
        try { expect(() => renderMermaidSVG(source)).toThrow(LayoutCertificationError) } finally { restore() }
      }
      expect(layoutCalls).toBe(1)
      expect(loweringCalls).toBe(0)
    }
  })

  // A container and a shorter database face each other; their evenly spaced
  // ports sat about 3px apart, which drew as a dogleg on each relationship.
  // mermaid-v13#1177: Mobile App and API Application, offset by 34px, drew a
  // 34px dogleg between their centred ports although their faces overlap.
  test.each([
    ['facing cards of different heights', `C4Container
  title Orders
  Container(api, "Orders API", "TypeScript", "Accepts orders and serves order status to every client")
  ContainerDb(db, "Store", "Postgres")
  Rel(api, db, "Reads")
  Rel(api, db, "Writes")`, 2],
    ['mermaid-v13#1177: offset cards stacked in a boundary', `C4Container
System_Ext(mail, "E-Mail")
Person(customer, "Customer")
Container_Boundary(c1, "Internet Banking") {
  Container(spa, "Single-Page App", "JavaScript, Angular", "Provides all the Internet banking functionality to customers via their web browser")
  Container_Ext(mobile_app, "Mobile App", "C#, Xamarin", "Provides a limited subset of the Internet banking functionality to customers via their mobile device")
  Container(web_app, "Web Application", "Java, Spring MVC", "Delivers the static content and the Internet banking SPA")
  ContainerDb(database, "Database", "SQL Database", "Stores user registration information, hashed auth credentials, access logs, etc.")
  ContainerDb_Ext(backend_api, "API Application", "Java, Docker Container", "Provides Internet banking functionality via API")
}
Rel(mobile_app, backend_api, "Uses", "async, JSON/HTTPS")`, 1],
  ])('relationships between %s run straight instead of stepping', (_name, source, count) => {
    const routes = painted(renderMermaidSVG(source)).routes
    expect(routes).toHaveLength(count)
    for (const route of routes) {
      const lines = Math.min(new Set(route.points.map(([x]) => x)).size, new Set(route.points.map(([, y]) => y)).size)
      expect({ id: route.id, lines }).toEqual({ id: route.id, lines: 1 })
    }
  })

  // Fifty repeated relationships between n0 and n1 once multiplied every gap
  // of the diagram, so the 18 cards they never touch spread over a drawing
  // 26,117px tall, against 1,064px for the same cards with one relationship.
  // Side by side, the pair's runs are straight and widen no gap.
  test('one busy pair n0-n1 whose runs are straight widens no gap, grows only its own cards and certifies', () => {
    const target = 'n1', count = 50
    const cards = Array.from({ length: 20 }, (_, i) => `System(n${i},"Card ${i}")`)
    const layoutOf = (repeats: number) => {
      const parsed = parseRegisteredMermaid(['C4Context', ...cards, ...Array.from({ length: repeats }, () => `Rel(n0,${target},"Repeated")`)].join('\n'))
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      return layoutMermaid(parsed.value, { debug: true })
    }
    const single = layoutOf(1), busy = layoutOf(count)
    // Gaps between horizontally adjacent cards of one row, and between rows,
    // to a thousandth of a pixel.
    const round = (value: number) => Math.round(value * 1000) / 1000
    const spacing = (layout: ReturnType<typeof layoutOf>) => {
      const rows = new Map<number, typeof layout.nodes>()
      for (const node of layout.nodes) rows.set(node.y, [...rows.get(node.y) ?? [], node])
      const ordered = [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row.sort((a, b) => a.x - b.x))
      return [
        ...ordered.flatMap(row => row.slice(1).map((node, i) => ({ between: `${row[i]!.id}|${node.id}`, gap: round(node.x - row[i]!.x - row[i]!.w) }))),
        ...ordered.slice(1).map((row, i) => ({ between: `row ${i}|${i + 1}`, gap: round(row[0]!.y - Math.max(...ordered[i]!.map(node => node.y + node.h))) })),
      ]
    }
    const before = spacing(single), after = spacing(busy)
    expect(after).toEqual(before)
    for (const node of busy.nodes) {
      const alone = single.nodes.find(other => other.id === node.id)!
      if (node.id === 'n0' || node.id === target) expect(node.h).toBeGreaterThan(alone.h)
      else expect([node.id, node.w, node.h]).toEqual([alone.id, alone.w, alone.h])
    }
    expect(busy.edges).toHaveLength(count)
    expect(busy.paintCertification?.status).toBe('passed')
    expect(busy.paintCertification?.issues ?? []).toEqual([])
  })

  // Routes that must detour, into a boundary or past cards between their two
  // ends, run through gaps other than the pair's own. These generated
  // diagrams lost paint certification when only the pair's gaps widened, so
  // a busy pair whose runs are not straight keeps the diagram-wide spacing.
  const cardLines = (ids: number[]) => ids.map(i => `System(n${i},"Card ${i}","Tech ${i}")`)
  test.each([
    ['a busy pair split by a boundary', ['C4Component', 'System_Boundary(b0,"Boundary") {', ...cardLines([0, 1, 2, 3, 4]), '}', ...cardLines([5, 6, 7, 8, 9]),
      'Rel(n6,n4,"Label 0 with a longer caption")', 'Rel_L(n2,n0,"Label 1 with a longer caption")', 'Rel(n6,n4,"Label 2 with a longer caption")', 'Rel_D(n8,n4,"Label 3 with a longer caption")',
      'Rel_D(n6,n4,"Label 4 with a longer caption")', 'Rel_U(n2,n2,"Label 5 with a longer caption")', 'Rel_R(n6,n8,"Label 6 with a longer caption")', 'Rel(n4,n6,"Label 7 with a longer caption")',
      'Rel(n6,n4,"Again 0")', 'Rel(n6,n4,"Again 1")']],
    ['a busy pair with cards between it', ['C4Component', 'UpdateLayoutConfig($c4ShapeInRow="1", $c4BoundaryInRow="1")', 'System_Boundary(b0,"Boundary") {', ...cardLines([0, 1, 2, 3]), '}', ...cardLines([4, 5, 6, 7, 8]),
      'Rel_D(n6,n8,"Label 0 with a longer caption")', 'Rel(n4,n4,"Label 1 with a longer caption")', 'Rel_R(n8,n5,"Label 2 with a longer caption")', 'Rel(n4,n6,"Label 3 with a longer caption")',
      ...[0, 1, 2, 3, 4, 5].map(i => `Rel(n0,n3,"Again ${i}")`)]],
  ])('%s keeps diagram-wide spacing and certifies its paint', (_name, lines) => {
    const parsed = parseRegisteredMermaid(lines.join('\n'))
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const layout = layoutMermaid(parsed.value, { debug: true })
    expect(layout.paintCertification?.issues ?? []).toEqual([])
    expect(layout.paintCertification?.status).toBe('passed')
  })

  test('scaled SVG arrowheads, including their painted stroke, remain inside the final viewport', () => {
    for (const source of ['C4Context\nSystem(a,"A")\nRel(a,a,"Self")', PARALLEL]) for (const lineWidth of [12, 8]) {
      const svg = renderMermaidSVG(source, { style: { roles: { edge: { lineWidth } } } })
      const viewBox = scanSvgStartTags(svg).find(tag => tag.name === 'svg')!.attributes.find(attr => attr.name === 'viewBox')!.value.split(' ').map(Number)
      const markers = emittedMarkerBoxes(svg)
      expect(markers.length).toBeGreaterThan(0)
      for (const marker of markers) {
        expect(marker.x).toBeGreaterThanOrEqual(viewBox[0]!)
        expect(marker.y).toBeGreaterThanOrEqual(viewBox[1]!)
        expect(marker.x + marker.width).toBeLessThanOrEqual(viewBox[0]! + viewBox[2]!)
        expect(marker.y + marker.height).toBeLessThanOrEqual(viewBox[1]! + viewBox[3]!)
      }
    }
  })
  test('overlapping scaled self-interaction markers are reported as visibility errors', () => {
    const source = 'C4Dynamic\nContainer(a,"API","HTTP")\n' + Array.from({ length: 4 }, (_, index) => `Rel(a,a,"Retry ${index}","Timer")`).join('\n')
    const options = { style: { roles: { edge: { lineWidth: 12 } } } }, svg = renderMermaidSVG(source, options), boxes = emittedMarkerBoxes(svg)
    expect(boxes).toHaveLength(4)
    expect(boxes.some((box, index) => boxes.slice(0, index).some(other => overlaps(box, other)))).toBe(true)
    const verification = verifyMermaid(source, { renderOptions: options })
    expect(verification.ok).toBe(false)
    for (const target of ['c4-rel-1', 'c4-rel-2', 'c4-rel-3', 'c4-rel-4']) expect(verification.warnings).toContainEqual(expect.objectContaining({ code: 'CONTENT_OCCLUDED', target, feature: 'marker' }))
  })
  for (const [name, source, count] of [['ancestor', ANCESTOR, 1], ['parallel ancestor and self', PARALLEL, 4]] as const) test(`${name} retains visible arrowheads and unobscured relationship labels`, () => {
    const output = painted(renderMermaidSVG(source))
    expect(output.routes).toHaveLength(count)
    expect(output.halos).toHaveLength(count)
    for (const [index, halo] of output.halos.entries()) {
      for (const card of output.cards) expect(overlaps(halo, card), `${halo.id} overlaps a painted card`).toBe(false)
      for (const earlier of output.halos.slice(0, index)) expect(overlaps(halo, earlier), `${halo.id} overlaps ${earlier.id}`).toBe(false)
    }
    for (const route of output.routes) for (const start of [false, true]) {
      if (!(start ? route.start : route.end)) continue
      const tip = route.points.at(start ? 0 : -1)!, before = route.points.at(start ? 1 : -2)!
      const length = Math.hypot(tip[0] - before[0], tip[1] - before[1])
      expect(length, `${route.id} must have a real final segment`).toBeGreaterThan(8)
      // The default emitted SVG marker is an 8x5 triangle, anchored at its
      // tip. Check its actual oriented envelope against every painted halo.
      const ux = (tip[0] - before[0]) / length, uy = (tip[1] - before[1]) / length
      const vertices = [tip, [tip[0] - ux * 8 - uy * 2.5, tip[1] - uy * 8 + ux * 2.5], [tip[0] - ux * 8 + uy * 2.5, tip[1] - uy * 8 - ux * 2.5]]
      const xs = vertices.map(point => point[0]!), ys = vertices.map(point => point[1]!)
      const marker = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
      for (const halo of output.halos) expect(overlaps(marker, halo), `${route.id} arrow is hidden by ${halo.id}`).toBe(false)
    }
  })

  test('dense interactions either have disjoint painted label halos or report their exact visibility limitation', () => {
    const output = painted(renderMermaidSVG(DENSE)), verification = verifyMermaid(DENSE)
    expect(output.routes).toHaveLength(21)
    expect(output.halos).toHaveLength(21)
    for (const [index, halo] of output.halos.entries()) for (const earlier of output.halos.slice(0, index)) {
      if (overlaps(halo, earlier)) {
        expect(verification.ok).toBe(false)
        expect(verification.warnings.some(warning => warning.code === 'CONTENT_OCCLUDED' && warning.feature === 'label' && (warning.target === halo.id || warning.target === earlier.id)), `${halo.id} and ${earlier.id} overlap without a visibility warning`).toBe(true)
      }
    }
    expect(renderMermaidSVG(DENSE)).toBe(renderMermaidSVG(DENSE))
    // Its routes leave every label a seat whose painted halo covers no other
    // label's text.
    const parsed = parseRegisteredMermaid(DENSE)
    if (!parsed.ok) throw new Error('Expected structured C4 source')
    expect(layoutMermaid(parsed.value, { debug: true }).paintCertification?.issues ?? []).toEqual([])
  })

  test('a pixel width budget reflows rows without scaling or rewriting the authored model', () => {
    const source = 'C4Context\nSystem(a,"Alpha")\nSystem(b,"Beta")\nSystem(c,"Gamma")\nSystem(d,"Delta")'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const wide = layoutMermaid(parsed.value), opts = { mermaidConfig: { c4: { maxWidth: 500 } } }, narrow = layoutMermaid(parsed.value, opts)
    expect(narrow.bounds.w).toBeLessThanOrEqual(500)
    expect(narrow.bounds.w).toBeLessThan(wide.bounds.w)
    expect(narrow.bounds.h).toBeGreaterThanOrEqual(wide.bounds.h)
    expect(narrow.nodes[2]!.y).toBeGreaterThan(wide.nodes[2]!.y)
    expect(narrow.nodes.map(node => node.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(narrow.nodes.map(node => node.label)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])
    expect(narrow.nodes.map(node => node.w)).toEqual(wide.nodes.map(node => node.w))
    expect(renderMermaidSVG(source, opts)).toBe(renderMermaidSVG(source, opts))
    const facts = describeMermaidFacts(parsed.value)
    renderMermaidSVG(parsed.value, opts)
    expect(describeMermaidFacts(parsed.value)).toEqual(facts)
  })

  test('an impossible width budget preserves labels and reports overflow instead of clipping', () => {
    const source = 'C4Context\nSystem(a,"Unclipped content")', options = { mermaidConfig: { c4: { maxWidth: 80 } } }
    expect(renderMermaidSVG(source, options)).toContain('Unclipped')
    expect(verifyMermaid(source, { renderOptions: options }).warnings.some(warning => warning.code === 'LAYOUT_LIMIT_EXCEEDED' && warning.constraint === 'c4.maxWidth')).toBe(true)
  })

  // An authored offset is a preference among the seats its route has: the
  // gap between two cards holds its caption and no room for an offset, so a
  // caption is displaced as far as its run has room (a short caption in the
  // base spacing here).
  test('authored offsets displace clear labels and allocation avoids otherwise hidden markers', () => {
    const source = 'C4Context\nSystem(a,"Alpha")\nSystem(b,"Beta")\nRel(a,b,"x")'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const edge = layoutMermaid(parsed.value).edges[0]!, tip = edge.path.at(-1)!
    const shiftedClear = parseRegisteredMermaid(`${source}\nUpdateRelStyle(a,b,$offsetX="3",$offsetY="3")`)
    if (!shiftedClear.ok) throw new Error(JSON.stringify(shiftedClear.error))
    const clearOffset = layoutMermaid(shiftedClear.value).edges[0]!.label!
    expect(clearOffset.x - edge.label!.x).toBeCloseTo(3, 8)
    expect(clearOffset.y - edge.label!.y).toBeCloseTo(3, 8)
    const shifted = `${source}\nUpdateRelStyle(a,b,$offsetX="${tip[0] - edge.label!.x}",$offsetY="${tip[1] - edge.label!.y}")`
    const output = painted(renderMermaidSVG(shifted)), verification = verifyMermaid(shifted)
    expect(output.halos).toHaveLength(1)
    expect(output.halos.some(halo => output.cards.some(card => overlaps(halo, card)))).toBe(false)
    for (const marker of emittedMarkerBoxes(renderMermaidSVG(shifted))) expect(overlaps(marker, output.halos[0]!)).toBe(false)
    expect(verification.ok).toBe(true)
    expect(verification.warnings.some(warning => warning.code === 'CONTENT_OCCLUDED')).toBe(false)
  })

  test('an authored displacement is scored against other interaction shafts before selecting a label slot', () => {
    const source = 'C4Context\nSystem(a,"Alpha")\nSystem(b,"Beta")\nSystem(c,"Gamma")\nSystem(d,"Delta")\nUpdateLayoutConfig($c4ShapeInRow="2")\nRel(a,b,"x")\nRel(c,d,"")'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const layout = layoutMermaid(parsed.value), label = layout.edges[0]!.label!, route = layout.edges[1]!.path
    const start = route[0]!, end = route.at(-1)!
    const shifted = `${source}\nUpdateRelStyle(a,b,$offsetX="${(start[0] + end[0]) / 2 - label.x}",$offsetY="${(start[1] + end[1]) / 2 - label.y}")`
    const output = painted(renderMermaidSVG(shifted)), verification = verifyMermaid(shifted)
    expect(output.routes).toHaveLength(2)
    expect(output.halos).toHaveLength(1)
    expect(output.cards.every(card => !overlaps(output.halos[0]!, card))).toBe(true)
    const halo = output.halos[0]!, other = output.routes.find(route => route.id === 'c4-rel-2')!
    for (const [index, point] of other.points.slice(1).entries()) {
      const before = other.points[index]!
      const horizontal = Math.abs(point[1] - before[1]) < .001
      const crosses = horizontal ? point[1] > halo.y && point[1] < halo.y + halo.height && Math.max(point[0], before[0]) > halo.x && Math.min(point[0], before[0]) < halo.x + halo.width
        : point[0] > halo.x && point[0] < halo.x + halo.width && Math.max(point[1], before[1]) > halo.y && Math.min(point[1], before[1]) < halo.y + halo.height
      expect(crosses).toBe(false)
    }
    expect(verification.ok).toBe(true)
    expect(verification.warnings.some(warning => warning.code === 'CONTENT_OCCLUDED')).toBe(false)
  })

  test('nested reflow preserves parent membership and routes while compact uses independent measured extents', () => {
    const source = 'C4Container\nSystem_Boundary(parent,"Application") {\nContainer(c4_rel_1,"Gateway","HTTP")\nContainer(db,"Database","SQL")\nContainer(worker,"Worker","Queue")\n}\nRel(c4_rel_1,db,"Writes")\nRel(db,worker,"Dispatches")'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const narrow = layoutMermaid(parsed.value, { mermaidConfig: { c4: { maxWidth: 500 } } }), compact = layoutMermaid(parsed.value, { mermaidConfig: { c4: { maxWidth: 500, compact: true } } })
    expect(narrow.bounds.w).toBeLessThanOrEqual(500)
    expect(compact.bounds.w).toBeLessThanOrEqual(500)
    // Compact spacing permits two cards on the first row here. A preset is
    // not a total-area optimizer: rerouting may trade width for height.
    expect(compact.bounds.h).toBeLessThan(narrow.bounds.h)
    expect(compact.nodes.every((node, index) => node.w < narrow.nodes[index]!.w)).toBe(true)
    expect(compact.nodes[0]!.x - compact.groups[0]!.x).toBeLessThan(narrow.nodes[0]!.x - narrow.groups[0]!.x)
    for (const layout of [narrow, compact]) {
      expect(layout.nodes.map(node => node.parentId)).toEqual(['parent', 'parent', 'parent'])
      expect(layout.edges.map(edge => [edge.id, edge.from, edge.to])).toEqual([['c4-rel-1', 'c4_rel_1', 'db'], ['c4-rel-2', 'db', 'worker']])
      expect(layout.edges.every(edge => edge.path.length >= 2)).toBe(true)
    }
  })
})
