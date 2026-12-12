import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RenderOptions } from '../../../types.ts'
import { RASTER_FONT_RESOURCES, RESOURCE_MANIFEST } from '../../../font-manifest.ts'
import { NodeResourceResolver } from '../../../node-resource-resolver.ts'

// argv: the hosted PNG adapter module (website/src/png-wasm.ts). Its wasm and
// font imports name website/src/generated, which website/build.ts fills with
// the resvg-wasm package's module and the verified bundled fonts. They resolve
// here to those same bytes, as the Worker bundle loads them, so this probe
// needs no website build.
interface HostedPngAdapter {
  renderMermaidPNGWasm(source: string, options: RenderOptions & { scale?: number; minLabelPx?: number }): Promise<{
    png: Uint8Array
    receipt: { executionDecision: { backend: { selectedId: string } } }
  }>
}
const root = join(import.meta.dir, '..', '..', '..', '..')
const verified = new Map(new NodeResourceResolver(root, RESOURCE_MANIFEST).verifyInstalled().resources
  .map(resource => [resource.entry.identity.id, resource] as const))
const generated = new Map<string, () => Uint8Array>([
  ['resvg.wasm', () => readFileSync(join(root, 'node_modules', '@resvg', 'resvg-wasm', 'index_bg.wasm'))],
  ...RASTER_FONT_RESOURCES.map(font => [font.file, () => verified.get(font.identity.id)!.readBytes()] as const),
])
Bun.plugin({ name: 'worker-resources', setup(build) {
  build.onResolve({ filter: /^\.\/generated\/[^/]+\.(?:ttf|wasm)$/ }, ({ path }) => ({ path: path.slice('./generated/'.length), namespace: 'worker-resource' }))
  build.onLoad({ filter: /.*/, namespace: 'worker-resource' }, ({ path }) => {
    const read = generated.get(path)
    if (!read) throw new Error(`no source for website/src/generated/${path}`)
    const file = read()
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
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
