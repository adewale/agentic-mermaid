// argv: a browser-target bundle of the built agent-core entry.
type AgentCore = typeof import('../../../agent/core.ts')
const { renderMermaidSVG } = await import(process.argv[2]!) as AgentCore
console.log(renderMermaidSVG('flowchart TD\n  A -->|needs ELK| B', { fontMetrics: 'bundled-inter', graphLayout: { backend: 'elk', quality: 'balanced' } }).startsWith('<svg'))
