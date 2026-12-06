import type { PngOptions } from '../../../agent/png.ts'
const { renderMermaidPNG } = await import('../../../agent/png.ts')
const source = 'flowchart LR\n A --> B'
const options: PngOptions = { fitTo: { width: 2000 }, onWarning() {} }
const turn = () => new Promise(resolve => setImmediate(resolve))
const first = renderMermaidPNG(source, options)
const view = new DataView(first.buffer, first.byteOffset, first.byteLength)
const pixmapBytes = view.getUint32(16) * view.getUint32(20) * 4
await turn()
const baseline = process.memoryUsage().rss
let peak = baseline
for (let i = 0; i < 60; i++) {
  renderMermaidPNG(source, options)
  await turn()
  peak = Math.max(peak, process.memoryUsage().rss)
}
process.stdout.write(JSON.stringify({ pixmapBytes, peakPixmaps: (peak - baseline) / pixmapBytes }))
