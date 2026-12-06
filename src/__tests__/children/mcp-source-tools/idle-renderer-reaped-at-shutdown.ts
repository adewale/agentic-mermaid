import { SourceRenderProcess } from '../../../mcp/source-render-process.ts'

// argv: the worker fixture URL.
const renderer = new SourceRenderProcess({ worker: new URL(process.argv[2]!) })
renderer.once('message', (reply: { json: string }) => { console.log(reply.json); renderer.unref() })
renderer.postMessage({ type: 'request', id: 1, json: '{}' })
