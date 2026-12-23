// Class probe: Basalt's class stages against the public class pipeline, per
// real class diagram (eval/quality/real-diagrams.ts).
//
//   bun eval/basalt/class-probe.ts [--ids a,b] [--rounds N] [--json]
//
// Each diagram renders once through the public API. The class layout hook's
// request context is captured there and handed to Basalt's internal entry
// (src/basalt/families/class), outside the public render. The probe reports,
// per diagram, whether Basalt's layout geometry equals the positioned class
// diagram the public pipeline drew (every card, interface glyph box, frame,
// route, text anchor, note, the canvas and the title), and the first
// difference or Basalt's decline reason for the rest, and whether the whole
// positioned view Basalt projects (text blocks and paint fields included)
// deep-equals the public one.
//
// The same render is then repeated with Basalt's class drawing installed as
// the family's drawing producer: the public request, paint certification
// and SVG finishing run as usual (the public class layout still runs and
// feeds them), but every mark is drawn from Basalt's layout. The probe
// reports whether those final SVG bytes equal the public render's.
//
// Timing interleaves Basalt (B), the public class stages (A) and A again (the
// A/A control) per diagram, rotating the order each round: layout alone, and
// layout plus drawing and backend serialization. It
// prints the geometric-mean B/A ratio with a seeded 95% bootstrap interval,
// and the same for A/A. Caches are off. Compare ratios, not absolute times.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'

const argv = process.argv.slice(2)
const value = (name: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined }
const ids = value('--ids')?.split(',')
const rounds = Number(value('--rounds') ?? 5)

const { spyOn } = await import('bun:test')
// Installed families copy the hook table when src/agent/families.ts loads,
// so the capture is installed before anything imports the public API.
const hooks = await import('../../src/render-family-hooks.ts')
let captured: { ctx: Ctx; positioned: Positioned } | undefined
const original = hooks.CLASS_RENDER_HOOKS.layout
spyOn(hooks.CLASS_RENDER_HOOKS, 'layout').mockImplementation(ctx => {
  const result = original(ctx)
  captured = { ctx: ctx as Ctx, positioned: result.positioned as Positioned }
  return result
})
// The drawing producer is swapped per render: the public one, or Basalt's.
const drawing = await import('../../src/scene/drawing.ts')
const originalLower = hooks.CLASS_RENDER_HOOKS.lowerScene
let basaltLower: ((ctx: Parameters<typeof originalLower>[0]) => ReturnType<typeof originalLower>) | undefined
spyOn(hooks.CLASS_RENDER_HOOKS, 'lowerScene').mockImplementation(ctx => (basaltLower ?? originalLower)(ctx))
const installed = hooks.CLASS_RENDER_HOOKS.lowerScene
drawing.adaptOwnedSceneLowering(originalLower, installed)
drawing.inheritDirectDrawing(originalLower, installed)
const { renderMermaidSVG } = await import('../../src/index.ts')
const { layoutClassDiagram } = await import('../../src/class/layout.ts')
const { layoutBasaltClass, ClassDecline } = await import('../../src/basalt/families/class/index.ts')
const { boxOf, pointOf, routePoints } = await import('../../src/basalt/families/class/place.ts')
const { basaltClassDrawing, positionedClassView } = await import('../../src/basalt/families/class/index.ts')
const { renderClassSvg } = await import('../../src/class/renderer.ts')
const { DefaultBackend } = await import('../../src/scene/backend.ts')
type PaintCtx = Parameters<ReturnType<typeof basaltClassDrawing>>[1]
type DrawingFactory<T> = import('../../src/scene/drawing.ts').DrawingFactory<T>
const { realDiagrams } = await import('../quality/real-diagrams.ts')
type Ctx = Parameters<typeof layoutBasaltClass>[0]
type Positioned = ReturnType<typeof layoutClassDiagram>

const diagrams = (await realDiagrams()).filter(d => d.id.startsWith('official/class:') || d.family === 'class').filter(d => !ids || ids.includes(d.id))

