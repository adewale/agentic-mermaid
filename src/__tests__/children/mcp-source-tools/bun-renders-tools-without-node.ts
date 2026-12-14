import { runSourceToolIsolated as run } from '../../../mcp/source-worker-client.ts'

for (const name of ['render_svg', 'render_ascii', 'verify'] as const) console.log(JSON.stringify(await run(name, { source: 'sequenceDiagram\nA->>B: Hello' })))
