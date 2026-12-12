import { renderMermaidASCII } from '../../../index.ts'

// argv: the diagram source to render.
process.stdout.write(renderMermaidASCII(process.argv[2]!, { colorMode: 'none' }))
