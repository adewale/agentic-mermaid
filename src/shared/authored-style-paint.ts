// The paint check every authored style passes on its way to layout. Color
// resolution, which every family loads, applies it; the style grammar in
// style-props.ts loads only with the families that parse styles.
import { authoredCssPaintDescription, drawableAuthoredCssPaint } from './css-color.ts'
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

/** An authored `style`, `classDef` or `linkStyle` record on its way to layout,
 *  refused when it paints with something other than a CSS color, or with a
 *  stroke width past the Scene extent. The error names the directive, the
 *  property and the value; scene validation, which still backs the color
 *  check, can only name a scene path. */
export function checkedAuthoredStyle<T extends Readonly<Record<string, string>> | undefined>(style: T, directive: string): T {
  const paint = style && unsafeStylePaint(style)
  if (paint) throw unsafeStylePaintError(directive, paint, directive)
  const width = style?.['stroke-width']
  if (width !== undefined) admitAuthoredStrokeWidth(width, directive)
  return style
}

/** Every node, group and edge outline, hit stroke and viewport reads an
 *  authored width as `parseFloat` reads it, so one past the Scene extent is
 *  refused here, for every pipeline, before any of them derives geometry from
 *  it. A width `parseFloat` cannot read (`var(--w)`) is left to the paint. */
function admitAuthoredStrokeWidth(width: string, directive: string): void {
  const parsed = Number.parseFloat(width)
  if (Math.abs(parsed) > SCENE_VALIDATION_LIMITS.maxExtent) {
    throw new SceneValidationError([{ code: 'SCENE_BOUNDS', path: directive, message: `stroke-width ${JSON.stringify(width)} must not exceed ${SCENE_VALIDATION_LIMITS.maxExtent} user units` }])
  }
}
