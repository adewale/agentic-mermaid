import { renderMermaidSVG } from '../../../index.ts'
import { clearElkLayoutCache, elkLayoutSync } from '../../../elk-instance.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionResolvedFamily } from '../../../positioning.ts'
import { retainedDirectDrawing, retainedPositionedScene } from '../../../scene/positioned.ts'
import type { FamilyLayoutResult } from '../../../agent/families.ts'
import type { PerformanceObservation } from '../../../performance-observations.ts'
const events: PerformanceObservation[] = []
const symbol = Symbol.for('agentic-mermaid.performance-observer.v1')
const host = globalThis as typeof globalThis & { [symbol]?: (event: PerformanceObservation) => void }
host[symbol] = event => events.push(event)
const graph = () => ({ id: 'root', layoutOptions: { 'elk.algorithm': 'layered' },
  children: [{ id: 'A', width: 40, height: 30 }, { id: 'B', width: 40, height: 30 }],
  edges: [{ id: 'e', sources: ['A'], targets: ['B'] }] })
clearElkLayoutCache()
elkLayoutSync(graph()); elkLayoutSync(graph())
const source = 'sequenceDiagram\n TelemetryAlice->>TelemetryBob: Hello'
const request = resolveRenderRequestForExecution(source, {}, 'svg')
const layout = positionResolvedFamily('sequence', request)
retainedDirectDrawing(request, layout); retainedDirectDrawing(request, layout)
retainedPositionedScene(request, layout); retainedPositionedScene(request, layout)
const strict = resolveRenderRequestForExecution(source, { layoutSafety: 'strict' }, 'svg')
retainedDirectDrawing(strict, layout)
renderMermaidSVG(source)
const lookups: string[][] = []
const captureLookup = (callback: () => void) => {
  const start = events.length
  callback()
  lookups.push(events.slice(start).flatMap(event => event.kind === 'cache' && event.owner === 'positioned-layout' ? [event.outcome] : []))
}
const countedSource = 'sequenceDiagram\n CountedAlice->>CountedBob: one logical lookup'
captureLookup(() => renderMermaidSVG(countedSource))
captureLookup(() => renderMermaidSVG(countedSource))
let publicPosition: FamilyLayoutResult | undefined
captureLookup(() => {
  const request = resolveRenderRequestForExecution(countedSource, {}, 'svg')
  publicPosition = positionResolvedFamily('sequence', request)
})
publicPosition!.positioned.width = NaN
captureLookup(() => renderMermaidSVG(countedSource))
delete host[symbol]
console.log(JSON.stringify({ events, lookups }))
