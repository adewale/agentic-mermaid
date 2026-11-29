/** Geometry is computed in SVG user units. Relative CSS lengths need a
 * viewport or font context and cannot define the shared route boundary. */
export function shapeLength(value: string): number {
  const match = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(?:px)?$/i.exec(value.trim())
  const length = match ? Number(match[1]) : NaN
  return Number.isFinite(length) && length >= 0 ? length : NaN
}

/** The Scene dash list uses numbers, including numbers originally given in px.
 * An all-zero SVG dash list is a solid stroke. Null denotes invalid input. */
export function authoredStrokeDasharray(value: string | undefined): string | null | undefined {
  if (value === undefined || value.toLowerCase() === 'none') return undefined
  const lengths = value.trim().split(/\s*,\s*|\s+/).map(shapeLength)
  if (lengths.some(Number.isNaN)) return null
  return lengths.some(length => length > 0) ? lengths.join(' ') : undefined
}

export function authoredRectRadii(style: Readonly<Record<string, string>> | undefined, width: number, height: number): { rx: number; ry: number } | undefined {
  if (style?.rx === undefined && style?.ry === undefined) return undefined
  const rx = shapeLength(style.rx ?? style.ry!)
  const ry = style.ry === undefined ? rx : shapeLength(style.ry)
  return Number.isNaN(rx) || Number.isNaN(ry) ? undefined : { rx: Math.min(rx, width / 2), ry: Math.min(ry, height / 2) }
}
