// Every kind of request one shipped entry serves, for a Flowchart and a State
// diagram, in a process where only that entry installed anything and the old
// layout hooks throw (refuse-old-graph-layout.preload.ts). Prints the requests
// that failed.
//
//   bun default-routes.ts <entry>
import './refuse-old-graph-layout.preload.ts'
import { stagedGraphLayout } from '../../../basalt/scene/selection.ts'
import { stagedGraphicalRenderer } from '../../../render-options-snapshot.ts'

const SOURCES = ['flowchart LR\n  A[Start] -->|go| B{Ready?}\n  B --> C', 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy: go']
const STRICT = { layoutSafety: 'strict' } as const, SKETCH = { style: 'hand-drawn' } as const
type Request = (source: string) => unknown

const ENTRIES: Record<string, () => Promise<Record<string, Request>>> = {
  index: async () => {
    const { renderMermaidSVG, renderResolvedScene } = await import('../../../index.ts')
    return { svg: s => renderMermaidSVG(s), strict: s => renderMermaidSVG(s, STRICT), sketch: s => renderMermaidSVG(s, SKETCH), scene: s => renderResolvedScene(s) }
  },
  svg: async () => {
    const { renderMermaidSVG } = await import('../../../svg.ts')
    return { svg: s => renderMermaidSVG(s), strict: s => renderMermaidSVG(s, STRICT) }
  },
  // A terminal drawing computes no pixel layout, so /ascii carries no Basalt.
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
  // The module the local MCP server's rendering worker runs.
  mcp: async () => {
    const { runSourceTool } = await import('../../../mcp/source-tools.ts')
    return { render_svg: source => {
      const result = runSourceTool('render_svg', { source, options: STRICT }) as { ok: boolean; error?: unknown }
      if (!result.ok) throw new Error(JSON.stringify(result.error))
    } }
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

const failures: string[] = []
for (const [name, request] of Object.entries(await ENTRIES[process.argv[2]!]!())) for (const source of SOURCES) {
  try { await request(source) } catch (error) { failures.push(`${name} ${source.split(/\s/)[0]}: ${(error as Error).message}`) }
}
console.log(JSON.stringify(failures))
// The preview worker's message handler keeps this process alive.
process.exit()
