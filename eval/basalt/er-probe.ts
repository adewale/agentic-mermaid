// er probe: Basalt's er stages against the public er pipeline, per real er
// diagram (eval/quality/real-diagrams.ts).
//
//   bun eval/basalt/er-probe.ts [--ids a,b] [--rounds N] [--sources file.json]
//
// --sources replaces the real diagrams with a JSON list of
// { source, options?, id? } inputs.
//
// Each diagram renders once through the public API. The er layout hook's
// request context is captured there and handed to Basalt's internal entry
// (src/basalt/families/er), outside the public render. The probe reports
// whether the positioned er diagram Basalt reads back from its slab
// deep-equals the public one (every entity, frame, route, caption seat, text block and the canvas),
// with the first difference, and whether the two are strictly equal (key
// order included) and project the same public positioned view; when the
// public layout refuses, whether Basalt refuses with the same error.
//
// The same render is then repeated with Basalt's er drawing installed as the
// family's drawing producer: the public request, paint certification and SVG
// finishing run as usual (the public er layout still runs and feeds them),
// but every mark is drawn from Basalt's layout. The probe reports whether
// those final SVG bytes equal the public render's.
//
// Timing interleaves Basalt (B), the public er layout (A) and A again (the
// A/A control) per diagram, rotating the order each round: layout alone, and
// layout plus drawing and backend serialization. It prints the geometric-mean
// B/A ratio with a seeded 95% bootstrap interval, and the same for A/A. Caches
// are off. Compare ratios, not absolute times.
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
type Ctx = Parameters<typeof hooks.ER_RENDER_HOOKS.layout>[0]
type Positioned = import('../../src/er/types.ts').PositionedErDiagram
let captured: { ctx: Ctx; positioned: Positioned } | undefined
let failedCtx: Ctx | undefined
const original = hooks.ER_RENDER_HOOKS.layout
spyOn(hooks.ER_RENDER_HOOKS, 'layout').mockImplementation(ctx => {
  failedCtx = ctx
  const result = original(ctx)
  failedCtx = undefined
  captured = { ctx, positioned: result.positioned as Positioned }
  return result
})
const drawing = await import('../../src/scene/drawing.ts')
const originalLower = hooks.ER_RENDER_HOOKS.lowerScene
let basaltLower: ((ctx: Parameters<typeof originalLower>[0]) => ReturnType<typeof originalLower>) | undefined
spyOn(hooks.ER_RENDER_HOOKS, 'lowerScene').mockImplementation(ctx => (basaltLower ?? originalLower)(ctx))
const installed = hooks.ER_RENDER_HOOKS.lowerScene
drawing.adaptOwnedSceneLowering(originalLower, installed)
// A lowering's producer is installed once: this one draws with Basalt's
// producer while a Basalt render runs, and with the public one otherwise.
const publicDraw = drawing.directDrawingOf(originalLower)!
let basaltDraw: typeof publicDraw | undefined
drawing.inheritDirectDrawing(drawing.sceneLowering((marks, context) => (basaltDraw ?? publicDraw)(marks, context)), installed)
const { renderMermaidSVG } = await import('../../src/index.ts')
const { withPerformanceExperiments } = await import('../../src/experimental-performance.ts')
const { layoutBasaltEr } = await import('../../src/basalt/families/er/index.ts')
const { drawBasaltEr } = await import('../../src/basalt/families/er/paint.ts')
const { renderErSvg } = await import('../../src/er/renderer.ts')
const { projectErPositioned } = await import('../../src/positioned-views/er.ts')
const { DefaultBackend } = await import('../../src/scene/backend.ts')
const { realDiagrams } = await import('../quality/real-diagrams.ts')
type PaintCtx = Parameters<typeof drawBasaltEr>[2]
type DrawingFactory<T> = import('../../src/scene/drawing.ts').DrawingFactory<T>

type Input = { id: string; source: string; options?: Parameters<typeof renderMermaidSVG>[1] }
const diagrams: Input[] = (sourcesFile
  ? (await Bun.file(sourcesFile).json() as Array<{ id?: string; source: string; options?: Input['options'] }>).map((input, index) => ({ ...input, id: input.id ?? `input-${index}` }))
  : (await realDiagrams()).filter(d => d.family === 'er')).filter(d => !ids || ids.includes(d.id))

