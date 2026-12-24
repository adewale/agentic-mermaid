import '../worker-resources.ts'
import type { RenderOptions } from '../../../types.ts'

// argv: the hosted PNG adapter module (website/src/png-wasm.ts).
interface HostedPngAdapter {
  renderMermaidPNGWasm(source: string, options: RenderOptions & { scale?: number; minLabelPx?: number }): Promise<{
    png: Uint8Array
    receipt: { executionDecision: { backend: { selectedId: string } } }
  }>
}
const { renderMermaidPNGWasm } = await import(process.argv[2]!) as HostedPngAdapter
const artifact = await renderMermaidPNGWasm('flowchart LR\n A --> B', {
  style: 'hand-drawn', scale: 0.1, minLabelPx: 0,
})
console.log(JSON.stringify({ bytes: artifact.png.byteLength,
  backend: artifact.receipt.executionDecision.backend.selectedId }))
