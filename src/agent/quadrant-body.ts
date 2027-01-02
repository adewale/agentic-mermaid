// ============================================================================
// Quadrant structured body (promotes quadrant from opaque-only fallback
// semantics to structured mutation, following the journey/xychart/architecture
// pilots).
//
// Modeled grammar (mirrors the legacy renderer parser, src/quadrant/parser.ts):
//   quadrantChart
//   title <text>
//   x-axis <near> [--> <far>]
//   y-axis <near> [--> <far>]
//   quadrant-1..quadrant-4 <label>
//   <Label>[:::class]: [x, y] [styles]   x,y in [0,1]; a repeated label is
//                                        another point, addressed as Label#2, …
//   classDef <class> <styles>
//
// Per-point styling (upstream mermaid#5173) is STRUCTURED content: `:::`
// classes, direct radius/color/stroke styles, and classDef tables parse into
// typed fields, survive every mutation op, and serialize canonically. The
// style grammar is shared with the renderer parser via
// src/quadrant/point-style.ts, so the two surfaces cannot drift.
//
// Mermaid quadrant numbering (reused from the renderer, src/quadrant/types.ts):
//   1 = top-right, 2 = top-left, 3 = bottom-left, 4 = bottom-right.
// Stored as a 0-based 4-tuple where index `n-1` holds quadrant-`n`.
//
// Structured-or-opaque: any other non-blank, non-comment family line
// (malformed style metadata or unmodeled syntax) returns null. Universal
// accTitle/accDescr directives are consumed and preserved by the source
// envelope before this grammar runs.
// Unmodeled family syntax falls back to a lossless opaque body. The serializer re-emits a
// canonical form the legacy parser re-parses identically (differential-tested).
// The legacy renderer ERRORS LOUDLY on malformed lines / out-of-range coords;
// a malformed line falls back to opaque (preserved verbatim) and still surfaces
// the loud render-time error, while a coordinate that is not a number in [0, 1]
// is a parse failure of a modeled statement (Mermaid rejects it too).
// ============================================================================

import { characterReferences, writeReferenceText } from '../shared/character-references.ts'
import { MIDLINE_ACCESSIBILITY_MESSAGE, midlineAccessibilityWords } from '../shared/accessibility-colon.ts'
import { unknownOpMessage } from './mutation-ops.ts'
import type {
  QuadrantBody, QuadrantAxis, QuadrantMutationOp, QuadrantPointStyle,
  MutationError, Result, LayoutWarning, VerifyOptions,
} from './types.ts'
import { ok, err } from './types.ts'
import { labelOverflowCollector, setOptionalField } from './body-utils.ts'
import { appendReadAccessibilityLines } from './accessibility-envelope.ts'
import { isValidPointClassName, renderPointStyleEntries } from '../quadrant/point-style.ts'
import { parseQuadrantChart, QuadrantCoordinateError, quadrantPointIds, quadrantStatementEnds, quadrantTextSource, quadrantTextWritable } from '../quadrant/parser.ts'
import { statementText } from '../shared/trailing-comment.ts'
import { mermaidNumber } from '../shared/mermaid-number.ts'
import { parseAccessibilityDirective } from '../shared/accessibility-directives.ts'

function isCoord(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1
}

/** Preserve authored styles, but admit only values with an exact 12.2 spelling. */
function portableStyleProblem(style: QuadrantPointStyle | undefined): string | undefined {
  if (!style) return
  if (style.radius !== undefined && (!Number.isSafeInteger(style.radius) || style.radius < 0)) return 'radius requires a non-negative integer'
  for (const [name, value] of [['color', style.color], ['stroke-color', style.strokeColor]] as const) {
    if (value !== undefined && !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) return `${name} requires a three- or six-digit hexadecimal color`
  }
  if (style.strokeWidth !== undefined && (!/^\d+(?:\.\d+)?(?:px)?$/.test(style.strokeWidth) || !Number.isSafeInteger(Number(style.strokeWidth.replace(/px$/, ''))))) {
    return 'stroke-width requires a non-negative integer pixel width'
  }
  if (style.extra?.length) return `style property ${JSON.stringify(style.extra[0]!.split(':')[0])} is not supported`
}