function firstDifference(a: unknown, b: unknown, path = ''): string | undefined {
  if (Object.is(a, b)) return undefined
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = firstDifference(a[i], b[i], `${path}[${i}]`); if (d) return d }
    return undefined
  }
  if (a instanceof Map && b instanceof Map) return firstDifference([...a], [...b], path)
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDifference((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`); if (d) return d }
    return undefined
  }
  return `${path}: basalt ${JSON.stringify(a)} public ${JSON.stringify(b)}`
}
const describe = (error: unknown) => error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error)
function sameRefusal(ctx: Ctx): string | undefined {
  let publicError: unknown, basaltError: unknown
  try { original(ctx) } catch (error) { publicError = error }
  try { layoutBasaltEr(ctx) } catch (error) { basaltError = error }
  return describe(publicError) === describe(basaltError) ? undefined : `public ${describe(publicError).slice(0, 200)} basalt ${describe(basaltError).slice(0, 200)}`
}

/** Render once more with Basalt's layout drawing every mark. */
function basaltSvg(input: Input, ctx: Ctx): { svg: string; paint?: PaintCtx } {
  const { positioned } = layoutBasaltEr(ctx)
  let paint: PaintCtx | undefined
  basaltDraw = (<T,>(marks: DrawingFactory<T>, context: PaintCtx) => { paint = context; return drawBasaltEr(marks, positioned, context) }) as typeof publicDraw
  basaltLower = drawing.sceneLowering(basaltDraw) as never
  // The output cache would answer with the public render of the same source.
  try { return { svg: withPerformanceExperiments(['text-spans'], () => renderMermaidSVG(input.source, input.options)), paint } } finally {
    basaltLower = undefined
    basaltDraw = undefined
  }
}
const firstByte = (a: string, b: string): string => { let i = 0; while (a[i] === b[i]) i++; return `byte ${i}: basalt ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 50))} public ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 50))}` }

const rows: Array<{ id: string; same: boolean; viewSame?: boolean; refused?: boolean; difference?: string; ctx?: Ctx; svgSame?: boolean; svgDifference?: string; paint?: PaintCtx }> = []
for (const diagram of diagrams) {
  captured = undefined
  failedCtx = undefined
  let publicSvg: string | undefined, publicError: string | undefined
  try { publicSvg = renderMermaidSVG(diagram.source, diagram.options) } catch (error) { publicError = describe(error) }
  if (!captured && failedCtx) { const difference = sameRefusal(failedCtx); rows.push({ id: diagram.id, same: !difference, refused: true, ...(difference ? { difference } : {}) }); continue }
  if (!captured) { rows.push({ id: diagram.id, same: false, difference: `no er layout (${publicError ?? 'not an er render'})` }); continue }
  // Set by the layout spy during the render; flow analysis cannot see that.
  const caught = captured as unknown as { ctx: Ctx; positioned: Positioned }, ctx = caught.ctx
  // The positioned layout leaves terminal-zone fields (id, label, shape and a
  // zero size) on some route points; no projection reads them, and Basalt's
  // slab keeps a point's x and y only.
  const positioned: Positioned = { ...caught.positioned, relationships: caught.positioned.relationships.map(rel => ({ ...rel, points: rel.points.map(({ x, y }) => ({ x, y })) })) }
  let difference: string | undefined, failed = false, viewSame = false
  try {
    const basalt = layoutBasaltEr(ctx).positioned
    difference = firstDifference(basalt, positioned)
    const view = (p: Positioned) => JSON.stringify(projectErPositioned({ positioned: p, options: {} }))
    viewSame = Bun.deepEquals(basalt, positioned, true) && view(basalt) === view(positioned)
  } catch (error) { failed = true; difference = `basalt error: ${describe(error)}` }
  const row: (typeof rows)[number] = { id: diagram.id, same: !difference, viewSame, ...(difference ? { difference } : {}), ...(failed ? {} : { ctx }) }
  if (!failed && publicSvg !== undefined) {
    try {
      const { svg, paint } = basaltSvg(diagram, ctx)
      row.svgSame = svg === publicSvg
      if (!row.svgSame) row.svgDifference = firstByte(svg, publicSvg)
      if (paint) row.paint = paint
    } catch (error) { row.svgSame = false; row.svgDifference = `basalt error: ${describe(error)}` }
  }
  rows.push(row)
}
const refused = rows.filter(row => row.refused), placed = rows.filter(row => !row.refused)
if (refused.length) console.log(`refused by the er layout: ${refused.length}; Basalt refuses with the same error on ${refused.filter(row => row.same).length}`)
console.log(`positioned er diagram identical ${placed.filter(row => row.same).length}/${placed.length}`)
for (const row of rows) if (!row.same) console.log(`  ${row.id}: ${row.difference}`)
console.log(`strictly equal with the same positioned view ${placed.filter(row => row.viewSame).length}/${placed.length}`)
console.log(`svg identical ${placed.filter(row => row.svgSame).length}/${placed.length}`)
for (const row of placed) if (!row.svgSame) console.log(`  ${row.id}: ${row.svgDifference ?? row.difference}`)

// ---------------------------------------------------------------- timing
const timed = placed.filter(row => row.ctx)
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
report('layout', timed.length, compare(timed.map(row => ({ A: () => original(row.ctx!), B: () => layoutBasaltEr(row.ctx!) }))), 'A = public er layout hook, B = Basalt layout')
const painted = timed.filter(row => row.paint)
report('layout+paint', painted.length, compare(painted.map(row => {
  const ctx = row.ctx!, paint = row.paint!
  return {
    A: () => renderErSvg({ ...paint, positioned: original(ctx).positioned as Positioned }),
    B: () => DefaultBackend.render(drawing.sceneLowering<Positioned>((marks, context) => drawBasaltEr(marks, context.positioned, context))({ ...paint, positioned: layoutBasaltEr(ctx).positioned as Positioned }), { seed: 0 }),
  }
})), 'A = layout hook + er renderer, B = Basalt layout + paint, both serialized by the default backend')
