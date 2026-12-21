import type { DocumentNodePathProgram, SemanticNodePathProgram } from '../../shape-outline.ts'
import type { Point } from '../../types.ts'

/** Projection of the closed source templates, not an admitted command stream.
 * Vertices and controls keep separate callbacks and ownership/role checks. */
export function mapSemanticPathProgram<P, Q>(program: DocumentNodePathProgram<P>, vertex: (point: P) => Q, control: (point: P) => Q, scalar?: (value: number) => number): DocumentNodePathProgram<Q>
export function mapSemanticPathProgram<P, Q>(program: SemanticNodePathProgram<P>, vertex: (point: P) => Q, control: (point: P) => Q, scalar?: (value: number) => number): SemanticNodePathProgram<Q>
export function mapSemanticPathProgram<P, Q>(program: SemanticNodePathProgram<P>, vertex: (point: P) => Q, control: (point: P) => Q, scalar: (value: number) => number = value => value): SemanticNodePathProgram<Q> {
  const doc = (value: DocumentNodePathProgram<P>): DocumentNodePathProgram<Q> => Object.freeze({ kind: 'document-path', start: vertex(value.start), topRight: vertex(value.topRight), rightShoulder: vertex(value.rightShoulder), firstControl: control(value.firstControl), middle: vertex(value.middle), secondControl: control(value.secondControl), leftShoulder: vertex(value.leftShoulder) })
  switch (program.kind) {
    case 'document-path': return doc(program)
    case 'lined-document-path': return Object.freeze({ kind: 'lined-document-path', sheet: doc(program.sheet), ruleStart: vertex(program.ruleStart), ruleEnd: vertex(program.ruleEnd) })
    case 'text-path': return Object.freeze({ kind: 'text-path', at: vertex(program.at) })
    case 'tagged-document-path': {
      if (program.vertices.length !== 6 || program.controls.length !== 2) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2]), vertex(program.vertices[3]), vertex(program.vertices[4]), vertex(program.vertices[5])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1])] as const) })
    }
    case 'flag-path': {
      if (program.vertices.length !== 6 || program.controls.length !== 4) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2]), vertex(program.vertices[3]), vertex(program.vertices[4]), vertex(program.vertices[5])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1]), control(program.controls[2]), control(program.controls[3])] as const) })
    }
    case 'stored-data-path': {
      if (program.vertices.length !== 4 || program.controls.length !== 2) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2]), vertex(program.vertices[3])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1])] as const) })
    }
    case 'cloud-path': {
      if (program.vertices.length !== 5 || program.controls.length !== 8) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2]), vertex(program.vertices[3]), vertex(program.vertices[4])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1]), control(program.controls[2]), control(program.controls[3]), control(program.controls[4]), control(program.controls[5]), control(program.controls[6]), control(program.controls[7])] as const) })
    }
    case 'brace-path': {
      if (program.vertices.length !== 3 || program.controls.length !== 4) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1]), control(program.controls[2]), control(program.controls[3])] as const) })
    }
    case 'brace-right-path': {
      if (program.vertices.length !== 3 || program.controls.length !== 4) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1]), control(program.controls[2]), control(program.controls[3])] as const) })
    }
    case 'braces-path': {
      if (program.vertices.length !== 6 || program.controls.length !== 8) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2]), vertex(program.vertices[3]), vertex(program.vertices[4]), vertex(program.vertices[5])] as const), controls: Object.freeze([control(program.controls[0]), control(program.controls[1]), control(program.controls[2]), control(program.controls[3]), control(program.controls[4]), control(program.controls[5]), control(program.controls[6]), control(program.controls[7])] as const) })
    }
    case 'delay-path': {
      if (program.vertices.length !== 4) throw new TypeError('Invalid fixed semantic path tuple')
      return Object.freeze({ kind: program.kind, vertices: Object.freeze([vertex(program.vertices[0]), vertex(program.vertices[1]), vertex(program.vertices[2]), vertex(program.vertices[3])] as const), radius: scalar(program.radius) })
    }
    default: throw new TypeError('Unsupported semantic path source program')
  }
}

/** The old fixed M/H/V/L/Q/C/A/Z spellings; only this consumer writes d.
 * String is useful for raw source-boundary differential evidence; the actual
 * writer supplies its legitimate SVG number formatter. */
export function semanticPathData(program: SemanticNodePathProgram<Readonly<Point>>, number: (value: number) => string = String): string {
  const at = (point: Readonly<Point>): string => `${number(point.x)} ${number(point.y)}`
  const doc = (p: DocumentNodePathProgram<Readonly<Point>>): string => `M${at(p.start)}H${number(p.topRight.x)}V${number(p.rightShoulder.y)}Q${at(p.firstControl)} ${at(p.middle)}Q${at(p.secondControl)} ${at(p.leftShoulder)}Z`
  switch (program.kind) {
    case 'document-path': return doc(program)
    case 'lined-document-path': return `${doc(program.sheet)}M${at(program.ruleStart)}H${number(program.ruleEnd.x)}`
    case 'text-path': return `M${at(program.at)}`
    case 'tagged-document-path': {
      const [start, top, shoulder, middle, left, tag] = program.vertices, [first, second] = program.controls
      return `M${at(start)}H${number(top.x)}V${number(shoulder.y)}Q${at(first)} ${at(middle)}Q${at(second)} ${at(left)}V${number(tag.y)}ZM${at(tag)}L${at(start)}`
    }
    case 'flag-path': {
      const [start, middle, right, bottom, lower, left] = program.vertices, [first, second, third, fourth] = program.controls
      return `M${at(start)}Q${at(first)} ${at(middle)}Q${at(second)} ${at(right)}V${number(bottom.y)}Q${at(third)} ${at(lower)}Q${at(fourth)} ${at(left)}Z`
    }
    case 'stored-data-path': {
      const [start, top, bottom, left] = program.vertices, [first, second] = program.controls
      return `M${at(start)}H${number(top.x)}Q${at(first)} ${at(bottom)}H${number(left.x)}Q${at(second)} ${at(start)}Z`
    }
    case 'cloud-path': {
      const [start, one, two, three, four] = program.vertices, [a, b, c, d, e, f, g, h] = program.controls
      return `M${at(start)}C${at(a)} ${at(b)} ${at(one)}C${at(c)} ${at(d)} ${at(two)}C${at(e)} ${at(f)} ${at(three)}C${at(g)} ${at(h)} ${at(four)}Z`
    }
    case 'brace-path': case 'brace-right-path': {
      const [start, middle, end] = program.vertices, [a, b, c, d] = program.controls
      return `M${at(start)}C${at(a)} ${at(b)} ${at(middle)}C${at(c)} ${at(d)} ${at(end)}`
    }
    case 'braces-path': {
      const [start, middle, end, right, rmid, rend] = program.vertices, [a, b, c, d, e, f, g, h] = program.controls
      return `M${at(start)}C${at(a)} ${at(b)} ${at(middle)}C${at(c)} ${at(d)} ${at(end)}M${at(right)}C${at(e)} ${at(f)} ${at(rmid)}C${at(g)} ${at(h)} ${at(rend)}`
    }
    case 'delay-path': {
      const [start, top, bottom, left] = program.vertices, radius = number(program.radius)
      return `M${at(start)}H${number(top.x)}A${radius} ${radius} 0 0 1 ${at(bottom)}H${number(left.x)}Z`
    }
  }
}