function canonicalStyle(style: QuadrantPointStyle): QuadrantPointStyle {
  return { ...style, ...(style.strokeWidth === undefined ? {} : { strokeWidth: `${Number(style.strokeWidth.replace(/px$/, ''))}px` }) }
}

type QuadrantContent = Pick<QuadrantBody, 'xAxis' | 'yAxis' | 'quadrants' | 'points' | 'classDefs'>

function quadrantWriteProblems(body: QuadrantContent): Array<{ syntax: string; message: string }> {
  const problems: Array<{ syntax: string; message: string }> = []
  const text = (value: string | undefined, subject: string) => {
    if (value !== undefined && !quadrantTextWritable(value)) problems.push({ syntax: 'quadrant_text', message: `${subject} ${JSON.stringify(value)} has no supported lossless Mermaid text spelling` })
  }
  const style = (value: QuadrantPointStyle | undefined, subject: string) => {
    const problem = portableStyleProblem(value)
    if (problem) problems.push({ syntax: value?.extra?.length ? 'quadrant_style_property' : 'quadrant_style_value', message: `${subject}: ${problem}` })
  }
  const className = (name: string | undefined, definition: boolean) => {
    if (name === undefined) return
    // Definitions use ordinary text tokens (no underscores or keywords),
    // whereas ::: enters a word-only lexer state (keywords are ordinary IDs).
    // Neither position accepts quotes; entities change the stored identity.
    const portable = isValidPointClassName(name) && (definition
      ? !name.includes('_') && quadrantTextSource(name) === name
      : !name.includes('-'))
    if (!portable) problems.push({ syntax: 'quadrant_class_name', message: `Quadrant class ${definition ? 'definition' : 'reference'} ${JSON.stringify(name)} has no supported lossless Mermaid spelling` })
  }
  text(body.xAxis?.near, 'Quadrant x-axis near label')
  text(body.xAxis?.far, 'Quadrant x-axis far label')
  text(body.yAxis?.near, 'Quadrant y-axis near label')
  text(body.yAxis?.far, 'Quadrant y-axis far label')
  for (const [index, value] of body.quadrants.entries()) if (value != null) text(value, `Quadrant quadrant-${index + 1} label`)
  for (const point of body.points) {
    text(point.label, 'Quadrant point label')
    className(point.className, false)
    style(point.style, `Quadrant point ${JSON.stringify(point.label)}`)
  }
  for (const [name, value] of Object.entries(body.classDefs ?? {})) {
    className(name, true)
    style(value, `Quadrant classDef ${JSON.stringify(name)}`)
  }
  return problems
}

// ---- Parser -----------------------------------------------------------------

/**
 * Parse quadrant body lines (header excluded). Returns a structured body only
 * if EVERY non-blank, non-comment line is a modeled title / axis / quadrant /
 * point directive with in-range coordinates. A repeated point label is another
 * point (Mermaid draws both); typed edits address it by its quadrantPointIds id.
 * A coordinate outside [0, 1] throws QuadrantCoordinateError: the statement is
 * modeled, so that source does not parse. Otherwise returns null (opaque fallback). Unlike pie/xychart, an empty
 * quadrant chart (header only) still renders, so there is no minimum-content
 * floor.
 */
export function parseQuadrantBody(lines: string[]): QuadrantBody | null {
  try {
    const parsed = parseQuadrantChart(['quadrantChart', ...lines])
    if (parsed.unusableClassDef || quadrantWriteProblems(parsed).length > 0) return null
    const body: QuadrantBody = {
      kind: 'quadrant',
      ...(parsed.title === undefined ? {} : { title: parsed.title }),
      ...(parsed.xAxis === undefined ? {} : { xAxis: { ...parsed.xAxis } }),
      ...(parsed.yAxis === undefined ? {} : { yAxis: { ...parsed.yAxis } }),
      quadrants: [...parsed.quadrants],
      points: parsed.points.map(point => ({
        ...point,
        ...(point.style === undefined ? {} : { style: canonicalStyle(point.style) }),
      })),
    }
    if (Object.keys(parsed.classDefs).length > 0) {
      body.classDefs = Object.assign(Object.create(null), Object.fromEntries(Object.entries(parsed.classDefs).map(([name, style]) => [name, canonicalStyle(style)])))
    }
    return body
  } catch (error) {
    if (error instanceof QuadrantCoordinateError) throw error
    return null
  }
}

