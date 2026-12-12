// Imported dynamically, as the first module, so no registry loads beforehand.
const { parseMermaid } = await import('../../../parser.ts')
const flowchart = parseMermaid('flowchart LR\n  A --> B')
const state = parseMermaid('stateDiagram-v2\n  [*] --> Ready')
if (flowchart.direction !== 'LR' || state.direction !== 'TD') process.exit(1)
