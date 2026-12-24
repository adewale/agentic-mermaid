// Shared family probe: a Basalt family entry against the public render, per
// real diagram of the family (eval/quality/real-diagrams.ts). Used by
// eval/basalt/{agentflow,usecase,block}-probe.ts.
//
//   bun eval/basalt/<family>-probe.ts [--ids a,b] [--time [rounds]] [--json]
//
// Identity: every diagram renders with the default look and look:tufte, a
// cold pass then a warm pass. In the cold pass Basalt renders first, in the
// warm pass the public render does. For each render the probe reports whether
// Basalt served it, whether the final SVG bytes are identical, whether the
// paint certificate's status is equal (G3) and whether the whole certificate
// and receipt are equal (apart from operation counts, which Basalt counts
// itself: decision 14).
//
// Timing (--time): caches off, per diagram A (public), B (Basalt) and A again
// (the A/A control), the order rotating each round; per diagram the ratio of
// medians, then the geometric mean over diagrams with a seeded 95% bootstrap
// interval. Compare ratios, not absolute times.
import type { ResolvedRenderRequest } from '../../src/render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../src/output-security.ts'
import type { ResolvedGraphicalExecution } from '../../src/graphical-render.ts'

type Entry = (request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]) => ResolvedGraphicalExecution | undefined

export async function probeFamily(family: string, load: () => Promise<Entry>): Promise<void> {
  const argv = process.argv.slice(2)
  const value = (name: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined }
  const ids = value('--ids')?.split(',')
  const timing = argv.includes('--time')
  if (timing) process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
  const { realDiagrams } = await import('../quality/real-diagrams.ts')
  const { renderMermaidSVG, renderMermaidSVGWithReceipt } = await import('../../src/index.ts')
  const { withStagedGraphicalRenderer } = await import('../../src/render-options-snapshot.ts')
  // Certification is opt-in (plan decision 45): the probe asks for it.
  const { withCertificationAsked } = await import('../../src/shared/certification-ask.ts')
  const entry = await load()
  const diagrams = (await realDiagrams()).filter(d => d.family === family).filter(d => !ids || ids.includes(d.id))
  let served = false
  const counted: Entry = (request, diagnostics) => { const result = entry(request, diagnostics); served ||= result !== undefined; return result }
  const basalt = <T>(run: () => T): T => withStagedGraphicalRenderer(counted, run)

  if (timing) {
    const rounds = Number(argv[argv.indexOf('--time') + 1]) || 15
    const A = (source: string) => renderMermaidSVG(source), B = (source: string) => basalt(() => renderMermaidSVG(source))
    for (const d of diagrams) if (A(d.source) !== B(d.source)) throw new Error(`not identical: ${d.id}`)
    const time = (f: () => unknown) => { const t = Bun.nanoseconds(); f(); return Bun.nanoseconds() - t }
    const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]! }
    const ba: number[] = [], aa: number[] = []
    for (const d of diagrams) {
      const a: number[] = [], b: number[] = [], a2: number[] = []
      const order = [[a, A], [b, B], [a2, A]] as const
      for (let r = 0; r < rounds; r++) for (let k = 0; k < 3; k++) { const [bucket, f] = order[(k + r) % 3]!; bucket.push(time(() => f(d.source))) }
      ba.push(median(b) / median(a)); aa.push(median(a2) / median(a))
    }
    let seed = 12345
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const gm = (v: number[]) => Math.exp(v.reduce((s, x) => s + Math.log(x), 0) / v.length)
    const interval = (v: number[]) => { const g: number[] = []; for (let i = 0; i < 2000; i++) g.push(gm(v.map(() => v[Math.floor(random() * v.length)]!))); g.sort((x, y) => x - y); return [g[50]!, g[1949]!].map(x => x.toFixed(3)) }
    console.log(JSON.stringify({ family, diagrams: diagrams.length, rounds, BA: gm(ba).toFixed(3), BAci: interval(ba), AA: gm(aa).toFixed(3), AAci: interval(aa) }))
    return
  }

  const status = (cert: unknown) => cert === undefined || cert === null ? 'none' : (cert as { status?: string }).status ?? 'unknown'
  const run = (f: () => ReturnType<typeof renderMermaidSVGWithReceipt>) => {
    try {
      const r = withCertificationAsked('refuse', f), cert = r.receipt?.layoutCertification
      return { svg: r.svg, status: status(cert), cert: JSON.stringify(cert ?? null).replace(/"operations":\d+/g, ""), receipt: JSON.stringify(r.receipt).replace(/"operations":\d+/g, '') }
    } catch (error) { return { svg: `ERROR ${String((error as Error)?.message ?? error)}`, status: 'error', cert: '', receipt: '' } }
  }
  const totals = { renders: 0, served: 0, svg: 0, status: 0, cert: 0, receipt: 0 }
  const misses: string[] = []
  for (const [look, options] of [['default', {}], ['tufte', { style: 'look:tufte' }]] as const) for (const pass of ['cold', 'warm'] as const) for (const d of diagrams) {
    totals.renders++
    served = false
    const viaBasalt = () => run(() => basalt(() => renderMermaidSVGWithReceipt(d.source, options)))
    const viaPublic = () => run(() => renderMermaidSVGWithReceipt(d.source, options))
    let b: ReturnType<typeof run>, p: ReturnType<typeof run>, wasServed: boolean
    if (pass === 'cold') { b = viaBasalt(); wasServed = served; p = viaPublic() } else { p = viaPublic(); b = viaBasalt(); wasServed = served }
    if (wasServed) totals.served++
    if (b.svg === p.svg) totals.svg++
    if (b.status === p.status) totals.status++
    if (b.cert === p.cert) totals.cert++
    if (b.receipt === p.receipt) totals.receipt++
    if (!wasServed || b.svg !== p.svg || b.status !== p.status) {
      let i = 0
      while (b.svg[i] === p.svg[i] && i < b.svg.length) i++
      misses.push(`${look}/${pass}/${d.id}: served ${wasServed} status ${b.status}/${p.status} byte ${i}: basalt ${JSON.stringify(b.svg.slice(Math.max(0, i - 40), i + 60))} public ${JSON.stringify(p.svg.slice(Math.max(0, i - 40), i + 60))}`)
    }
  }
  console.log(JSON.stringify({ family, diagrams: diagrams.length, ...totals }))
  for (const miss of misses) console.log(`  ${miss}`)
}
