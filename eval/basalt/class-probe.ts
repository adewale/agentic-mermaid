// Class probe: Basalt's class stages against the public class pipeline, per
// real class diagram (eval/quality/real-diagrams.ts).
//
//   bun eval/basalt/class-probe.ts [--ids a,b] [--rounds N] [--sources file.json]
//
// --sources replaces the real diagrams with a JSON list of
// { source, options?, id? } inputs (targeted inputs for finishing stages that
// real diagrams never reach). For each input the probe also names the
// positioned path's finishing stages that acted on it: the header-route
// repair, the self-loop contact construction, the rounded header-peer proof
// and the rounded note-seat check.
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
const sourcesFile = value('--sources')

const { spyOn } = await import('bun:test')
// Installed families copy the hook table when src/agent/families.ts loads,
// so the capture is installed before anything imports the public API.
const hooks = await import('../../src/render-family-hooks.ts')
let captured: { ctx: Ctx; positioned: Positioned } | undefined
let failedCtx: Ctx | undefined
const original = hooks.CLASS_RENDER_HOOKS.layout
spyOn(hooks.CLASS_RENDER_HOOKS, 'layout').mockImplementation(ctx => {
  failedCtx = ctx as Ctx
  const result = original(ctx)
  failedCtx = undefined
  captured = { ctx: ctx as Ctx, positioned: result.positioned as Positioned }
  return result
})
/** The class layout hook's refusal and Basalt's for the same request. */
function sameRefusal(ctx: Ctx): string | undefined {
  let publicError: unknown, basaltError: unknown
  try { original(ctx) } catch (error) { publicError = error }
  try { layoutBasaltClass(ctx) } catch (error) { basaltError = error }
  const describe = (error: unknown) => error instanceof Error ? `${error.constructor.name}: ${error.message}${error.cause instanceof Error ? ` (cause ${error.cause.constructor.name}: ${error.cause.message})` : ''}` : String(error)
  return describe(publicError) === describe(basaltError) ? undefined : `public ${describe(publicError).slice(0, 200)} basalt ${describe(basaltError).slice(0, 200)}`
}
// The drawing producer is swapped per render: the public one, or Basalt's.
const drawing = await import('../../src/scene/drawing.ts')
const originalLower = hooks.CLASS_RENDER_HOOKS.lowerScene
let basaltLower: ((ctx: Parameters<typeof originalLower>[0]) => ReturnType<typeof originalLower>) | undefined
spyOn(hooks.CLASS_RENDER_HOOKS, 'lowerScene').mockImplementation(ctx => (basaltLower ?? originalLower)(ctx))
const installed = hooks.CLASS_RENDER_HOOKS.lowerScene
drawing.adaptOwnedSceneLowering(originalLower, installed)
// A lowering's producer is installed once: this one draws with Basalt's
// producer while a Basalt render runs, and with the public one otherwise.
const publicDraw = drawing.directDrawingOf(originalLower)!
let basaltDraw: typeof publicDraw | undefined
drawing.inheritDirectDrawing(drawing.sceneLowering((marks, context) => (basaltDraw ?? publicDraw)(marks, context)), installed)
// Which positioned-path finishing stages acted on the current render.
const surfaces = await import('../../src/class/owned-surfaces.ts')
const contacts = await import('../../src/class/elk-contacts.ts')
const lanes = await import('../../src/class/header-lanes.ts')
let stages = new Set<string>()
const repairHeader = surfaces.repairClassHeaderRoutes
spyOn(surfaces, 'repairClassHeaderRoutes').mockImplementation((...args) => { const changed = repairHeader(...args); if (changed.size) stages.add('header-route repair'); return changed })
const constructSelf = contacts.constructClassElkSelfContacts
spyOn(contacts, 'constructClassElkSelfContacts').mockImplementation((...args) => { const changed = constructSelf(...args); if (changed?.size) stages.add('self contacts'); return changed })
const peers = lanes.assertClassHeaderPeersClear
spyOn(lanes, 'assertClassHeaderPeersClear').mockImplementation((diagram, changed, style, charge) => { if (changed.size && style.edgeBendRadius > 0) stages.add('rounded header peers'); return peers(diagram, changed, style, charge) })
const noteSeats = surfaces.repairClassNoteSeats
spyOn(surfaces, 'repairClassNoteSeats').mockImplementation((diagram, style, padding, work) => { if (diagram.notes.length && style.edgeBendRadius > 0) stages.add('rounded note seats'); return noteSeats(diagram, style, padding, work) })
const { renderMermaidSVG } = await import('../../src/index.ts')
const { withPerformanceExperiments } = await import('../../src/experimental-performance.ts')
const { layoutClassDiagram } = await import('../../src/class/layout.ts')
const { layoutBasaltClass } = await import('../../src/basalt/families/class/index.ts')
const { boxOf, pointOf, routePoints } = await import('../../src/basalt/families/class/place.ts')
const { basaltClassDrawing, positionedClassView } = await import('../../src/basalt/families/class/index.ts')
const { renderClassSvg } = await import('../../src/class/renderer.ts')
const { DefaultBackend } = await import('../../src/scene/backend.ts')
type PaintCtx = Parameters<ReturnType<typeof basaltClassDrawing>>[1]
type DrawingFactory<T> = import('../../src/scene/drawing.ts').DrawingFactory<T>
const { realDiagrams } = await import('../quality/real-diagrams.ts')
type Ctx = Parameters<typeof layoutBasaltClass>[0]
type Positioned = ReturnType<typeof layoutClassDiagram>

