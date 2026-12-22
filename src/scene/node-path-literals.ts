import type { Geometry } from './ir.ts'

/** Closed original node templates. These functions only write their fixed
 * literals and already-computed operands; they admit no path command stream.
 * The same events supply required SVG bytes and scalar-string work reads. */
export type NodePathLiteralWrite = (part: string, kind: 'command' | 'number' | 'separator') => void
export type NodePathNumber = (value: number) => string
/** Preserve template interpolation for the original raw source branch. */
export const rawNodePathNumber: NodePathNumber = value => `${value}`
export function collectNodePathLiteral(program: (write: NodePathLiteralWrite) => void): string {
  let result = ''
  program(part => { result += part })
  return result
}
function command(write: NodePathLiteralWrite, value: 'M' | 'H' | 'V' | 'L' | 'Q' | 'C' | 'A' | 'Z'): void { write(value, 'command') }
function number(write: NodePathLiteralWrite, format: NodePathNumber, value: number): void { write(format(value), 'number') }
function space(write: NodePathLiteralWrite): void { write(' ', 'separator') }
function point(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number): void { number(write, format, x); space(write); number(write, format, y) }
function move(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number): void { command(write, 'M'); point(write, format, x, y) }
function horizontal(write: NodePathLiteralWrite, format: NodePathNumber, x: number): void { command(write, 'H'); number(write, format, x) }
function vertical(write: NodePathLiteralWrite, format: NodePathNumber, y: number): void { command(write, 'V'); number(write, format, y) }
function quadratic(write: NodePathLiteralWrite, format: NodePathNumber, cx: number, cy: number, x: number, y: number): void { command(write, 'Q'); point(write, format, cx, cy); space(write); point(write, format, x, y) }
function cubic(write: NodePathLiteralWrite, format: NodePathNumber, ax: number, ay: number, bx: number, by: number, x: number, y: number): void { command(write, 'C'); point(write, format, ax, ay); space(write); point(write, format, bx, by); space(write); point(write, format, x, y) }