// ---- Serializer -------------------------------------------------------------

/** Mermaid represents semantic line breaks inside one statement as `<br/>`. */
function encodeMultilineText(text: string): string {
  return writeReferenceText(text, '<br/>')
}

/** Label, axis or quadrant text, quoted where Mermaid reads it only quoted.
 * A "…" string runs across a line break, so the break is written as one. */
function renderText(text: string): string {
  // The reader reads a character reference as the character it names: an
  // `&` that would start one, and a control, are written as references.
  return quadrantTextSource(writeReferenceText(text, 'raw'), true)
}

function renderAxis(keyword: 'x-axis' | 'y-axis', axis: QuadrantAxis): string {
  const far = axis.far !== undefined ? ` --> ${renderText(axis.far)}` : ''
  return `  ${keyword} ${renderText(axis.near)}${far}`
}

export function renderQuadrant(body: QuadrantBody): string {
  const problem = quadrantWriteProblems(body)[0]
  if (problem) throw new Error(problem.message)
  const lines: string[] = ['quadrantChart']
  appendReadAccessibilityLines(lines, body)
  if (body.title !== undefined) lines.push(`  title ${encodeMultilineText(body.title)}`)
  if (body.xAxis) lines.push(renderAxis('x-axis', body.xAxis))
  if (body.yAxis) lines.push(renderAxis('y-axis', body.yAxis))
  for (let i = 0; i < 4; i++) {
    const label = body.quadrants[i]
    // JSON round-trips sparse/undefined tuple slots as null. Treat both forms
    // as an absent optional label at the untrusted synthesis boundary.
    if (label != null) lines.push(`  quadrant-${i + 1} ${renderText(label)}`)
  }
  for (const p of body.points) {
    const cls = p.className !== undefined ? `:::${p.className}` : ''
    const tail = renderPointStyleEntries(p.style && canonicalStyle(p.style))
    lines.push(`  ${renderText(p.label)}${cls}: [${mermaidNumber(p.x)}, ${mermaidNumber(p.y)}]${tail ? ` ${tail}` : ''}`)
  }
  // classDefs after points (the upstream docs' canonical order).
  for (const [name, style] of Object.entries(body.classDefs ?? {})) {
    lines.push(`  classDef ${name} ${renderPointStyleEntries(canonicalStyle(style))}`)
  }
  return lines.join('\n') + '\n'
}

// ---- Mutator ----------------------------------------------------------------

function cloneAxis(a: QuadrantAxis): QuadrantAxis {
  return { near: a.near, far: a.far }
}

function cloneStyle(s: QuadrantPointStyle): QuadrantPointStyle {
  const style: QuadrantPointStyle = {}
  if (s.radius !== undefined) style.radius = s.radius
  if (s.color !== undefined) style.color = s.color
  if (s.strokeColor !== undefined) style.strokeColor = s.strokeColor
  if (s.strokeWidth !== undefined) style.strokeWidth = s.strokeWidth
  if (s.extra !== undefined) style.extra = [...s.extra]
  return style
}

