// Run with Scene assertions off, as in production, so the direct drawing
// producer draws the SVG. Prints the output-cache outcomes of each render and
// how often the replacement producer drew.
import { renderMermaidSVGWithReceipt } from '../../../index.ts'
import { getFamily } from '../../../agent/families.ts'
import { directDrawingOf, inheritDirectDrawing, sceneLowering } from '../../../scene/drawing.ts'
import { withRenderStageObserver } from '../../../render-stages.ts'
import { withPerformanceObserver } from '../../../performance-observations.ts'

const lower = getFamily('sequence')!.lowerScene!
const original = directDrawingOf(lower)!, originalSource = sceneLowering(original)
let customCalls = 0
const customSource = sceneLowering((factory, context) => { customCalls++; return original(factory, context) })
const install = (source: object) => inheritDirectDrawing(source, lower)
const render = (source: string) => {
  const outcomes: string[] = []
  const { svg } = withPerformanceObserver(event => {
    if (event.kind === 'cache' && event.owner === 'graphical-output') outcomes.push(event.outcome)
  }, () => renderMermaidSVGWithReceipt(source))
  return { svg, outcomes, customCalls }
}
const source = 'sequenceDiagram\n ProducerA->>ProducerB: ownership interval'
const rows: Record<string, unknown> = {}
rows.cold = render(source)
install(customSource)
rows.replaced = render(source)
rows.replacedRepeat = render(source)
install(originalSource)
rows.restored = render(source)
// The producer changes after layout, before the drawing stage.
const raced = `${source}\n%% raced`
let changed = false
rows.raced = withRenderStageObserver(sample => {
  if (!changed && sample.stage === 'layout') { changed = true; install(customSource) }
}, () => render(raced))
install(originalSource)
rows.racedRestored = render(raced)
rows.racedRepeat = render(raced)
console.log(JSON.stringify({ changed, rows }))
