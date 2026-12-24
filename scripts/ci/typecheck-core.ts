#!/usr/bin/env bun
/**
 * `tsc --noEmit -p tsconfig.json`, plus one rule TypeScript has no option for:
 * a value that may be a numeric handle is never read for truth, because
 * handle 0 is valid. `if (conflict)` on `Edge | null` drops edge 0.
 *
 * The rule flags a boolean context whose operand is
 * - a type parameter that a number could fill (`Edge`, but not
 *   `Edge extends object`), or
 * - a union of a number and an object, which no width or count is.
 * Compare with null or undefined instead. It reads the program already
 * checked here, so it costs seconds, not a second type check. A handle typed
 * as plain `number | undefined` looks like a width, and is not flagged.
 */
import { dirname, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dir, '../..')
const config = resolve(root, 'tsconfig.json')
const host: ts.FormatDiagnosticsHost = { getCanonicalFileName: name => name, getCurrentDirectory: () => root, getNewLine: () => '\n' }
const { TypeFlags, SyntaxKind } = ts

const PREDICATE_METHODS = new Set(['filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex'])

function handleTruthiness(program: ts.Program): ts.Diagnostic[] {
  const checker = program.getTypeChecker(), found = new Map<ts.Node, ts.Diagnostic>()
  const parts = (type: ts.Type): readonly ts.Type[] => type.isUnion() ? type.types : [type]
  const isNumber = (type: ts.Type): boolean => !!(type.flags & TypeFlags.NumberLike) || type.isIntersection() && type.types.some(isNumber)
  const isObject = (type: ts.Type): boolean => !!(type.flags & (TypeFlags.Object | TypeFlags.NonPrimitive)) || type.isIntersection() && !isNumber(type) && type.types.some(isObject)
  const isOpen = (type: ts.Type): boolean => {
    if (!(type.flags & TypeFlags.TypeParameter)) return false
    const constraint = checker.getBaseConstraintOfType(type)
    return !constraint || !!(constraint.flags & (TypeFlags.Unknown | TypeFlags.Any)) || parts(constraint).some(isNumber)
  }
  const mayBeHandle = (type: ts.Type): boolean => {
    const members = parts(type)
    return members.some(isOpen) || members.some(isNumber) && members.some(isObject)
  }

  function scan(file: ts.SourceFile): void {
    const check = (node: ts.Node, type: ts.Type | undefined): void => {
      if (!type || !mayBeHandle(type)) return
      const start = node.getStart(file)
      found.set(node, { category: ts.DiagnosticCategory.Error, code: 0, source: 'handle-truthiness', file, start, length: node.getEnd() - start,
        messageText: `'${checker.typeToString(type)}' may be the handle 0, which is false here. Compare with null or undefined.` })
    }
    // The left side of && and || is visited as its own boolean context.
    const condition = (node: ts.Expression): void => {
      if (ts.isParenthesizedExpression(node)) return condition(node.expression)
      if (ts.isBinaryExpression(node) && (node.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === SyntaxKind.BarBarToken)) return condition(node.right)
      check(node, checker.getTypeAtLocation(node))
    }
    const visit = (node: ts.Node): void => {
      if (ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) condition(node.expression)
      else if (ts.isForStatement(node)) { if (node.condition) condition(node.condition) }
      else if (ts.isConditionalExpression(node)) condition(node.condition)
      else if (ts.isPrefixUnaryExpression(node)) { if (node.operator === SyntaxKind.ExclamationToken) condition(node.operand) }
      else if (ts.isBinaryExpression(node)) {
        switch (node.operatorToken.kind) {
          case SyntaxKind.AmpersandAmpersandToken: case SyntaxKind.BarBarToken:
          case SyntaxKind.AmpersandAmpersandEqualsToken: case SyntaxKind.BarBarEqualsToken: condition(node.left)
        }
      } else if (ts.isCallExpression(node) && node.arguments[0]) {
        const callee = node.expression, [argument] = node.arguments
        if (ts.isIdentifier(callee) && callee.text === 'Boolean') condition(argument)
        else if (ts.isPropertyAccessExpression(callee) && PREDICATE_METHODS.has(callee.name.text)) {
          if (ts.isIdentifier(argument) && argument.text === 'Boolean') check(node, checker.getIndexTypeOfType(checker.getTypeAtLocation(callee.expression), ts.IndexKind.Number))
          else for (const signature of checker.getTypeAtLocation(argument).getCallSignatures()) check(argument, signature.getReturnType())
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }

  const source = `${resolve(root, 'src')}/`
  for (const file of program.getSourceFiles()) {
    if (file.fileName.startsWith(source) && !file.isDeclarationFile && !file.fileName.includes('/__tests__/')) scan(file)
  }
  return [...found.values()]
}

const { config: raw, error } = ts.readConfigFile(config, ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(raw, ts.sys, dirname(config), { noEmit: true }, config)
const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, configFileParsingDiagnostics: [...(error ? [error] : []), ...parsed.errors] })
const diagnostics = ts.sortAndDeduplicateDiagnostics([...ts.getPreEmitDiagnostics(program), ...handleTruthiness(program)])
if (diagnostics.length) {
  process.stdout.write(process.stdout.isTTY ? ts.formatDiagnosticsWithColorAndContext(diagnostics, host) : ts.formatDiagnostics(diagnostics, host))
  process.exit(2) // as tsc does
}
