// Every kind of request one shipped entry serves, for a diagram of each
// graph-kit family, in a process where only that entry installed anything and
// the old layouts throw (refuse-old-graph-layout.preload.ts). Prints the
// requests that failed.
//
//   bun default-routes.ts <entry>
//
// `left behind` is the index entry with each family in turn left on the
// current pipeline: it prints, per family, the diagrams that then fail.
import './refuse-old-graph-layout.preload.ts'
import { stagedGraphLayout } from '../../../basalt/scene/selection.ts'
import { leaveBasaltGraphKitFamilies, stagedGraphicalRenderer } from '../../../render-options-snapshot.ts'

const SOURCES = [
  'flowchart LR\n  A[Start] -->|go| B{Ready?}\n  B --> C',
  '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\n  subgraph One\n    A\n  end\n  subgraph Two\n    B\n  end\n  A --> B',
  'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy: go',
  'classDiagram\n  Animal <|-- Duck : is a\n  class Duck {\n    +swim()\n  }',
  'erDiagram\n  CUSTOMER ||--o{ ORDER : places',
  'architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n  service server(server)[Server] in api\n  db:L -- R:server',
  'C4Context\n  Person(user, "User")\n  System(app, "App")\n  Rel(user, app, "Uses")',
  'block-beta\n  columns 2\n  A["Alpha"] B["Beta"]\n  A --> B',
  'agentflow-beta\n  agent[Agent] --> tool[Tool]',
  'usecase-beta\n  actor User\n  User --> Login("Log in")',
  'swimlane-beta\n  subgraph One\n    A\n  end\n  subgraph Two\n    B\n  end\n  A --> B',
]
const STRICT = { layoutSafety: 'strict' } as const, SKETCH = { style: 'hand-drawn' } as const
type Request = (source: string) => unknown

const ENTRIES: Record<string, () => Promise<Record<string, Request>>> = {
  index: async () => {
    const { renderMermaidSVG, renderResolvedScene } = await import('../../../index.ts')
    return { svg: s => renderMermaidSVG(s), strict: s => renderMermaidSVG(s, STRICT), sketch: s => renderMermaidSVG(s, SKETCH), scene: s => renderResolvedScene(s),
      viewport: s => renderMermaidSVG(s, { graphLayout: { viewport: { width: 420, height: 600 } } }) }
  },
  svg: async () => {
    const { renderMermaidSVG } = await import('../../../svg.ts')
    return { svg: s => renderMermaidSVG(s), strict: s => renderMermaidSVG(s, STRICT) }
  },
  // A terminal drawing computes no pixel layout, so /ascii installs no Basalt
  // (Architecture's cells project Basalt's placement, which it imports).
  ascii: async () => {
    const { renderMermaidASCIIWithReceipt } = await import('../../../ascii.ts')
    return {
      ascii: s => renderMermaidASCIIWithReceipt(s).receipt,
      'without Basalt': () => { if (stagedGraphicalRenderer() || stagedGraphLayout()) throw new Error('/ascii installed Basalt') },
    }
  },
  agent: async () => {
    const { layoutMermaid, renderMermaidPNG, verifyMermaid, parseRegisteredMermaid } = await import('../../../agent/index.ts')
    const parsed = (source: string) => { const result = parseRegisteredMermaid(source); if (!result.ok) throw new Error('unparsed'); return result.value }
    return {
      layout: s => layoutMermaid(parsed(s)), 'layout debug': s => layoutMermaid(parsed(s), { debug: true }), png: s => renderMermaidPNG(s),
      // verify reports a layout failure rather than throwing it.
      verify: s => { const result = verifyMermaid(s); if (!result.ok) throw new Error(JSON.stringify(result.warnings)) },
    }
  },
  'agent-core': async () => {
    const { layoutMermaid, parseRegisteredMermaid } = await import('../../../agent/core.ts')
    return { layout: s => { const result = parseRegisteredMermaid(s); if (!result.ok) throw new Error('unparsed'); return layoutMermaid(result.value) } }
  },
  'png-wasm': async () => {
    await import('../worker-resources.ts')
    const { renderMermaidPNGWasm } = await import('../../../../website/src/png-wasm.ts')
    return { png: s => renderMermaidPNGWasm(s, { scale: 0.1, minLabelPx: 0 }), sketch: s => renderMermaidPNGWasm(s, { ...SKETCH, scale: 0.1, minLabelPx: 0 }) }
  },
  // The module the local MCP server's rendering worker runs.
  mcp: async () => {
    const { runSourceTool } = await import('../../../mcp/source-tools.ts')
    const tool = (name: 'render_svg' | 'verify', args: object) => (source: string) => {
      const result = runSourceTool(name, { source, ...args }) as { ok: boolean }
      if (!result.ok) throw new Error(JSON.stringify(result))
    }
    return { render_svg: tool('render_svg', {}), 'render_svg strict': tool('render_svg', { options: STRICT }), verify: tool('verify', {}) }
  },
  'preview worker': async () => {
    const host = globalThis as unknown as { onmessage: (event: { data: unknown }) => Promise<void>; postMessage: (reply: { ok: boolean; error?: string }) => void }
    await import('../../../browser-preview-worker.ts')
    let id = 0
    return { preview: async source => {
      let reply: { ok: boolean; error?: string } | undefined
      host.postMessage = value => { reply = value }
      await host.onmessage({ data: { id: ++id, operation: 'preview', source, options: {} } })
      if (!reply?.ok) throw new Error(reply?.error ?? 'no reply')
    } }
  },
  lazy: async () => {
    const { renderMermaidSVGAsync } = await import('../../../browser-lazy.ts')
    return { strict: s => renderMermaidSVGAsync(s, STRICT), sketch: s => renderMermaidSVGAsync(s, SKETCH), svg: s => renderMermaidSVGAsync(s) }
  },
}

if (process.argv[2] === 'left behind') {
  const { renderMermaidSVG } = await import('../../../index.ts'), { layoutMermaidWithReceipt } = await import('../../../agent/index.ts')
  const refused: Record<string, string[]> = {}
  for (const family of ['flowchart', 'state', 'class', 'er', 'architecture', 'c4', 'block', 'agentflow', 'usecase', 'swimlane']) {
    leaveBasaltGraphKitFamilies([family])
    refused[family] = SOURCES.flatMap(source => [renderMermaidSVG, layoutMermaidWithReceipt].map(request => {
      try { request(source); return [] } catch { return source.split(/\s/)[0]! }
    }).flat())
  }
  console.log(JSON.stringify(refused))
  process.exit()
}

const failures: string[] = []
for (const [name, request] of Object.entries(await ENTRIES[process.argv[2]!]!())) for (const source of SOURCES) {
  try { await request(source) } catch (error) { failures.push(`${name} ${source.split(/\s/)[0]}: ${(error as Error).message}`) }
}
console.log(JSON.stringify(failures))
// The preview worker's message handler keeps this process alive.
process.exit()
