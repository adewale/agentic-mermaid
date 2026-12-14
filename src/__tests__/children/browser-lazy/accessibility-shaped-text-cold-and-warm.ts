// argv: family id, then the diagram source.
import { getInstalledFamilyDescriptor } from '../../../shared/family-router.ts'
import { normalizeMermaidSource } from '../../../mermaid-source.ts'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
const unloaded = getInstalledFamilyDescriptor(process.argv[2]!) === undefined
const source = process.argv[3]!
const options = { security: 'strict', embedFontImport: false } as const
const cold = await renderMermaidSVGWithReceiptAsync(source, options)
const warm = await renderMermaidSVGWithReceiptAsync(source, options)
const normalized = normalizeMermaidSource(source, {}, 'render')
console.log(JSON.stringify({ unloaded, accessibility: normalized.accessibility, body: normalized.familyBody, cold, warm }))
