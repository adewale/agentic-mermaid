// argv: the diagram source. The caller turns Scene assertions off.
import { renderMermaidSVG } from '../../../index.ts'
process.stdout.write(renderMermaidSVG(process.argv[2]!))
