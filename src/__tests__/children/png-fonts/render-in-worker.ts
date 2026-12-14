// Renders as render-with-system-fonts.ts does with the same arguments, in a
// worker thread, then ends the process once the worker has finished.
const worker = new Worker(new URL('./render-with-system-fonts.ts', import.meta.url).href, { argv: process.argv.slice(2) })
await new Promise(resolve => worker.addEventListener('close', resolve))
