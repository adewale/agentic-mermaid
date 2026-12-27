// The paint check every authored style passes on its way to layout. Each
// family's reader applies it once, to every directive, where it reads the
// styles; nothing downstream checks the admitted records again.
import type { ConfigDiagnostic } from '../types.ts'
import { authoredCssPaintDescription, drawableAuthoredCssPaint } from './css-color.ts'
import { syntaxError } from './syntax-error.ts'
import { SCENE_VALIDATION_LIMITS, SceneValidationError, validatePaint, type SceneValidationDiagnostic } from '../scene/scene-validation-core.ts'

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
 *  check, can only name a scene path. A directive that applies to nothing
 *  drawn (`applies` is false) refuses nothing: the drawing is the same
 *  without it, so its bad values are reported to verify. */
export function checkedAuthoredStyle<T extends Readonly<Record<string, string>> | undefined>(style: T, directive: string, applies: () => boolean = () => true): T {
  if (!style) return style
  const paint = unsafeStylePaint(style), width = style['stroke-width']
  // Only a report or a refusal needs to know what the directive applies to.
  if ((unusedStyles || paint || width !== undefined && strokeWidthPastExtent(width)) && !applies()) {
    if (unusedStyles) for (const { property, value } of unusableStyleValues(style)) reportUnusedStyle(directive, property, value)
    return style
  }
  if (paint) throw unsafeStylePaintError(directive, paint, directive)
  if (width !== undefined) admitAuthoredStrokeWidth(width, directive)
  return style
}

let unusedStyles: ((finding: ConfigDiagnostic) => void) | undefined

/** Run a layout and collect the values Agentic Mermaid cannot use in authored
 *  styles that apply to nothing it draws. */
export function withUnusedStyleObserver<T>(observe: (finding: ConfigDiagnostic) => void, run: () => T): T {
  const previous = unusedStyles
  unusedStyles = observe
  try { return run() } finally { unusedStyles = previous }
}

export function reportUnusedStyle(directive: string, property: string, value: string): void {
  unusedStyles?.({
    code: 'INEFFECTIVE_CONFIG',
    field: `${directive}.${property}`,
    message: `${directive}: ${property} ${JSON.stringify(value.slice(0, 256))} is not a value Agentic Mermaid can use. The style applies to nothing drawn, so it has no effect; correct it before using it.`,
  })
}

/** Every value of a style the Scene, or a text reader, would refuse. */
function unusableStyleValues(style: Readonly<Record<string, string>>): StylePaint[] {
  const problems: StylePaint[] = []
  for (const property of ['fill', 'stroke', 'color', 'stroke-width', 'stroke-dasharray', 'font-size', 'font-weight']) {
    const value = style[property]
    if (value === undefined) continue
    const diagnostics: SceneValidationDiagnostic[] = []
    if (property === 'stroke-width') validatePaint({ strokeWidth: value }, '', diagnostics)
    if (property === 'stroke-dasharray') validatePaint({ strokeDasharray: value }, '', diagnostics)
    if (diagnostics.length || unsafeStylePaint({ [property]: value }) || property === 'stroke-width' && strokeWidthPastExtent(value)
      || property === 'font-size' && !usableFontSize(value)
      || property === 'font-weight' && !/^(?:normal|bold|bolder|lighter)$/i.test(value) && !(Number(value) >= 1 && Number(value) <= 1000)) problems.push({ property, value })
  }
  return problems
}

/** Whether text can be measured at an authored size, read as `parseFloat`
 *  reads it; a size it cannot read leaves the family's own. */
export function usableFontSize(value: string): boolean {
  const size = Number.parseFloat(value)
  return !(size < 0 || size === Infinity)
}

const strokeWidthPastExtent = (width: string): boolean => Math.abs(Number.parseFloat(width)) > SCENE_VALIDATION_LIMITS.maxExtent

/** Every node, group and edge outline, hit stroke and viewport reads an
 *  authored width as `parseFloat` reads it, so one past the Scene extent is
 *  refused here, for every pipeline, before any of them derives geometry from
 *  it. A width `parseFloat` cannot read (`var(--w)`) is left to the paint. */
function admitAuthoredStrokeWidth(width: string, directive: string): void {
  if (strokeWidthPastExtent(width)) {
    throw new SceneValidationError([{ code: 'SCENE_BOUNDS', path: directive, message: `stroke-width ${JSON.stringify(width)} must not exceed ${SCENE_VALIDATION_LIMITS.maxExtent} user units` }])
  }
}
