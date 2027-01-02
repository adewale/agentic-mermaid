// The gate's capture child: lays out each input with the checkout at
// GATE_ROOT, so one program measures both the base and the head revision.
// env: GATE_ROOT, GATE_INPUTS, GATE_OUT, GATE_REPS and GATE_KEEP_LAYOUT.
import type { CapturedSample, GateInput } from './gate.ts'

type AgentApi = typeof import('../../src/agent/index.ts')
const { createHash } = await import('node:crypto')
const api = await import(process.env.GATE_ROOT + '/src/agent/index.ts') as AgentApi
// The timed calls do not certify; the geometry below is read from one more
// call that asks up front (plan decision 45).
const ask = await (await import('../shared/certification-ask.ts')).certificationAskAt(process.env.GATE_ROOT!, 'report')
const inputs = JSON.parse(await Bun.file(process.env.GATE_INPUTS!).text()) as GateInput[]
const reps = Number(process.env.GATE_REPS)
const out: CapturedSample[] = []
for (const input of inputs) {
  const ms: number[] = []
  let layout: unknown, error: string | undefined
  for (let i = 0; i <= (input.reps ?? reps); i++) {
    const start = performance.now()
    try { ({ layout } = api.layoutMermaidWithReceipt(input.source, input.options)) } catch (e) { error = String(e && (e as Error).message || e); break }
    if (i > 0) ms.push(performance.now() - start)
  }
  if (error !== undefined) { out.push({ key: input.key, ok: false, error, ms }); continue }
  const json = JSON.stringify(layout)
  // Terminal certifications carry no graph geometry. A base checkout may
  // report it in an older shape, which could also carry a passed status.
  const certification = ask(() => api.layoutMermaidWithReceipt(input.source, input.options)).receipt.layoutCertification
  const geometry = (certification && 'geometry' in certification ? certification.geometry : undefined) as
    { status: string; violations?: readonly { kind: string }[] } | undefined
  out.push({ key: input.key, ok: true, layout: process.env.GATE_KEEP_LAYOUT === '1' ? JSON.parse(json) : undefined,
    digest: createHash('sha256').update(json).digest('hex'), ms,
    ...(geometry && geometry.status !== 'passed' ? { geometry: { status: geometry.status, kinds: (geometry.violations || []).map(v => v.kind) } } : {}) })
}
await Bun.write(process.env.GATE_OUT!, JSON.stringify(out))
