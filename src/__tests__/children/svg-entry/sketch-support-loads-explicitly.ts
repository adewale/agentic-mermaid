import { renderMermaidSVG } from '../../../svg.ts'
const source = 'flowchart LR\n A --> B'
if (!renderMermaidSVG(source).includes('<svg')) throw new Error('no SVG')
let rejected = false
try { renderMermaidSVG(source, { style: 'hand-drawn' }) } catch (e) { rejected = /unavailable/.test(String(e)) }
if (!rejected) throw new Error('sketch backend loaded eagerly')
await import('../../../svg-styles.ts')
if (!renderMermaidSVG(source, { style: 'hand-drawn' }).includes('<svg')) throw new Error('no styled SVG')
