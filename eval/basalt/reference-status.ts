// The certificate status the reference checkout's old pipeline gives each
// input: G1a's baseline for the families whose old layout is deleted here
// (reference.ts). Run by kit-oracle.ts --g1a in a child process, so the
// reference's modules never share a process with this head's.
//
//   bun eval/basalt/reference-status.ts --root <checkout> < inputs.json > statuses.json
//
// inputs.json: [{ key, source, options }]; statuses.json: { [key]: status },
// where status is G1a's: the receipt's layoutCertification status, `none`
// without one, `error` when the render throws. Caches off, certification asked
// with 'refuse', the graph-kit switch at 'current', as kit-oracle's arm A.
import { resolve } from 'node:path'
import type { RenderOptions } from '../../src/types.ts'
import { certificationAskAt } from '../shared/certification-ask.ts'
import { pipelinesOf } from './pipelines.ts'

process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const at = process.argv.indexOf('--root')
if (at < 0 || !process.argv[at + 1]) { console.error('usage: reference-status.ts --root <checkout> < inputs.json'); process.exit(2) }
const root = resolve(process.argv[at + 1]!)
const pipelines = await pipelinesOf(root, false)
pipelines.select('current')
const { renderMermaidSVGWithReceipt } = await import(`${root}/src/index.ts`) as typeof import('../../src/index.ts')
const ask = await certificationAskAt(root, 'refuse')
const inputs = await Bun.stdin.json() as Array<{ key: string; source: string; options: RenderOptions }>
const statuses: Record<string, string> = {}
for (const { key, source, options } of inputs) {
  try {
    const { receipt } = ask(() => renderMermaidSVGWithReceipt(source, options))
    statuses[key] = (receipt as { layoutCertification?: { status?: string } }).layoutCertification?.status ?? 'none'
  } catch { statuses[key] = 'error' }
}
console.log(JSON.stringify(statuses))
