import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RASTER_FONT_RESOURCES, RESOURCE_MANIFEST } from '../../font-manifest.ts'
import { NodeResourceResolver } from '../../node-resource-resolver.ts'

// The hosted PNG adapter's (website/src/png-wasm.ts) wasm and font imports
// name website/src/generated, which website/build.ts fills with the
// resvg-wasm package's module and the verified bundled fonts. They resolve
// here to those same bytes, as the Worker bundle loads them, so a probe that
// imports this first needs no website build.
const root = join(import.meta.dir, '..', '..', '..')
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
