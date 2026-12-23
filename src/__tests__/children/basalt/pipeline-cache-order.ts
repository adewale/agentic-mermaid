// Renders each source once per pipeline, in the order the arguments give
// (`public` = the current pipeline, `kit` = the whole Basalt graph kit), with every cache on, and
// prints each render's SVG and receipt. The first render of a source in a
// process is that pipeline's cold render.
import { renderMermaidSVGWithReceipt } from '../../../agent/index.ts'
import '../../../basalt/graph-kit.ts'
import { basaltGraphKitSelection, selectBasaltGraphKit } from '../../../render-options-snapshot.ts'
import { onOriginalPath } from '../../helpers/original-path.ts'

const sources = [
  'flowchart TD\n  A[Start] --> B{Choice}\n  B -->|yes| C[Done]\n  B -->|no| A',
  'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy: start\n  Busy --> Idle: stop\n  Busy --> [*]',
]
const pipelines: Record<string, (render: () => ReturnType<typeof renderMermaidSVGWithReceipt>) => ReturnType<typeof renderMermaidSVGWithReceipt>> = {
  public: render => onOriginalPath(render),
  kit: render => { const selected = basaltGraphKitSelection(); selectBasaltGraphKit('kit'); try { return render() } finally { selectBasaltGraphKit(selected) } },
}
const rows = []
for (const source of sources) for (const pipeline of process.argv.slice(2)) {
  const { svg, receipt } = pipelines[pipeline]!(() => renderMermaidSVGWithReceipt(source, {}))
  rows.push({ source, pipeline, svg, receipt })
}
console.log(JSON.stringify(rows))
