// @ts-check
// argv: the built agent-core entry. Two crossing links the search uncrosses.
/** @type {typeof import('../../../agent/core.ts')} */
const { renderMermaidSVG, renderMermaidSVGWithReceipt } = await import(String(process.argv[2]))
const source = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nA --> D\nB --> C'
const { svg, receipt } = renderMermaidSVGWithReceipt(source, { graphLayout: { quality: 'balanced' } })
console.log(JSON.stringify({ selected: receipt.layoutOptimization?.selected, changed: svg !== renderMermaidSVG(source, { graphLayout: {} }) }))
