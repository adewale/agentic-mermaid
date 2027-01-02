import { renderMermaidSVG } from '../../../svg.ts'
const source = 'flowchart LR\n A --> B'
if (!renderMermaidSVG(source).includes('<svg')) throw new Error('no SVG')
// Without the opt-in, the error names the import that supplies the backend.
let message = ''
try { renderMermaidSVG(source, { style: 'hand-drawn' }) } catch (e) { message = e instanceof Error ? e.message : String(e) }
if (!message) throw new Error('sketch backend loaded eagerly')
if (!message.includes("import 'agentic-mermaid/svg/styles'") || message.length > 400) throw new Error(`the error does not lead with the fix: ${message.slice(0, 300)}`)
await import('../../../svg-styles.ts')
if (!renderMermaidSVG(source, { style: 'hand-drawn' }).includes('<svg')) throw new Error('no styled SVG')
