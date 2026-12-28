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

/** Line properties the Scene refuses when a family draws with a bad value. */
export type DrawnLineProperty = 'stroke-width' | 'stroke-dasharray'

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
 *  without it, so verify is told of each value the family would refuse once
 *  the style is used, `drawn` naming the line properties it hands the Scene. */
export function checkedAuthoredStyle<T extends Readonly<Record<string, string>> | undefined>(style: T, directive: string, applies: () => boolean = () => true, drawn: readonly DrawnLineProperty[] = []): T {
  if (!style) return style
  const paint = unsafeStylePaint(style), width = style['stroke-width']
  // Only a report or a refusal needs to know what the directive applies to.
  if ((unusedStyles || paint || width !== undefined && strokeWidthPastExtent(width)) && !applies()) {
    if (unusedStyles) for (const [property, value] of Object.entries(style)) {
      if (unsafeStylePaint({ [property]: value }) || property === 'stroke-width' && strokeWidthPastExtent(value)
        || drawn.includes(property as DrawnLineProperty) && !drawableLineValue(property as DrawnLineProperty, value)) reportUnusedStyle(directive, property, value)
    }
    return style
  }
  if (paint) throw unsafeStylePaintError(directive, paint, directive)
  if (width !== undefined) admitAuthoredStrokeWidth(width, directive)
  return style
}

let unusedStyles: ((finding: ConfigDiagnostic) => void) | undefined
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = unusedStyles; return () => { unusedStyles = held } })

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

/** Tell verify of the part of a `style` or `class` line that styles nothing
 *  because `name` names nothing the family has read by then. As in Mermaid it
 *  has no effect, and the typed body has no place for it. */
export function reportUnappliedStyle(directive: string, name: string, what: string): void {
  reportNoEffect(directive, `${directive.slice(0, 256)} has no effect: ${name.slice(0, 256)} names no ${what} above that line. Rewriting the diagram leaves it out. Correct the name, or move the line below what it names.`)
}

/** Tell verify of authored text that nothing drawn takes. */
export function reportNoEffect(field: string, message: string): void {
  unusedStyles?.({ code: 'INEFFECTIVE_CONFIG', field: field.slice(0, 256), message })
}

/** Whether the Scene draws a line with this authored value. */
function drawableLineValue(property: DrawnLineProperty, value: string): boolean {
  const problems: SceneValidationDiagnostic[] = []
  validatePaint(property === 'stroke-width' ? { strokeWidth: value } : { strokeDasharray: value }, property, problems)
  return problems.length === 0
}

/** Whether text can be measured at an authored size, read as `parseFloat`
 *  reads it; a size it cannot read leaves the family's own. */
export function usableFontSize(value: string): boolean {
  const size = Number.parseFloat(value)
  return !(size < 0 || size === Infinity)
}

const strokeWidthPastExtent = (width: string): boolean => Math.abs(Number.parseFloat(width)) > SCENE_VALIDATION_LIMITS.maxExtent

/** Whether an authored stroke width is one the Scene draws. */
export function drawableStrokeWidth(width: string): boolean {
  return drawableLineValue('stroke-width', width) && !strokeWidthPastExtent(width)
}

/** Every node, group and edge outline, hit stroke and viewport reads an
 *  authored width as `parseFloat` reads it, so one past the Scene extent is
 *  refused here, for every pipeline, before any of them derives geometry from
 *  it. A width `parseFloat` cannot read (`var(--w)`) is left to the paint. */
function admitAuthoredStrokeWidth(width: string, directive: string): void {
  if (strokeWidthPastExtent(width)) {
    throw new SceneValidationError([{ code: 'SCENE_BOUNDS', path: directive, message: `stroke-width ${JSON.stringify(width)} must not exceed ${SCENE_VALIDATION_LIMITS.maxExtent} user units` }])
  }
}
