import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
const source = 'pie\n "One" : 1'
const options = { bg: '#ffffff', mermaidConfig: { pie: { textPosition: 0.5 } } }
const pending = renderMermaidSVGWithReceiptAsync(source, options)
options.bg = '#ff0000'
options.mermaidConfig.pie.textPosition = 0.1
const actual = await pending
const expected = await renderMermaidSVGWithReceiptAsync(source, { bg: '#ffffff', mermaidConfig: { pie: { textPosition: 0.5 } } })
console.log(JSON.stringify({ retained: actual.svg === expected.svg }))