function cloneQuadrant(b: QuadrantBody): QuadrantBody {
  const clone: QuadrantBody = {
    kind: 'quadrant',
    accessibilityTitle: b.accessibilityTitle,
    accessibilityDescription: b.accessibilityDescription,
    title: b.title,
    xAxis: b.xAxis ? cloneAxis(b.xAxis) : undefined,
    yAxis: b.yAxis ? cloneAxis(b.yAxis) : undefined,
    quadrants: [...b.quadrants] as QuadrantBody['quadrants'],
    points: b.points.map(p => {
      const point: QuadrantBody['points'][number] = { label: p.label, x: p.x, y: p.y }
      if (p.className !== undefined) point.className = p.className
      if (p.style !== undefined) point.style = cloneStyle(p.style)
      return point
    }),
  }
  if (b.classDefs !== undefined) {
    // Null prototype for the same reason as the parse site.
    clone.classDefs = Object.assign(
      Object.create(null) as NonNullable<QuadrantBody['classDefs']>,
      Object.fromEntries(Object.entries(b.classDefs).map(([name, style]) => [name, cloneStyle(style)])),
    )
  }
  return clone
}

/** A label that round-trips through the canonical serializer: non-empty, no
 *  newline, writable as quadrant text (titles run to the end of their line),
 *  and (for points) no `:` / `[` that would re-parse as syntax. */
function validLabel(value: unknown, field: string, opts: { point?: boolean; title?: boolean } = {}): Result<string, MutationError> {
  if (typeof value !== 'string') return err({ code: 'INVALID_OP', message: `Quadrant ${field} must be a string` })
  const trimmed = value.trim()
  if (!trimmed || trimmed.includes('\n')) {
    return err({ code: 'INVALID_OP', message: `Quadrant ${field} must be non-empty single-line text` })
  }
  if (!opts.title && !quadrantTextWritable(trimmed)) {
    return err({ code: 'INVALID_OP', message: `Quadrant ${field} ${JSON.stringify(trimmed)} has no supported lossless Mermaid text spelling` })
  }
  if (opts.point && (trimmed.includes(':') || trimmed.includes('[') || trimmed.includes(']'))) {
    return err({ code: 'INVALID_OP', message: `Quadrant ${field} must not contain ':' or brackets` })
  }
  return ok(trimmed)
}

/** An axis label must not contain the `-->` operator (it would re-parse). */
function validAxisLabel(value: unknown, field: string): Result<string, MutationError> {
  const base = validLabel(value, field)
  if (!base.ok) return base
  if (base.value.includes('-->')) {
    return err({ code: 'INVALID_OP', message: `Quadrant ${field} must not contain "-->"` })
  }
  return base
}

function validCoord(value: unknown, field: string): Result<number, MutationError> {
  if (!isCoord(value)) {
    return err({ code: 'INVALID_OP', message: `Quadrant ${field} must be a number in [0, 1], got ${JSON.stringify(value)}` })
  }
  return ok(value)
}

/** A point by its identity: its label, or `<label>#<n>` for a repeated label's
 * later points (quadrantPointIds, the rule the renderer's element ids use). */
function findPoint(body: QuadrantBody, id: string): number {
  return quadrantPointIds(body.points.map(point => point.label)).indexOf(id)
}

