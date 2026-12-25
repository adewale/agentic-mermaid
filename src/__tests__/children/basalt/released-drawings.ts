// Prints which of eight finished layouts one collection leaves alive. Run it
// with concurrent compilation off (see basalt-writer.test.ts): a compilation
// under way in the background keeps the values it read, a layout among them,
// for as long as it runs, which under load is seconds.
import '../../../index.ts'
import { withResolvedRouteGraphRequest } from '../../../basalt/graph/resolved-produce.ts'
import { withRouteTitle } from '../../../basalt/graph/route/title.ts'
import { retainRouteDrawing } from '../../../basalt/graph/retained-drawing.ts'
import type { RouteDrawingData } from '../../../basalt/svg/route-graph-source.ts'
import { writeRouteGraphSvg, type WrittenGraphDocument } from '../../../basalt/svg/graph-document.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { withCertificationAsked } from '../../../shared/certification-ask.ts'

const SOURCES = ['flowchart LR\nA --> B\nB <--> C', 'flowchart TD\nsubgraph S[Group]\nA@{ icon: "book", label: "Known" } -->|label| B@{ shape: docs, label: "Docs" }\nend\nB --> C[(Data)]',
  'stateDiagram-v2\n[*] --> A\nA --> B\nnote right of A : attached', '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First]\nA\nend\nsubgraph Two[Second]\nB\nend\nA --> B']
// What a certificate computed later would need, and a layout a host kept with
// the rows it is drawn from; holding them must hold no route model.
const records: unknown[] = []
const finish = (source: string, idPrefix: string): WeakRef<object>[] => {
  const request = resolveRenderRequestForExecution(source, { idPrefix }, 'svg'), refs = [new WeakRef<object>(request)]
  const keep = ({ paint, viewport }: WrittenGraphDocument) => { records.push({ ...paint!, viewport }) }
  const draw = (data: RouteDrawingData): void => {
    records.push(retainRouteDrawing(data, { width: 0, height: 0, nodes: [], edges: [], groups: [] }))
    keep(writeRouteGraphSvg(data, request))
  }
  // Asked, so the writer keeps the records a certificate reads.
  withCertificationAsked('report', () => withResolvedRouteGraphRequest(request, scope => {
    if (scope.layoutKind === 'swimlane') return scope.withSwimlane(drawing => { refs.push(new WeakRef(drawing.drawing.geometry)); draw(drawing) })
    const { state, canvas } = scope.withProducer(producer => producer.produce())
    refs.push(new WeakRef(state.geometry))
    withRouteTitle(state, canvas, request, title => draw({ drawing: state.drawing, groupRoots: state.groupRoots, canvas, ...(title ? { title } : {}) }))
  }))
  return refs
}
const drawings = Array.from({ length: 8 }, (_, at) => finish(SOURCES[at % SOURCES.length]!, `released-${at}-`))
// A WeakRef holds its target until the current turn ends.
await Bun.sleep(0)
Bun.gc(true)
if (records.length !== 2 * drawings.length) throw new Error('Expected one record set and one kept layout per drawing')
console.log(JSON.stringify(drawings.flatMap((refs, at) => refs.some(ref => ref.deref() !== undefined) ? [at] : [])))
