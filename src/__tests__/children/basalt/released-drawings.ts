// Prints which of eight recorded drawings one collection leaves alive. Run it
// with concurrent compilation off (see basalt-writer.test.ts): a compilation
// under way in the background keeps the values it read, a drawing among them,
// for as long as it runs, which under load is seconds.
import '../../../index.ts'
import { withResolvedRouteGraphRequest } from '../../../basalt/graph/resolved-produce.ts'
import { writeFinalGraphSvg } from '../../../basalt/svg/graph-document.ts'
import { recordRouteGraphDocument } from '../../../basalt/svg/graph-connectors.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'

const draw = (idPrefix: string): WeakRef<object> => {
  const request = resolveRenderRequestForExecution('flowchart LR\nA --> B\nB <--> C', {}, 'svg')
  const value = withResolvedRouteGraphRequest(request, scope => scope.withProducer(producer => producer.produce()))
  const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
  writeFinalGraphSvg(recorded, { idPrefix })
  return new WeakRef(recorded)
}
const drawings = Array.from({ length: 8 }, (_, at) => draw(`released-${at}-`))
// A WeakRef holds its target until the current turn ends.
await Bun.sleep(0)
Bun.gc(true)
console.log(JSON.stringify(drawings.flatMap((drawing, at) => drawing.deref() === undefined ? [] : [at])))
