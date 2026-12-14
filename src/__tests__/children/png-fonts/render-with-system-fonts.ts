// FONTCONFIG_FILE pins the system font set for this process.
// argv: JSON object of named PNG option sets, then the diagram source.
// AM_PAUSE_BETWEEN names a directory: before each render after the first,
// the process writes `paused` there and waits until `resume` appears.
import type { PngFontWarning, PngOptions } from '../../../agent/png.ts'

const { createHash } = await import('node:crypto')
const { renderMermaidPNGWithReceipt } = await import('../../../agent/png.ts')
const renders = JSON.parse(process.argv[2]!) as Record<string, PngOptions>
const source = process.argv[3]!
const results: Record<string, unknown> = {}
const pause = process.env.AM_PAUSE_BETWEEN
for (const [index, [name, options]] of Object.entries(renders).entries()) {
  if (pause && index > 0) {
    const { existsSync, writeFileSync } = await import('node:fs')
    writeFileSync(`${pause}/paused`, '')
    while (!existsSync(`${pause}/resume`)) await Bun.sleep(5)
  }
  const warnings: PngFontWarning[] = []
  try {
    const { png, runtime } = renderMermaidPNGWithReceipt(source, { ...options, onWarning: w => { if (w.code === 'PNG_FONT_COVERAGE') warnings.push(w) } })
    results[name] = { sha: createHash('sha256').update(png).digest('hex'), warnings, fontSources: runtime.fontSources, reproducibility: runtime.reproducibility }
  } catch (error) {
    results[name] = { error: String(error) }
  }
}
process.stdout.write(JSON.stringify(results))