export function documentPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, topRightX: number, shoulderY: number, firstX: number, firstY: number,
  middleX: number, middleY: number, secondX: number, secondY: number, leftX: number, leftY: number,
): void {
  move(write, format, x, y); horizontal(write, format, topRightX); vertical(write, format, shoulderY)
  quadratic(write, format, firstX, firstY, middleX, middleY); quadratic(write, format, secondX, secondY, leftX, leftY); command(write, 'Z')
}
export function documentRulePathLiteral(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number, right: number): void {
  move(write, format, x, y); horizontal(write, format, right)
}
export function taggedDocumentPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, right: number, shoulderY: number, firstX: number, firstY: number,
  middleX: number, middleY: number, secondX: number, secondY: number, leftX: number, leftY: number,
  tagX: number, tagY: number,
): void {
  move(write, format, x, y); horizontal(write, format, right); vertical(write, format, shoulderY)
  quadratic(write, format, firstX, firstY, middleX, middleY); quadratic(write, format, secondX, secondY, leftX, leftY)
  vertical(write, format, tagY); command(write, 'Z'); move(write, format, tagX, tagY); command(write, 'L'); point(write, format, x, y)
}
export function flagPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, firstX: number, firstY: number, middleX: number, middleY: number,
  secondX: number, secondY: number, rightX: number, rightY: number, bottomY: number,
  thirdX: number, thirdY: number, lowerX: number, lowerY: number,
  fourthX: number, fourthY: number, leftX: number, leftY: number,
): void {
  move(write, format, x, y); quadratic(write, format, firstX, firstY, middleX, middleY)
  quadratic(write, format, secondX, secondY, rightX, rightY); vertical(write, format, bottomY)
  quadratic(write, format, thirdX, thirdY, lowerX, lowerY); quadratic(write, format, fourthX, fourthY, leftX, leftY); command(write, 'Z')
}
export function storedDataPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, right: number, firstX: number, firstY: number, bottomX: number, bottomY: number,
  leftX: number, secondX: number, secondY: number,
): void {
  move(write, format, x, y); horizontal(write, format, right); quadratic(write, format, firstX, firstY, bottomX, bottomY)
  horizontal(write, format, leftX); quadratic(write, format, secondX, secondY, x, y); command(write, 'Z')
}
export function cloudPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, ax: number, ay: number, bx: number, by: number, oneX: number, oneY: number,
  cx: number, cy: number, dx: number, dy: number, twoX: number, twoY: number,
  ex: number, ey: number, fx: number, fy: number, threeX: number, threeY: number,
  gx: number, gy: number, hx: number, hy: number, fourX: number, fourY: number,
): void {
  move(write, format, x, y); cubic(write, format, ax, ay, bx, by, oneX, oneY); cubic(write, format, cx, cy, dx, dy, twoX, twoY)
  cubic(write, format, ex, ey, fx, fy, threeX, threeY); cubic(write, format, gx, gy, hx, hy, fourX, fourY); command(write, 'Z')
}
/** The exact one-brace template; the two-brace source calls it twice. */
export function bracePathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x: number, y: number, ax: number, ay: number, bx: number, by: number, middleX: number, middleY: number,
  cx: number, cy: number, dx: number, dy: number, endX: number, endY: number,
): void {
  move(write, format, x, y); cubic(write, format, ax, ay, bx, by, middleX, middleY); cubic(write, format, cx, cy, dx, dy, endX, endY)
}
export function delayPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  radius: number, x: number, y: number, capX: number, bottomX: number, bottomY: number, leftX: number,
): void {
  // The existing typed writer spells this repeated radius once. Fixed flags
  // remain literal numbers and never pass through a caller's formatter.
  const r = format(radius)
  move(write, format, x, y); horizontal(write, format, capX); command(write, 'A')
  write(r, 'number'); space(write); write(r, 'number'); space(write)
  write('0', 'number'); space(write); write('0', 'number'); space(write); write('1', 'number'); space(write)
  point(write, format, bottomX, bottomY); horizontal(write, format, leftX); command(write, 'Z')
}
export function textPathLiteral(write: NodePathLiteralWrite, format: NodePathNumber, x: number, y: number): void { move(write, format, x, y) }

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

/** Original path geometry fields, shared by required source materialization
 * and owned scalar-string slots. This visitor grants no path admission. */
export function visitPathGeometryFields<D>(d: D, write: (key: 'kind' | 'd', value: 'path' | D) => void): void {
  write('kind', 'path'); write('d', d)
}
type PathGeometry = Extract<Geometry, { kind: 'path' }>
export function pathGeometry(d: string): PathGeometry {
  const geometry = {} as PathGeometry
  visitPathGeometryFields(d, (key, value) => Object.defineProperty(geometry, key, { value, enumerable: true, configurable: true, writable: true }))
  return geometry
}
/** The actual three-sheet source roster, never an inferred child partition. */
export function visitDocumentStackGeometryFields<C>(children: readonly [C, C, C], write: (key: 'kind' | 'children', value: 'compound' | readonly [C, C, C]) => void): void {
  write('kind', 'compound'); write('children', children)
}
export function documentStackGeometry(children: [PathGeometry, PathGeometry, PathGeometry]): Extract<Geometry, { kind: 'compound' }> {
  const geometry = {} as Extract<Geometry, { kind: 'compound' }>
  visitDocumentStackGeometryFields(children, (key, value) => Object.defineProperty(geometry, key, { value, enumerable: true, configurable: true, writable: true }))
  return geometry
}

/** The existing image placeholder's five-point landscape spelling. */
export function imageLandscapePathLiteral(write: NodePathLiteralWrite, format: NodePathNumber,
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number,
): void {
  move(write, format, x0, y0)
  command(write, 'L'); point(write, format, x1, y1)
  command(write, 'L'); point(write, format, x2, y2)
  command(write, 'L'); point(write, format, x3, y3)
  command(write, 'L'); point(write, format, x4, y4)
}
