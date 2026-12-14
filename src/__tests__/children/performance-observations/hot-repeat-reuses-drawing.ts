import { renderMermaidSVG } from '../../../index.ts'
import { cachedPositioned, retainPositioned } from '../../../experimental/position-cache.ts'
import { withPerformanceObserver } from '../../../performance-observations.ts'
const filler = {}
for (let index = 0; index < 128; index++) retainPositioned(filler, 'filler-' + index, { positioned: { width: 1, height: 1 } })
for (let index = 0; index < 128; index++) cachedPositioned(filler, 'filler-' + index)
const outcomes = Array.from({ length: 3 }, () => {
  const events: string[] = []
  withPerformanceObserver(event => { if (event.kind === 'cache' && event.owner === 'direct-drawing') events.push(event.outcome) }, () => renderMermaidSVG('flowchart LR\n  Hot --> Repeat'))
  return events
})
console.log(JSON.stringify(outcomes))
