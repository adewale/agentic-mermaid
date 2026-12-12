// @ts-check
// Plain Node, against the built package. argv: dist/agent.js path, source.
/** @type {typeof import('../../../agent/index.ts')} */
const m = require(String(process.argv[2]));
const source = String(process.argv[3])
m.renderMermaidPNG(source);  // warm-up
const png = m.renderMermaidPNG(source);
process.stdout.write(require('node:crypto').createHash('sha256').update(png).digest('hex'))
