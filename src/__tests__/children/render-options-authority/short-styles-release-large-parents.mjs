// @ts-check
// Plain Node with --expose-gc, against a bundled renderer. argv: its file URL.
import assert from 'node:assert/strict'
/** @type {typeof import('../../../index.ts')} */
const { renderMermaidSVG } = await import(String(process.argv[2]))
const gc = /** @type {() => void} */ (globalThis.gc)
const used = () => { gc(); gc(); return process.memoryUsage().heapUsed }
const before = used()
const source = 'flowchart LR\nA --> B'
function populate() {
  for (let i = 0; i < 32; i++) {
    const prefix = 'rgb(' + (100 + i) + ', 100, 100)'
    const parent = prefix + ' '.repeat(1_000_000)
    parent.charCodeAt(parent.length - 1)
    const color = parent.slice(0, prefix.length)
    /** @type {import('../../../types.ts').RenderOptions} */
    const options = { style: { formatVersion: 1, colors: { bg: color }, roles: { node: { fillColor: color } } } }
    const first = renderMermaidSVG(source, options)
    assert.ok(first.startsWith('<svg'))
    assert.equal(renderMermaidSVG(source, options), first)
  }
}
populate()
await new Promise(resolve => setImmediate(resolve))
const retained = used() - before
assert.ok(retained < 16 * 1024 * 1024, 'short cached styles pinned large source strings: ' + retained)
