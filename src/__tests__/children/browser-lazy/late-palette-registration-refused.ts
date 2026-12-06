import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
const pending = renderMermaidSVGWithReceiptAsync('pie\n "One" : 1', { style: 'palette:test/late-registration' }).then(() => 'accepted', (error: Error) => error.name)
const { registerStyle } = await import('../../../scene/style-registry.ts')
const dispose = registerStyle({ formatVersion: 1, name: 'palette:test/late-registration', colors: { fg: '#ff0000' } })
try { console.log(JSON.stringify({ outcome: await pending })) } finally { dispose() }
