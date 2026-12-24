// The paint check every authored style passes on its way to layout. Color
// resolution, which every family loads, applies it; the style grammar in
// style-props.ts loads only with the families that parse styles.
import { authoredCssPaintDescription, drawableAuthoredCssPaint } from './css-color.ts'
import { withoutCssImportant } from './css-priority.ts'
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

/** An authored `style`, `classDef` or `linkStyle` record on its way to layout.
 *  It is refused when it paints with something other than a CSS color, or with
 *  a stroke width past the Scene extent. The error names the directive, the
 *  property and the value; scene validation, which still backs the color
 *  check, can only name a scene path. The style returned holds a stroke width
 *  every surface can draw, or none: layout and paint read that style, while
 *  the authored one stays with the source. */
export function checkedAuthoredStyle<T extends Readonly<Record<string, string>> | undefined>(style: T, directive: string): T {
  const paint = style && unsafeStylePaint(style)
  if (paint) throw unsafeStylePaintError(directive, paint, directive)
  const width = style?.['stroke-width']
  if (width === undefined) return style
  const drawn = authoredStrokeWidth(width)
  if (drawn === width) return admitStrokeWidth(style, width, drawn, directive)
  const { 'stroke-width': _, ...rest } = style as Readonly<Record<string, string>>
  return admitStrokeWidth((drawn === undefined ? rest : { ...rest, 'stroke-width': drawn }) as T, width, drawn, directive)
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

/** Refused here, for every pipeline, before any of them derives an outline, a
 *  hit stroke or a viewport from the width. */
function admitStrokeWidth<T>(style: T, width: string, drawn: string | undefined, directive: string): T {
  if (drawn !== undefined && cssPixelLength(drawn)! > SCENE_VALIDATION_LIMITS.maxExtent) {
    throw new SceneValidationError([{ code: 'SCENE_BOUNDS', path: directive, message: `stroke-width ${JSON.stringify(width)} must not exceed ${SCENE_VALIDATION_LIMITS.maxExtent} user units` }])
  }
  return style
}
