// Renders as render-without-user-id.ts does with the same arguments, in a
// worker thread, then ends the process once the worker has finished.
const worker = new Worker(new URL('./render-without-user-id.ts', import.meta.url).href, { argv: process.argv.slice(2) })
await new Promise(resolve => worker.addEventListener('close', resolve))
