import { readFileSync } from 'node:fs'
import type { RenderOptions } from '../../../types.ts'

// argv: the hosted PNG adapter module (website/src/png-wasm.ts). Its font and
// wasm imports resolve through the plugin below, as the Worker bundle does.
interface HostedPngAdapter {
  renderMermaidPNGWasm(source: string, options: RenderOptions & { scale?: number; minLabelPx?: number }): Promise<{
    png: Uint8Array
    receipt: { executionDecision: { backend: { selectedId: string } } }
  }>
}
Bun.plugin({ name: 'worker-resources', setup(build) {
  build.onLoad({ filter: /\.(?:ttf|wasm)$/ }, ({ path }) => {
    const file = readFileSync(path)
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
    return { loader: 'object', exports: {
      default: path.endsWith('.wasm') ? new WebAssembly.Module(bytes) : bytes,
    } }
  })
} })
const { renderMermaidPNGWasm } = await import(process.argv[2]!) as HostedPngAdapter
const artifact = await renderMermaidPNGWasm('flowchart LR\n A --> B', {
  style: 'hand-drawn', scale: 0.1, minLabelPx: 0,
})
console.log(JSON.stringify({ bytes: artifact.png.byteLength,
  backend: artifact.receipt.executionDecision.backend.selectedId }))
