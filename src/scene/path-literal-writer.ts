// Path literal events shared by the fixed node, header and lane templates,
// and the header band templates that both graph nodes and header bands use.
// Each template writes its literals and computed operands through one sink, so
// the same events supply SVG bytes and scalar-string work reads.
export type NodePathLiteralWrite = (part: string, kind: 'command' | 'number' | 'separator') => void
export type NodePathNumber = (value: number) => string
/** Preserve template interpolation for the original raw source branch. */
export const rawNodePathNumber: NodePathNumber = value => `${value}`
export function collectNodePathLiteral(program: (write: NodePathLiteralWrite) => void): string {
  let result = ''
  program(part => { result += part })
  return result
}
export function command(write: NodePathLiteralWrite, value: 'M' | 'H' | 'V' | 'L' | 'Q' | 'C' | 'A' | 'Z'): void { write(value, 'command') }
export function number(write: NodePathLiteralWrite, format: NodePathNumber, value: number): void { write(format(value), 'number') }
export function space(write: NodePathLiteralWrite): void { write(' ', 'separator') }
export function point(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number): void { number(write, format, x); space(write); number(write, format, y) }
export function move(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number): void { command(write, 'M'); point(write, format, x, y) }
export function horizontal(write: NodePathLiteralWrite, format: NodePathNumber, x: number): void { command(write, 'H'); number(write, format, x) }
export function vertical(write: NodePathLiteralWrite, format: NodePathNumber, y: number): void { command(write, 'V'); number(write, format, y) }
export function quadratic(write: NodePathLiteralWrite, format: NodePathNumber, cx: number, cy: number, x: number, y: number): void { command(write, 'Q'); point(write, format, cx, cy); space(write); point(write, format, x, y) }
export function cubic(write: NodePathLiteralWrite, format: NodePathNumber, ax: number, ay: number, bx: number, by: number, x: number, y: number): void { command(write, 'C'); point(write, format, ax, ay); space(write); point(write, format, bx, by); space(write); point(write, format, x, y) }

/** The existing top-header band has comma-separated point operands and a
 * space between commands; this spelling is distinct from semantic nodes. */
function commaPoint(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number): void { number(write, format, x); write(',', 'separator'); number(write, format, y) }
function headerArc(write: NodePathLiteralWrite, format: NodePathNumber, radius: string, x: number, y: number): void {
  command(write, 'A'); write(radius, 'number'); write(',', 'separator'); write(radius, 'number'); space(write)
  write('0', 'number'); space(write); write('0', 'number'); space(write); write('1', 'number'); space(write); commaPoint(write, format, x, y)
}
export function squareHeaderPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number, right: number, bottom: number): void {
  command(write, 'M'); commaPoint(write, format, x, y); space(write); horizontal(write, format, right)
  space(write); vertical(write, format, bottom); space(write); horizontal(write, format, x); space(write); command(write, 'Z')
}
export function roundedHeaderPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, right: number, bottom: number, radius: number, topStart: number, topEnd: number, shoulderY: number,
): void {
  const r = format(radius)
  command(write, 'M'); commaPoint(write, format, topStart, y); space(write); horizontal(write, format, topEnd)
  space(write); headerArc(write, format, r, right, shoulderY); space(write); vertical(write, format, bottom)
  space(write); horizontal(write, format, x); space(write); vertical(write, format, shoulderY)
  space(write); headerArc(write, format, r, topStart, y); space(write); command(write, 'Z')
}
