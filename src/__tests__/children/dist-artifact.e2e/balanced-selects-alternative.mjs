// @ts-check
// argv: the built agent-core entry. A crossing no switch of two neighbours
// removes, which the search uncrosses.
/** @type {typeof import('../../../agent/core.ts')} */
const { renderMermaidSVG, renderMermaidSVGWithReceipt } = await import(String(process.argv[2]))
const source = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nE[Five]\nF[Six]\nA --> D\nB --> E\nC --> D\nC --> F'
const { svg, receipt } = renderMermaidSVGWithReceipt(source, { graphLayout: { quality: 'balanced' } })
console.log(JSON.stringify({ selected: receipt.layoutOptimization?.selected, changed: svg !== renderMermaidSVG(source, { graphLayout: {} }) }))
