// The paint check every authored style passes on its way to layout. Color
// resolution, which every family loads, applies it; the style grammar in
// style-props.ts loads only with the families that parse styles.
import { authoredCssPaintDescription, drawableAuthoredCssPaint } from './css-color.ts'
import { withoutCssImportant } from './css-priority.ts'
import { authoredRadius, authoredStrokeDasharray } from '../graph-shape-style.ts'
import { cssPixelLength } from './css-pixel-length.ts'
import { syntaxError } from './syntax-error.ts'
import { SCENE_VALIDATION_LIMITS, SceneValidationError } from '../scene/scene-validation-core.ts'

/** Authored style properties that become a fill, a stroke or text ink. */
const PAINT_PROPERTIES = ['fill', 'stroke', 'color'] as const

export interface StylePaint { property: string; value: string }

/** The first paint in an authored style that is not a CSS color the scene can
 *  draw (a malformed hex such as `#12345`, `url(…)`, or injected markup). */
export function unsafeStylePaint(style: Readonly<Record<string, string>>): StylePaint | undefined {
  for (const property of PAINT_PROPERTIES) {
    const value = style[property]
    if (value !== undefined && drawableAuthoredCssPaint(value, property !== 'color') === undefined) return { property, value }
  }
  return undefined
}

/** Name the paint, the colors that are accepted and a corrected example, so an
 *  agent can fix the style from the message alone. `directive` prefixes the
 *  example when the style came from source, e.g. `style A`. */
export class AuthoredStyleColorError extends Error {
  readonly code = 'INVALID_STYLE_COLOR' as const
  readonly subject: string
  readonly property: string
  readonly value: string

  constructor(
    subject: string,
    property: string,
    value: string,
    directive?: string,
  ) {
    super(syntaxError({
      what: `${subject}: ${property} ${JSON.stringify(value)} is not a CSS color`,
      expectedForm: authoredCssPaintDescription(property !== 'color'),
      example: `${directive ? `${directive} ` : ''}${property}:#f96`,
    }).message)
    this.name = 'AuthoredStyleColorError'
    this.subject = subject
    this.property = property
    this.value = value
  }
}

export function unsafeStylePaintError(subject: string, paint: StylePaint, directive?: string): AuthoredStyleColorError {
  return new AuthoredStyleColorError(subject, paint.property, paint.value, directive)
}

/** How each authored property that reaches layout or a writer is read: the
 *  value to draw with, or undefined for a value no surface can draw. */
const DRAWN_VALUES: ReadonlyMap<string, (value: string) => string | undefined> = new Map([
  ['stroke-width', authoredStrokeWidth],
  ['stroke-dasharray', drawnDash],
  ['opacity', drawnOpacity],
  ['fill-opacity', drawnOpacity],
  ['font-size', value => (authoredRadius(value) > 0 ? value : undefined)],
  ['font-weight', drawnFontWeight],
])

/** Whether an authored declaration is one a surface can draw. Properties this
 *  module does not read, and paints, which are refused by name, pass. */
export function isDrawnStyleValue(property: string, value: string): boolean {
  const read = DRAWN_VALUES.get(property)
  return !read || read(value) !== undefined
}

/** An authored `style`, `classDef` or `linkStyle` record on its way to layout.
 *  It is refused when it paints with something other than a CSS color, or with
 *  a stroke width past the Scene extent. The error names the directive, the
 *  property and the value; a built-in family's marks are not checked again.
 *  The style returned holds values every surface can draw: layout and paint
 *  read that style, while the authored one stays with the source. `kept` names
 *  a property to return as authored, for a caller whose own reader settles it. */
export function checkedAuthoredStyle<T extends Readonly<Record<string, string>> | undefined>(style: T, directive: string, kept?: string): T {
  if (!style) return style
  const paint = unsafeStylePaint(style)
  if (paint) throw unsafeStylePaintError(directive, paint, directive)
  let settled: Record<string, string> | undefined
  for (const property of Object.keys(style)) {
    const value = style[property]!
    const read = property === kept ? undefined : DRAWN_VALUES.get(property)
    const drawn = read ? read(value) : value
    if (drawn === value) continue
    settled ??= { ...style }
    // The one place a value no surface can draw is ignored. To refuse such a
    // value instead, throw here; verify then reports the refused render.
    if (drawn === undefined) delete settled[property]
    else settled[property] = drawn
  }
  const width = (settled ?? style)['stroke-width']
  // Refused here, for every pipeline, before any of them derives an outline, a
  // hit stroke or a viewport from the width.
  if (width !== undefined && cssPixelLength(width)! > SCENE_VALIDATION_LIMITS.maxExtent) {
    throw new SceneValidationError([{ code: 'SCENE_BOUNDS', path: directive, message: `stroke-width ${JSON.stringify(style['stroke-width'])} must not exceed ${SCENE_VALIDATION_LIMITS.maxExtent} user units` }])
  }
  return (settled ?? style) as T
}

/** A `calc()` operator, then a number with or without px. */
const LENGTH_TERM = /^(?:([-+])\s+)?([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px)?$/i

/** The width in user units an authored `stroke-width` draws with: a finite,
 *  nonnegative number or px length, or a `calc()` that only adds and subtracts
 *  px lengths. Any other text is an invalid declaration, which draws nothing
 *  of its own as in CSS; verify reports it (`style_stroke_width`). */
export function authoredStrokeWidth(value: string): string | undefined {
  const plain = cssPixelLength(value)
  if (plain !== undefined) return plain >= 0 ? value : undefined
  const written = withoutCssImportant(value)
  if (written !== value) return authoredStrokeWidth(written)
  const sum = /^calc\(([^()]*)\)$/i.exec(written)
  let total = 0
  for (const [index, part] of (sum ? sum[1]!.trim().split(/\s+(?=[-+]\s)/) : [written]).entries()) {
    const term = LENGTH_TERM.exec(part)
    if (!term || Boolean(term[1]) !== index > 0 || (sum && !term[3])) return undefined
    total += (term[1] === '-' ? -1 : 1) * Number(term[2])
  }
  return Number.isFinite(total) && total >= 0 ? String(total) : undefined
}

/** A solid line is `none`; otherwise the list in user units. */
function drawnDash(value: string): string | undefined {
  const dash = authoredStrokeDasharray(value)
  return dash === null ? undefined : dash ?? 'none'
}

/** A number or percentage from 0 to 1. */
function drawnOpacity(value: string): string | undefined {
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%)?$/i.exec(withoutCssImportant(value))
  const opacity = match ? Number(match[1]) / (match[2] ? 100 : 1) : Number.NaN
  return opacity >= 0 && opacity <= 1 ? String(opacity) : undefined
}

/** `normal`, `bold` or a number from 1 to 1000. */
function drawnFontWeight(value: string): string | undefined {
  const weight = withoutCssImportant(value).toLowerCase()
  if (weight === 'normal' || weight === 'bold') return weight
  return /^(?:\d+\.?\d*|\.\d+)$/.test(weight) && Number(weight) >= 1 && Number(weight) <= 1000 ? weight : undefined
}
