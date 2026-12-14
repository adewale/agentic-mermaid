// Run by plain Node. argv: the progress log path and the worker fixture URL.
const { appendFileSync } = await import('node:fs')
const progress = process.argv[2]!, workerHref = process.argv[3]!
const phase = (name: string) => appendFileSync(progress, JSON.stringify({ phase: name, at: Date.now() }) + String.fromCharCode(10))
phase('node-started')
const { SourceRenderProcess } = await import('../../../mcp/source-render-process.ts')
phase('renderer-imported')
const renderer = new SourceRenderProcess({ worker: new URL(workerHref) })
const closed = new Promise<void>(resolve => renderer.once('exit', () => { phase('renderer-closed'); resolve() }))
const wait = <T>(name: string) => new Promise<T>((resolve, reject) => {
  const clean = () => { renderer.removeListener(name, onEvent); renderer.removeListener('error', onError); renderer.removeListener('exit', onExit) }
  const onEvent = (value: T) => { clean(); phase(name); resolve(value) }
  const onError = (error: Error) => { clean(); reject(error) }
  const onExit = (code: number | null, signal: string | null) => { clean(); reject(new Error('renderer exited before ' + name + ': ' + code + '/' + signal)) }
  renderer.once(name, onEvent); renderer.once('error', onError); renderer.once('exit', onExit)
})
let reply: { json: string } | undefined
try {
  const ready = wait('ready'), response = wait<{ json: string }>('message')
  renderer.postMessage({ type: 'request', id: 1, json: '{}' })
  phase('request-queued')
  ;[, reply] = await Promise.all([ready, response])
} finally {
  phase('terminate-requested')
  renderer.terminate()
  await closed
}
await new Promise<void>((resolve, reject) => process.stdout.write(reply!.json, error => error ? reject(error) : resolve()))
phase('stdout-drained')
