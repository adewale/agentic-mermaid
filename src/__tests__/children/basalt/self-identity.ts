// One G4 run (plan §6, decision 25): in a fresh process, with every cache on,
// renders each source on one pipeline after the given call order and prints
// a hash of every output the pipeline returned, serialized when it returned
// it (the outputs themselves exceed a child's capture limit).
//
//   bun self-identity.ts <pipeline> <order> <inputs.json>     [{ source, options }]
//
// In the `verify` order a row records whether verify reported a render
// failure.
//
// Pipelines: as shipped (`default`), or every SVG drawn through the Scene
// (`scene`). Orders: `svg` (cold, then warm), `layout`, `verify` and `png`
// (that call first, then SVG twice), `other` (the other pipeline's SVG first),
// and `writes` (the caller writes into every returned receipt and layout
// before the next call).
import '../../basalt-backend.preload.ts'
import { layoutMermaidWithReceipt, renderMermaidPNG, renderMermaidSVGWithReceipt, verifyMermaid } from '../../../agent/index.ts'
import { readFileSync } from 'node:fs'
import type { RenderOptions } from '../../../types.ts'
import { withSceneDrawing } from '../../helpers/scene-drawing.ts'
import { withCertificationAsked } from '../../../shared/certification-ask.ts'

const [pipeline, order, file] = process.argv.slice(2) as [string, string, string]
const PIPELINES: Record<string, <T>(run: () => T) => T> = {
  default: run => run(),
  scene: run => withSceneDrawing(run),
}
const on = PIPELINES[pipeline]!, other = PIPELINES[pipeline === 'scene' ? 'default' : 'scene']!

// Each output is serialized whole, certificate included, so it is rendered
// asking for it (plan decision 45) rather than drawn again when read.
const outcome = <T>(run: () => T): { value?: T; text: string } => {
  try { const value = withCertificationAsked('report', run); return { value, text: JSON.stringify(value) } } catch (error) { return { text: `error: ${(error as Error).name}: ${(error as Error).message}` } }
}
/** A caller that writes into everything it was handed. */
function scribble(value: unknown, seen = new Set<object>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  for (const key of Reflect.ownKeys(value)) {
    const slot = value as Record<PropertyKey, unknown>, inner = slot[key]
    scribble(inner, seen)
    try {
      if (typeof inner === 'number') slot[key] = -12345
      else if (typeof inner === 'string') slot[key] = 'scribbled'
      else if (typeof inner === 'boolean') slot[key] = !inner
      else if (Array.isArray(inner)) inner.push('scribbled')
    } catch { /* a frozen value refuses the write */ }
  }
}

const rows: Array<{ source: number; step: string; output: 'svg' | 'layout' | 'verify'; hash: string; error: boolean }> = []
const inputs = JSON.parse(readFileSync(file, 'utf8')) as Array<{ source: string; options: RenderOptions }>
for (const [index, { source, options }] of inputs.entries()) {
  const svg = (step: string) => {
    const result = on(() => outcome(() => renderMermaidSVGWithReceipt(source, options)))
    rows.push({ source: index, step, output: 'svg', hash: Bun.hash(result.text).toString(36), error: result.value === undefined })
    return result.value
  }
  const layout = (step: string) => {
    const result = on(() => outcome(() => layoutMermaidWithReceipt(source, options)))
    rows.push({ source: index, step, output: 'layout', hash: Bun.hash(result.text).toString(36), error: result.value === undefined })
    return result.value
  }
  if (order === 'layout') layout('layout first')
  else if (order === 'verify') {
    // Verify draws what the SVG draws, so it refuses only what the SVG
    // refuses: every input renders, so it must report no render failure.
    const result = on(() => outcome(() => verifyMermaid(source, { renderOptions: options })))
    const failed = result.value?.warnings.find(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR')
    rows.push({ source: index, step: failed ? `${failed.code}: ${'reason' in failed ? failed.reason : ''}` : 'verify', output: 'verify', hash: '', error: result.value === undefined || failed !== undefined })
  }
  else if (order === 'png') on(() => outcome(() => renderMermaidPNG(source, options)))
  else if (order === 'other') other(() => outcome(() => renderMermaidSVGWithReceipt(source, options)))
  if (order !== 'writes') { svg('first SVG'); svg('second SVG'); continue }
  scribble(svg('first SVG')?.receipt)
  svg('SVG after a write to the receipt')
  scribble(layout('first layout'))
  layout('layout after a write to the layout')
  svg('SVG after a write to the layout')
}
console.log(JSON.stringify(rows))