export function mutateQuadrant(body: QuadrantBody, op: QuadrantMutationOp): Result<QuadrantBody, MutationError> {
  const problem = quadrantWriteProblems(body)[0]
  if (problem) return err({ code: 'INVALID_OP', message: problem.message })
  const next = cloneQuadrant(body)

  switch (op.kind) {
    case 'set_title': {
      const title = setOptionalField(next, 'title', op.title, value => validLabel(value, 'title', { title: true }))
      if (!title.ok) return title
      break
    }
    case 'set_axis_labels': {
      if (op.axis !== 'x' && op.axis !== 'y') {
        return err({ code: 'INVALID_OP', message: `Quadrant set_axis_labels axis must be 'x' or 'y', got ${JSON.stringify(op.axis)}` })
      }
      if (op.near === null) {
        // `x-axis` names its near label first; a far label alone has no spelling.
        if (op.far !== undefined && op.far !== null) return err({ code: 'INVALID_OP', message: `Quadrant ${op.axis}-axis far label needs a near label; near: null removes the axis` })
        if (op.axis === 'x') delete next.xAxis
        else delete next.yAxis
        break
      }
      const near = validAxisLabel(op.near, `${op.axis}-axis near label`)
      if (!near.ok) return near
      const axis: QuadrantAxis = { near: near.value }
      if (op.far !== undefined && op.far !== null) {
        const far = validAxisLabel(op.far, `${op.axis}-axis far label`)
        if (!far.ok) return far
        axis.far = far.value
      }
      if (op.axis === 'x') next.xAxis = axis
      else next.yAxis = axis
      break
    }
    case 'set_quadrant_label': {
      if (!Number.isInteger(op.quadrant) || op.quadrant < 1 || op.quadrant > 4) {
        return err({ code: 'INVALID_OP', message: `Quadrant number must be 1..4, got ${JSON.stringify(op.quadrant)}` })
      }
      const idx = op.quadrant - 1
      if (op.label === null) { next.quadrants[idx] = undefined; break }
      const label = validLabel(op.label, 'quadrant label')
      if (!label.ok) return label
      next.quadrants[idx] = label.value
      break
    }
    case 'add_point': {
      const label = validLabel(op.label, 'point label', { point: true })
      if (!label.ok) return label
      if (findPoint(next, label.value) >= 0) {
        return err({ code: 'INVALID_OP', message: `Quadrant point "${label.value}" already exists` })
      }
      const x = validCoord(op.x, 'point x')
      if (!x.ok) return x
      const y = validCoord(op.y, 'point y')
      if (!y.ok) return y
      next.points.push({ label: label.value, x: x.value, y: y.value })
      break
    }
    case 'remove_point': {
      const label = validLabel(op.label, 'point label', { point: true })
      if (!label.ok) return label
      const idx = findPoint(next, label.value)
      if (idx < 0) return err({ code: 'POINT_NOT_FOUND', message: `Quadrant point "${label.value}" not found` })
      next.points.splice(idx, 1)
      break
    }
    case 'move_point': {
      const label = validLabel(op.label, 'point label', { point: true })
      if (!label.ok) return label
      const idx = findPoint(next, label.value)
      if (idx < 0) return err({ code: 'POINT_NOT_FOUND', message: `Quadrant point "${label.value}" not found` })
      const x = validCoord(op.x, 'point x')
      if (!x.ok) return x
      const y = validCoord(op.y, 'point y')
      if (!y.ok) return y
      next.points[idx]!.x = x.value
      next.points[idx]!.y = y.value
      break
    }
    case 'rename_point': {
      const from = validLabel(op.from, 'point label', { point: true })
      if (!from.ok) return from
      const to = validLabel(op.to, 'point label', { point: true })
      if (!to.ok) return to
      const idx = findPoint(next, from.value)
      if (idx < 0) return err({ code: 'POINT_NOT_FOUND', message: `Quadrant point "${from.value}" not found` })
      if (from.value !== to.value && findPoint(next, to.value) >= 0) {
        return err({ code: 'INVALID_OP', message: `Quadrant point "${to.value}" already exists` })
      }
      next.points[idx]!.label = to.value
      break
    }
    default: {
      const _x: never = op
      return err({ code: 'INVALID_OP', message: unknownOpMessage('quadrant', _x) })
    }
  }

  return ok(next)
}

// ---- Verifier (FamilyDescriptor.verify hook) --------------------------------

/** Quadrant source ours reads where pinned Mermaid rejects it, each on its
 * canonical line: unquoted text holding a character Mermaid's quadrant lexer
 * does not read as text is read as written. */
