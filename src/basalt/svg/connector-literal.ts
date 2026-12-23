import type { NodePathLiteralWrite } from '../../scene/path-literal-writer.ts'

/** The existing graph connector writer's two closed source programs. Operand
 * references stay in the actual operation; this driver retains no geometry. */
export interface GraphConnectorPathLiteral {
  readonly syntax: 'rounded' | 'cubic'
  readonly start: number
  readonly commands: readonly (
    | Readonly<{ kind: 'line'; end: number }>
    | Readonly<{ kind: 'quadratic'; control: number; end: number }>
    | Readonly<{ kind: 'cubic'; control1: number; control2: number; end: number }>
  )[]
}
export function visitGraphConnectorPathLiteral(path: GraphConnectorPathLiteral, point: (reference: number, delimiter: ',' | ' ') => void, write: NodePathLiteralWrite): void {
  write('M', 'command')
  if (path.syntax === 'cubic') write(' ', 'separator')
  point(path.start, path.syntax === 'cubic' ? ' ' : ',')
  for (const command of path.commands) {
    write(' ', 'separator')
    if (command.kind === 'line') { write('L', 'command'); point(command.end, ',') }
    else if (command.kind === 'quadratic') { write('Q', 'command'); point(command.control, ','); write(' ', 'separator'); point(command.end, ',') }
    else { write('C', 'command'); write(' ', 'separator'); point(command.control1, ' '); write(', ', 'separator'); point(command.control2, ' '); write(', ', 'separator'); point(command.end, ' ') }
  }
}
