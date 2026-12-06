// @ts-check
// Copied into the consumer directory beside the compiled terminal-entry.mjs.
// argv: 'root-first' to load the root entry before the terminal entry.
if (process.argv[2] === 'root-first') await import('agentic-mermaid')
await import(new URL('./terminal-entry.mjs', import.meta.url).href)