export function quadrantUnsupportedSyntaxWarnings(canonicalSource: string): LayoutWarning[] {
  const lines = canonicalSource.split(/\r?\n/)
  const header = lines.findIndex(line => /^quadrant(?:Chart)?\b/i.test(line.trim()))
  if (header < 0) return []
  const warnings: LayoutWarning[] = []
  const ends = quadrantStatementEnds(lines)
  for (let index = header + 1; index < lines.length; index++) {
    const directive = parseAccessibilityDirective(lines, index)
    if (directive === undefined) break
    if (directive !== null) {
      index = directive.endIndex
      continue
    }
    if (/^\s*(?!title\s)[^\s"][^":]*:/i.test(lines[index]!) && midlineAccessibilityWords(lines[index]!, /[A-Za-z]$/).some(at => !lines[index]!.slice(0, at).includes(':'))) warnings.push({
      code: 'UNSUPPORTED_SYNTAX', syntax: 'quadrant_accessibility_name', line: index + 1,
      message: `${MIDLINE_ACCESSIBILITY_MESSAGE}, or put the whole text in double quotes.`,
    })
    // A named reference keeps its `;` to Mermaid's lexer, where SEMI ends
    // the statement; a numeric one is an entity code its prepass reads first.
    const statement = statementText(lines, index, ends[index]!).trim()
    const unquoted = statement.replace(/"[^"]*"/g, '')
    if (/^(?:[xy]-axis|quadrant-[1-4])\s|^[^:\s][^:]*:\s*\[/i.test(statement)) {
      const named = characterReferences(unquoted).map(reference => unquoted.slice(reference.start, reference.end)).find(spelling => /^&[A-Za-z]/.test(spelling))
      if (named !== undefined) warnings.push({
        code: 'UNSUPPORTED_SYNTAX', syntax: 'quadrant_unquoted_text', line: index + 1,
        message: `Quadrant text holds the named reference ${named} outside a quoted string, and is read as the character it names. Pinned Mermaid rejects this, as its \`;\` ends the statement; put the whole text in double quotes.`,
      })
    }
    try {
      const rejections: string[] = []
      const parsed = parseQuadrantChart(['quadrantChart', statement], what => rejections.push(what))
      for (const what of rejections) warnings.push({
        code: 'UNSUPPORTED_SYNTAX', syntax: 'quadrant_unquoted_text', line: index + 1,
        message: `${what}, and is read as written. Pinned Mermaid rejects this; put the whole text in double quotes.`,
      })
      for (const problem of quadrantWriteProblems(parsed)) warnings.push({
        code: 'UNSUPPORTED_SYNTAX', ...problem, line: index + 1,
        message: `${problem.message}. Pinned Mermaid rejects this; the source and rendering are preserved, and typed editing is unavailable.`,
      })
      for (const style of [...parsed.points.map(point => point.style), ...Object.values(parsed.classDefs)]) {
        if (style?.strokeWidth !== undefined && !portableStyleProblem(style) && !/^\d+px$/.test(style.strokeWidth)) warnings.push({
          code: 'UNSUPPORTED_SYNTAX', syntax: 'quadrant_stroke_width', line: index + 1,
          message: `Quadrant stroke-width ${JSON.stringify(style.strokeWidth)} is read as a pixel width. Pinned Mermaid requires integer px units; canonical export writes ${canonicalStyle(style).strokeWidth}.`,
        })
      }
    } catch { /* Malformed statements already produce a render diagnostic. */ }
    index = ends[index]!
  }
  return warnings
}

export function verifyQuadrant(body: QuadrantBody, opts: VerifyOptions): LayoutWarning[] {
  const warnings: LayoutWarning[] = []
  const overflow = labelOverflowCollector(warnings, opts)
  // A quadrant chart with no axes, no quadrant labels, and no points renders as
  // an empty grid — flag it as empty, mirroring the other families' floor.
  const empty = body.title === undefined && !body.xAxis && !body.yAxis &&
    body.quadrants.every(q => q === undefined) && body.points.length === 0
  if (empty) warnings.push({ code: 'EMPTY_DIAGRAM' })
  if (body.title !== undefined) overflow('title', body.title)
  if (body.xAxis) { overflow('x-axis', body.xAxis.near); if (body.xAxis.far !== undefined) overflow('x-axis', body.xAxis.far) }
  if (body.yAxis) { overflow('y-axis', body.yAxis.near); if (body.yAxis.far !== undefined) overflow('y-axis', body.yAxis.far) }
  for (let i = 0; i < 4; i++) {
    const label = body.quadrants[i]
    if (label !== undefined) overflow(`quadrant-${i + 1}`, label)
  }
  for (const p of body.points) overflow(p.label, p.label)
  return warnings
}