type Input = { id: string; source: string; options?: Parameters<typeof renderMermaidSVG>[1] }
const diagrams: Input[] = (sourcesFile
  ? (await Bun.file(sourcesFile).json() as Array<{ id?: string; source: string; options?: Input['options'] }>).map((input, index) => ({ ...input, id: input.id ?? `input-${index}` }))
  : (await realDiagrams()).filter(d => d.id.startsWith('official/class:') || d.family === 'class')).filter(d => !ids || ids.includes(d.id))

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
function basaltSvg(source: string, options: Input['options'], ctx: Ctx): { svg: string; paint?: PaintCtx } {
  const { placement } = layoutBasaltClass(ctx)
  let paint: PaintCtx | undefined
  const draw = basaltClassDrawing(placement)
  basaltDraw = (<T,>(marks: DrawingFactory<T>, context: PaintCtx) => { paint = context; return draw(marks, context) }) as typeof publicDraw
  basaltLower = drawing.sceneLowering(basaltDraw) as never
  // The output cache would answer with the public render of the same source.
  try { return { svg: withPerformanceExperiments(['text-spans'], () => renderMermaidSVG(source, options)), paint } } finally {
    basaltLower = undefined
    basaltDraw = undefined
  }
}
const firstByte = (a: string, b: string): string => { let i = 0; while (a[i] === b[i]) i++; return `byte ${i}: basalt ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 50))} public ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 50))}` }

const rows: Array<{ id: string; same: boolean; refused?: boolean; refusalSame?: boolean; viewSame?: boolean; difference?: string; ctx?: Ctx; svgSame?: boolean; svgDifference?: string; paint?: PaintCtx; stages: string[] }> = []
for (const diagram of diagrams) {
  captured = undefined
  failedCtx = undefined
  stages = new Set()
  let publicError: string | undefined, publicSvg: string | undefined
  try { publicSvg = renderMermaidSVG(diagram.source, diagram.options) } catch (error) { publicError = String(error) }
  const acted = [...stages]
  if (!captured && failedCtx) { const difference = sameRefusal(failedCtx); rows.push({ id: diagram.id, same: false, refused: true, refusalSame: !difference, ...(difference ? { difference } : {}), stages: acted }); continue }
  if (!captured) { rows.push({ id: diagram.id, same: false, difference: `no class layout (${publicError ?? 'not a class render'})`, stages: acted }); continue }
  const { ctx, positioned } = captured
  let difference: string | undefined
  let failed = false
  let viewSame = false
  try {
    const run = layoutBasaltClass(ctx)
    difference = firstDifference(basaltView(run), publicView(positioned))
    viewSame = Bun.deepEquals(positionedClassView(run.placement), positioned, true)
  } catch (error) { failed = true; difference = `basalt error: ${String(error)}` }
  const row: (typeof rows)[number] = { id: diagram.id, same: !difference, viewSame, ...(difference ? { difference } : {}), ...(failed ? {} : { ctx }), stages: acted }
  if (!failed && publicSvg !== undefined) {
    try {
      const { svg, paint } = basaltSvg(diagram.source, diagram.options, ctx)
      row.svgSame = svg === publicSvg
      if (!row.svgSame) row.svgDifference = firstByte(svg, publicSvg)
      if (paint) row.paint = paint
    } catch (error) { row.svgSame = false; row.svgDifference = `basalt error: ${String(error)}` }
  }
  rows.push(row)
}
const same = rows.filter(row => row.same).length, refused = rows.filter(row => row.refused)
if (refused.length) console.log(`refused by the class layout: ${refused.length}; Basalt refuses with the same error on ${refused.filter(row => row.refusalSame).length}`)
console.log(`layout geometry identical ${same}/${rows.length - refused.length}`)
for (const row of rows) if (!row.same && (!row.refused || !row.refusalSame)) console.log(`  ${row.id}: ${row.difference}`)
console.log(`positioned view identical ${rows.filter(row => row.viewSame).length}/${rows.length - refused.length}`)
console.log(`svg identical ${rows.filter(row => row.svgSame).length}/${rows.length - refused.length}`)
for (const row of rows) if (!row.svgSame && !row.refused) console.log(`  ${row.id}: ${row.svgDifference ?? row.difference}`)
const acting = new Map<string, { inputs: number; svgSame: number }>()
for (const row of rows) for (const stage of row.stages) {
  const entry = acting.get(stage) ?? { inputs: 0, svgSame: 0 }
  entry.inputs++; if (row.svgSame) entry.svgSame++
  acting.set(stage, entry)
}
for (const [stage, { inputs, svgSame }] of acting) console.log(`positioned-path stage acted: ${stage} on ${inputs} inputs; Basalt svg identical on ${svgSame}`)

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
