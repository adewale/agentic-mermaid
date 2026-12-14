// argv: JSON array of { source, config } entries to render in order.
import { renderMermaidSVGAsync } from '../../../browser-lazy.ts'
import type { MermaidRuntimeConfig } from '../../../mermaid-source.ts'
import type { ConfigDiagnostic } from '../../../types.ts'
const results: Array<{ svg: string; diagnostics: ConfigDiagnostic[] }> = []
for (const entry of JSON.parse(process.argv[2]!) as Array<{ source: string; config: MermaidRuntimeConfig }>) {
  const diagnostics: ConfigDiagnostic[] = []
  const svg = await renderMermaidSVGAsync(entry.source, { mermaidConfig: entry.config, onConfigDiagnostic: item => diagnostics.push(item) })
  results.push({ svg, diagnostics })
}
console.log(JSON.stringify(results))
