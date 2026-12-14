// quality:impact's capture child: lays out and paints each diagram with the
// checkout at Q_ROOT, measured by this checkout's painted-text rules, and
// renders it in the terminal, measured by this checkout's terminal rules, and
// reads each output's certificate from that checkout's renderer.
// env: Q_ROOT, Q_IN, Q_OUT and Q_LOOK.
import type { RealDiagram } from './real-diagrams.ts'

type AgentApi = typeof import('../../src/agent/index.ts')
const api = await import(process.env.Q_ROOT + '/src/agent/index.ts') as AgentApi
const paint = await (await import('../shared/painted-text.ts')).paintedTextApi(process.env.Q_ROOT)
const term = await (await import('./terminal.ts')).terminalApi(process.env.Q_ROOT)
const certify = await (await import('./certification.ts')).certificationApi(process.env.Q_ROOT)
const look = process.env.Q_LOOK || undefined
const out: Record<string, Record<string, unknown>> = {}
const message = (e: unknown) => String(e && (e as Error).message || e).split('\n')[0]
for (const d of JSON.parse(await Bun.file(process.env.Q_IN!).text()) as RealDiagram[]) {
  let family = d.family
  try {
    const layout = api.layoutMermaidWithReceipt(d.source, look ? { style: [look] } : {}).layout
    family = layout.kind
    const { svg, painting } = paint(d.source, { look })
    out[d.id] = { layout, painting, svg }
  } catch (e) { out[d.id] = { error: message(e) } }
  try { out[d.id]!.terminal = term(d.source, { family, look }) } catch (e) { out[d.id]!.terminalError = message(e) }
  out[d.id]!.certificates = certify(d.source, { look })
}
await Bun.write(process.env.Q_OUT!, JSON.stringify(out))
