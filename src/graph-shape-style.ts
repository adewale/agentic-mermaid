import { withoutCssImportant } from './shared/css-priority.ts'

/** Geometry is computed in SVG user units. Relative CSS lengths need a
 * viewport or font context and cannot define the shared route boundary. */
function shapeLength(value: string): number {
  const match = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(?:px)?$/i.exec(value)
  const length = match ? Number(match[1]) : NaN
  return Number.isFinite(length) && length >= 0 ? length : NaN
}

export function authoredRadius(value: string): number {
  return shapeLength(withoutCssImportant(value))
}

/** The Scene dash list uses numbers, including numbers originally given in px.
 * `none` and all-zero lists are solid. Null marks a source-only value. */
export function authoredStrokeDasharray(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined
  const list = withoutCssImportant(value)
  if (list.toLowerCase() === 'none') return undefined
  const lengths = list.split(/\s*,\s*|\s+/).map(shapeLength)
  if (lengths.some(Number.isNaN)) return null
  return lengths.some(length => length > 0) ? lengths.join(' ') : undefined
}

export function authoredRectRadii(style: Readonly<Record<string, string>> | undefined, width: number, height: number): { rx: number; ry: number } | undefined {
  if (style?.rx === undefined && style?.ry === undefined) return undefined
  const rx = authoredRadius(style.rx ?? style.ry!)
  const ry = style.ry === undefined ? rx : authoredRadius(style.ry)
  return Number.isNaN(rx) || Number.isNaN(ry) ? undefined : { rx: Math.min(rx, width / 2), ry: Math.min(ry, height / 2) }
}
