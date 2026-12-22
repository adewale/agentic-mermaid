import { collectNodePathLiteral, documentPathLiteral, documentRulePathLiteral, taggedDocumentPathLiteral, flagPathLiteral, storedDataPathLiteral, cloudPathLiteral, bracePathLiteral, delayPathLiteral, textPathLiteral, type NodePathLiteralWrite } from '../../scene/node-path-literals.ts'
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
/** Visit required bytes and numeric/literal tokens together. No path data is
 * parsed or replayed; the closed source family selects the original program. */
export function visitSemanticPathData(program: SemanticNodePathProgram<Readonly<Point>>, number: (value: number) => string, write: NodePathLiteralWrite): void {
  visitSemanticPathRefs(program, point => point, number, write)
}
/** Read each actual operand ref only for its source literal call. No mapped
 * point program is retained for certification or accounting. */
export function visitSemanticPathRefs<P>(program: SemanticNodePathProgram<P>, read: (reference: P) => Readonly<Point>, number: (value: number) => string, write: NodePathLiteralWrite): void {
  const doc = (p: DocumentNodePathProgram<P>) => {
    const start = read(p.start), top = read(p.topRight), shoulder = read(p.rightShoulder), first = read(p.firstControl), middle = read(p.middle), second = read(p.secondControl), left = read(p.leftShoulder)
    documentPathLiteral(write, number, start.x, start.y, top.x, shoulder.y, first.x, first.y, middle.x, middle.y, second.x, second.y, left.x, left.y)
  }
  switch (program.kind) {
    case 'document-path': doc(program); return
    case 'lined-document-path': { doc(program.sheet); const start = read(program.ruleStart), end = read(program.ruleEnd); documentRulePathLiteral(write, number, start.x, start.y, end.x); return }
    case 'text-path': { const at = read(program.at); textPathLiteral(write, number, at.x, at.y); return }
    case 'tagged-document-path': {
      const start = read(program.vertices[0]), top = read(program.vertices[1]), shoulder = read(program.vertices[2]), middle = read(program.vertices[3]), left = read(program.vertices[4]), tag = read(program.vertices[5]), first = read(program.controls[0]), second = read(program.controls[1])
      taggedDocumentPathLiteral(write, number, start.x, start.y, top.x, shoulder.y, first.x, first.y, middle.x, middle.y, second.x, second.y, left.x, left.y, tag.x, tag.y); return
    }
    case 'flag-path': {
      const start = read(program.vertices[0]), middle = read(program.vertices[1]), right = read(program.vertices[2]), bottom = read(program.vertices[3]), lower = read(program.vertices[4]), left = read(program.vertices[5]), first = read(program.controls[0]), second = read(program.controls[1]), third = read(program.controls[2]), fourth = read(program.controls[3])
      flagPathLiteral(write, number, start.x, start.y, first.x, first.y, middle.x, middle.y, second.x, second.y, right.x, right.y, bottom.y, third.x, third.y, lower.x, lower.y, fourth.x, fourth.y, left.x, left.y); return
    }
    case 'stored-data-path': {
      const start = read(program.vertices[0]), top = read(program.vertices[1]), bottom = read(program.vertices[2]), left = read(program.vertices[3]), first = read(program.controls[0]), second = read(program.controls[1])
      storedDataPathLiteral(write, number, start.x, start.y, top.x, first.x, first.y, bottom.x, bottom.y, left.x, second.x, second.y); return
    }
    case 'cloud-path': {
      const start = read(program.vertices[0]), one = read(program.vertices[1]), two = read(program.vertices[2]), three = read(program.vertices[3]), four = read(program.vertices[4]), a = read(program.controls[0]), b = read(program.controls[1]), c = read(program.controls[2]), d = read(program.controls[3]), e = read(program.controls[4]), f = read(program.controls[5]), g = read(program.controls[6]), h = read(program.controls[7])
      cloudPathLiteral(write, number, start.x, start.y, a.x, a.y, b.x, b.y, one.x, one.y, c.x, c.y, d.x, d.y, two.x, two.y, e.x, e.y, f.x, f.y, three.x, three.y, g.x, g.y, h.x, h.y, four.x, four.y); return
    }
    case 'brace-path': case 'brace-right-path': {
      const start = read(program.vertices[0]), middle = read(program.vertices[1]), end = read(program.vertices[2]), a = read(program.controls[0]), b = read(program.controls[1]), c = read(program.controls[2]), d = read(program.controls[3])
      bracePathLiteral(write, number, start.x, start.y, a.x, a.y, b.x, b.y, middle.x, middle.y, c.x, c.y, d.x, d.y, end.x, end.y); return
    }
    case 'braces-path': {
      const start = read(program.vertices[0]), middle = read(program.vertices[1]), end = read(program.vertices[2]), right = read(program.vertices[3]), rmid = read(program.vertices[4]), rend = read(program.vertices[5]), a = read(program.controls[0]), b = read(program.controls[1]), c = read(program.controls[2]), d = read(program.controls[3]), e = read(program.controls[4]), f = read(program.controls[5]), g = read(program.controls[6]), h = read(program.controls[7])
      bracePathLiteral(write, number, start.x, start.y, a.x, a.y, b.x, b.y, middle.x, middle.y, c.x, c.y, d.x, d.y, end.x, end.y)
      bracePathLiteral(write, number, right.x, right.y, e.x, e.y, f.x, f.y, rmid.x, rmid.y, g.x, g.y, h.x, h.y, rend.x, rend.y); return
    }
    case 'delay-path': {
      const start = read(program.vertices[0]), top = read(program.vertices[1]), bottom = read(program.vertices[2]), left = read(program.vertices[3])
      delayPathLiteral(write, number, program.radius, start.x, start.y, top.x, bottom.x, bottom.y, left.x); return
    }
  }
}
export function semanticPathData(program: SemanticNodePathProgram<Readonly<Point>>, number: (value: number) => string = String): string {
  return collectNodePathLiteral(write => visitSemanticPathData(program, number, write))
}
