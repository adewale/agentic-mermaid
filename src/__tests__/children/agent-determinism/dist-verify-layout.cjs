// @ts-check
// Plain Node, against the built package. argv: dist/agent.js path, source.
/** @type {typeof import('../../../agent/index.ts')} */
const { verifyMermaid } = require(String(process.argv[2]))
process.stdout.write(JSON.stringify(verifyMermaid(String(process.argv[3])).layout))
