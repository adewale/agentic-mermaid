// @ts-check
// Plain Node, against the built agent-core entry. argv: its path.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const loaded = () => { const files = Object.keys(require.cache); return [files.some(path => path.endsWith('/elk-solver.cjs')), files.some(path => path.endsWith('/inter-metrics-kernel.cjs')), files.some(path => path.endsWith('/layout-optimization.cjs')), files.some(path => path.endsWith('/mermaid-yaml-runtime.cjs')), files.some(path => path.includes('/node_modules/d3-sankey/')), files.some(path => path.includes('/node_modules/entities/'))] }
/** @type {typeof import('../../../agent/core.ts')} */
const { renderMermaidSVG } = await import(String(process.argv[2]))
const states = [loaded()]
renderMermaidSVG('sequenceDiagram\n  A->>B: hi')
states.push(loaded())
// A one-node-per-rank chain is placed without the solver (placeLinearRanks).
renderMermaidSVG('flowchart TD\n  A --> B')
states.push(loaded())
renderMermaidSVG('flowchart TD\n  A --> B\n  A --> C')
states.push(loaded())
renderMermaidSVG('flowchart TD\n  A -->|needs ELK| B')
states.push(loaded())
renderMermaidSVG('flowchart TD\n A --> B', { fontMetrics: 'bundled-inter' })
states.push(loaded())
renderMermaidSVG('flowchart TD\n A --> B', { graphLayout: { quality: 'balanced' } })
states.push(loaded())
renderMermaidSVG('---\ntitle: T\n---\nflowchart TD\n A --> B')
states.push(loaded())
renderMermaidSVG('sankey-beta\nA,B,1')
states.push(loaded())
renderMermaidSVG('flowchart TD\n A["R&amp;D"] --> B')
states.push(loaded())
console.log(JSON.stringify(states))
