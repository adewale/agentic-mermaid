// Hide the native rasterizer the way an install without it would: the whole
// package, or only its prebuilt binary (argv[2] is the request prefix to hide).
import Module from 'node:module'
const hidden = process.argv[2]
const resolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith(hidden)) throw Object.assign(new Error(`Cannot find module '${request}'`), { code: 'MODULE_NOT_FOUND' })
  return resolveFilename.call(this, request, ...rest)
}
const { renderMermaidASCII, renderMermaidPNG, renderMermaidSVG } = await import('agentic-mermaid/agent')
const source = 'flowchart LR\n Alpha --> Beta'
let png
try {
  renderMermaidPNG(source)
  png = { rendered: true }
} catch (error) {
  png = { name: error.name, code: error.code, message: error.message }
}
process.stdout.write(JSON.stringify({ svg: renderMermaidSVG(source).includes('<svg'), terminal: renderMermaidASCII(source).includes('Alpha'), png }))