const pt = (p: { x: number; y: number } | undefined) => p ? [p.x, p.y] : null
/** The placement as the positioned fields it corresponds to. */
function basaltView(run: ReturnType<typeof layoutBasaltClass>) {
  const { model, placement: p } = run, slab = p.slab
  return {
    width: p.width, height: p.height,
    title: p.title ? [p.title.text, p.title.x, p.title.y] : null,
    classes: p.cards.map(card => { const b = boxOf(slab, card.box), i = card.interfaceBox === undefined ? null : boxOf(slab, card.interfaceBox); return [model.diagram.classes[card.node]!.id, b.x, b.y, b.width, b.height, card.headerHeight, card.attrHeight, card.methodHeight, i && [i.x, i.y, i.width, i.height]] }),
    namespaces: p.frames.map(frame => { const b = boxOf(slab, frame.box); return [frame.path, b.x, b.y, b.width, b.height, frame.headerHeight, frame.title ?? null] }),
    relationships: p.routes.map(route => [routePoints(slab, route.path).map(pt), pt(pointOf(slab, route.label)), pt(pointOf(slab, route.fromCardinality)), pt(pointOf(slab, route.toCardinality))]),
    notes: p.notes.map(note => { const b = boxOf(slab, note.box); return [b.x, b.y, b.width, b.height, pt(pointOf(slab, note.target)), pt(pointOf(slab, note.anchor))] }),
  }
}
function publicView(d: Positioned) {
  return {
    width: d.width, height: d.height,
    title: d.title ? [d.title.text, d.title.x, d.title.y] : null,
    classes: d.classes.map(c => [c.id, c.x, c.y, c.width, c.height, c.headerHeight, c.attrHeight, c.methodHeight, c.interfaceBox ? [c.interfaceBox.x, c.interfaceBox.y, c.interfaceBox.width, c.interfaceBox.height] : null]),
    namespaces: d.namespaces.map(n => [n.id, n.x, n.y, n.width, n.height, n.headerHeight, n.title ?? null]),
    relationships: d.relationships.map(r => [r.points.map(pt), pt(r.labelPosition), pt(r.fromCardinalityPosition), pt(r.toCardinalityPosition)]),
    notes: d.notes.map(n => [n.x, n.y, n.width, n.height, n.targetX === undefined ? null : [n.targetX, n.targetY], n.noteX === undefined ? null : [n.noteX, n.noteY]]),
  }
}
function firstDifference(a: unknown, b: unknown, path = ''): string | undefined {
  if (Object.is(a, b)) return undefined
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = firstDifference(a[i], b[i], `${path}[${i}]`); if (d) return d }
    return undefined
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDifference((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`); if (d) return d }
    return undefined
  }
  return `${path}: basalt ${JSON.stringify(a)} public ${JSON.stringify(b)}`
}

/** Render once more with Basalt's layout drawing every mark. */
function basaltSvg(source: string, ctx: Ctx): { svg: string; paint?: PaintCtx } {
  const { placement } = layoutBasaltClass(ctx)
  let paint: PaintCtx | undefined
  const draw = basaltClassDrawing(placement)
  const lower = drawing.sceneLowering<Positioned>(<T,>(marks: DrawingFactory<T>, context: PaintCtx) => { paint = context; return draw(marks, context) })
  basaltLower = lower as never
  drawing.inheritDirectDrawing(lower, installed)
  try { return { svg: renderMermaidSVG(source), paint } } finally {
    basaltLower = undefined
    drawing.inheritDirectDrawing(originalLower, installed)
  }
}
const firstByte = (a: string, b: string): string => { let i = 0; while (a[i] === b[i]) i++; return `byte ${i}: basalt ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 50))} public ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 50))}` }

const rows: Array<{ id: string; same: boolean; viewSame?: boolean; difference?: string; ctx?: Ctx; svgSame?: boolean; svgDifference?: string; paint?: PaintCtx }> = []
for (const diagram of diagrams) {
  captured = undefined
  let publicError: string | undefined, publicSvg: string | undefined
  try { publicSvg = renderMermaidSVG(diagram.source) } catch (error) { publicError = String(error) }
  if (!captured) { rows.push({ id: diagram.id, same: false, difference: `no class layout (${publicError ?? 'not a class render'})` }); continue }
  const { ctx, positioned } = captured
  let difference: string | undefined
  let declined = false
  let viewSame = false
  try {
    const run = layoutBasaltClass(ctx)
    difference = firstDifference(basaltView(run), publicView(positioned))
    viewSame = Bun.deepEquals(positionedClassView(run.placement), positioned, true)
  } catch (error) { declined = error instanceof ClassDecline; difference = `${declined ? 'declined' : 'basalt error'}: ${String(error)}` }
  const row: (typeof rows)[number] = { id: diagram.id, same: !difference, viewSame, ...(difference ? { difference } : {}), ...(declined ? {} : { ctx }) }
  if (!declined && publicSvg !== undefined) {
    try {
      const { svg, paint } = basaltSvg(diagram.source, ctx)
      row.svgSame = svg === publicSvg
      if (!row.svgSame) row.svgDifference = firstByte(svg, publicSvg)
      if (paint) row.paint = paint
    } catch (error) { row.svgSame = false; row.svgDifference = `basalt error: ${String(error)}` }
  }
  rows.push(row)
}
const same = rows.filter(row => row.same).length
console.log(`layout geometry identical ${same}/${rows.length}`)
for (const row of rows) if (!row.same) console.log(`  ${row.id}: ${row.difference}`)
console.log(`positioned view identical ${rows.filter(row => row.viewSame).length}/${rows.length}`)
console.log(`svg identical ${rows.filter(row => row.svgSame).length}/${rows.length}`)
for (const row of rows) if (!row.svgSame) console.log(`  ${row.id}: ${row.svgDifference ?? row.difference}`)

// ---------------------------------------------------------------- timing
const timed = rows.filter(row => row.ctx)
const time = (run: () => unknown): number => { const start = Bun.nanoseconds(); run(); return Bun.nanoseconds() - start }
function compare(pairs: Array<{ A: () => unknown; B: () => unknown }>) {
  const ratios = { ba: [] as number[], aa: [] as number[] }
  for (const { A, B } of pairs) {
    const arms = { A, B, A2: A }
    arms.A(); arms.B()
    const sums = { A: 0, B: 0, A2: 0 }
    const orders: Array<Array<keyof typeof arms>> = [['A', 'B', 'A2'], ['B', 'A2', 'A'], ['A2', 'A', 'B']]
    for (let round = 0; round < rounds; round++) for (const arm of orders[round % 3]!) sums[arm] += time(arms[arm])
    ratios.ba.push(sums.B / sums.A); ratios.aa.push(sums.A2 / sums.A)
  }
  return ratios
}
const geomean = (values: number[]) => Math.exp(values.reduce((s, v) => s + Math.log(v), 0) / values.length)
function interval(values: number[]): [number, number] {
  let seed = 12345
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const means: number[] = []
  for (let i = 0; i < 2000; i++) means.push(geomean(values.map(() => values[Math.floor(random() * values.length)]!)))
  means.sort((a, b) => a - b)
  return [means[49]!, means[1949]!]
}
function report(name: string, count: number, ratios: { ba: number[]; aa: number[] }, arms: string): void {
  if (!count) return
  const f = (v: number) => v.toFixed(3)
  const [bl, bh] = interval(ratios.ba), [al, ah] = interval(ratios.aa)
  console.log(`${name} time B/A ${f(geomean(ratios.ba))} [${f(bl)}, ${f(bh)}]  A/A ${f(geomean(ratios.aa))} [${f(al)}, ${f(ah)}]  (${count} diagrams x ${rounds} rounds; ${arms})`)
}
report('layout', timed.length, compare(timed.map(row => ({ A: () => original(row.ctx!), B: () => layoutBasaltClass(row.ctx!) }))), 'A = public class layout hook, B = Basalt layout')
const painted = timed.filter(row => row.paint)
report('layout+paint', painted.length, compare(painted.map(row => {
  const ctx = row.ctx!, paint = row.paint!
  return {
    A: () => renderClassSvg({ ...paint, positioned: original(ctx).positioned as Positioned }),
    B: () => DefaultBackend.render(drawing.sceneLowering<Positioned>(basaltClassDrawing(layoutBasaltClass(ctx).placement))({ ...paint, positioned: undefined as never }), { seed: 0 }),
  }
})), 'A = layout hook + class renderer, B = Basalt layout + paint, both serialized by the default backend')
