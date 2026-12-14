// @ts-check
// Plain Node, against the built package. argv: dist/agent.js path, source.
/** @type {typeof import('../../../agent/index.ts')} */
const m = require(String(process.argv[2]));
const ascii = m.renderMermaidASCII(String(process.argv[3]));
process.stdout.write(require('node:crypto').createHash('sha256').update(ascii).digest('hex'))
