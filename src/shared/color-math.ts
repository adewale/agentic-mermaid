// ============================================================================
// Shared hex color math.
//
// The single home for hex parsing, hex serialization, sRGB mixing, and the
// BT.601 luma used for dark/contrast decisions. Thresholds stay at the call
// sites (theme dark-detection, ANSI brightness, contrast text) — only the
// primitives live here, so the arithmetic cannot drift between the SVG,
// ASCII, and chart color paths.
// ============================================================================

import { WeightedLru } from '../experimental/weighted-lru.ts'
import { CSS_NAMED_COLORS } from './css-named-colors.ts'

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

export type RgbaColor = [red: number, green: number, blue: number, alpha: number]

/**
 * Parse a hex color to [r, g, b]. Accepts #RGB, #RGBA, #RRGGBB and #RRGGBBAA;
 * alpha is ignored.
 * Assumes a syntactically valid color — use tryParseHex when unsure.
 */
export function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const full = h.length === 3 || h.length === 4
    ? h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!
    : h
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ]
}

/** Validating parse: [r, g, b] for the four CSS hex lengths, else null. */
export function tryParseHex(hex: string): [number, number, number] | null {
  if (!isHexColor(hex)) return null
  return parseHex(hex)
}

/** Serialize r/g/b (clamped and rounded) to #rrggbb. */
export function toHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b]
    .map(c => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Mix `pct`% of `fg` over `bg` in sRGB — replicates CSS
 * `color-mix(in srgb, fg pct%, bg)`.
 */
export function mixHex(fg: string, bg: string, pct: number): string {
  return toHex(...mixedChannels(parseHex(fg), parseHex(bg), pct))
}

function mixedChannels(fg: readonly number[], bg: readonly number[], pct: number, result: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const p = pct / 100
  for (let index = 0; index < 3; index++) result[index] = Math.round(Math.max(0, Math.min(255, fg[index]! * p + bg[index]! * (1 - p))))
  return result
}

/** sRGB channel (0..1) → linear light (the WCAG 2.x / CSS Color 4 transfer). */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** WCAG 2.x relative luminance of sRGB channels in 0..255 (alpha ignored). */
export function srgbRelativeLuminance(rgb: readonly number[]): number {
  return 0.2126 * srgbToLinear(rgb[0]! / 255) + 0.7152 * srgbToLinear(rgb[1]! / 255) + 0.0722 * srgbToLinear(rgb[2]! / 255)
}

/** WCAG 2.x contrast ratio (1..21) of two relative luminances. */
export function luminanceContrastRatio(la: number, lb: number): number {
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** WCAG 2.x relative luminance for a concrete CSS color. */
export function relativeLuminance(color: string): number | null {
  const parsed = tryParseCssColor(color)
  return parsed ? srgbRelativeLuminance(parsed) : null
}

/** WCAG contrast ratio, or null when either color is unresolved CSS. */
export function contrastRatio(a: string, b: string): number | null {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  if (la === null || lb === null) return null
  return luminanceContrastRatio(la, lb)
}

/**
 * Preserve `candidate` when it meets the requested contrast. Otherwise mix it
 * toward a contrasting fallback in deterministic 0.1% steps until it does.
 * Unresolved CSS values pass through because their runtime background is
 * unknowable; concrete built-in palettes are therefore fully checkable.
 */
export function ensureContrast(
  candidate: string,
  background: string,
  minimum: number,
  preferredFallback?: string,
): string {
  // A pure function of its four arguments. It is rarely asked twice within
  // one drawing; the repeats are across drawings in one theme, so the cache
  // lives across renders (plan decision 100). Its keys are caller-controlled
  // colour spellings, so the cache is bounded in entries and key length.
  const cacheable = typeof candidate === 'string' && typeof background === 'string' && typeof minimum === 'number'
    && (preferredFallback === undefined || typeof preferredFallback === 'string')
    && candidate.length + background.length + (preferredFallback?.length ?? 0) <= CONTRAST_KEY_UNITS
  // JSON keeps each spelling whole: no two argument lists share a key.
  const key = cacheable ? JSON.stringify([candidate, background, String(minimum), preferredFallback ?? null]) : undefined
  const known = key === undefined ? undefined : contrastCache.get(key)
  if (known !== undefined) return known
  const result = mixedForContrast(candidate, background, minimum, preferredFallback)
  if (key !== undefined) contrastCache.set(key, result, key.length + result.length)
  return result
}

const CONTRAST_KEY_UNITS = 192
const contrastCache = new WeightedLru<string, string>(512, 512 * 2 * (CONTRAST_KEY_UNITS + 32))

function mixedForContrast(candidate: string, background: string, minimum: number, preferredFallback: string | undefined): string {
  const current = contrastRatio(candidate, background)
  if (current === null || current >= minimum) return candidate

  const blackRatio = contrastRatio('#000000', background) ?? 0
  const whiteRatio = contrastRatio('#ffffff', background) ?? 0
  const preferredRatio = preferredFallback ? contrastRatio(preferredFallback, background) ?? 0 : 0
  const fallback = preferredRatio >= minimum
    ? preferredFallback!
    : blackRatio >= whiteRatio ? '#000000' : '#ffffff'
  if ((contrastRatio(fallback, background) ?? 0) < minimum) return candidate

  const backgroundLuminance = relativeLuminance(background)!
  const from = parseHex(fallback)
  const to = parseHex(candidate)
  const mixed: [number, number, number] = [0, 0, 0]
  for (let fallbackPart = 1; fallbackPart <= 1000; fallbackPart++) {
    // Match mixHex's serialized channels before measuring contrast. Testing
    // unrounded mixes would change the earliest passing trial and its color.
    mixedChannels(from, to, fallbackPart / 10, mixed)
    if (luminanceContrastRatio(srgbRelativeLuminance(mixed), backgroundLuminance) >= minimum) return toHex(...mixed)
  }
  return fallback
}

/** WCAG 2.x AA contrast for text (SC 1.4.3). */
export const WCAG_AA_TEXT_CONTRAST = 4.5
/** WCAG 2.x AA contrast for large text: 24px, or 18.66px bold. */
export const WCAG_AA_LARGE_TEXT_CONTRAST = 3
/** WCAG 2.1 AA contrast for non-text graphics (SC 1.4.11), which decoration
 * such as a separator glyph is held to. */
export const WCAG_AA_NON_TEXT_CONTRAST = 3

/** Ink for text drawn on `surface`: `preferred` when it reads at WCAG AA,
 * otherwise `preferred` moved toward black or white just far enough, so the
 * family's hue survives wherever it can. Unresolved CSS passes through. */
export function legibleInk(preferred: string, surface: string, minimum: number = WCAG_AA_TEXT_CONTRAST): string {
  return ensureContrast(preferred, surface, minimum)
}

/** CSS hex form: #RGB, #RGBA, #RRGGBB, or #RRGGBBAA. */
export function isHexColor(s: string): boolean {
  return HEX_COLOR.test(s)
}

/** Strict 6-digit hex form (#RRGGBB) — what the chart palettes require. */
export function isSixDigitHex(s: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(s)
}

/**
 * Perceived brightness on a 0–255 scale (ITU-R BT.601 luma:
 * `(r·299 + g·587 + b·114) / 1000`). Callers own their thresholds.
 */
export function luma255(r: number, g: number, b: number): number {
  return (r * 299 + g * 587 + b * 114) / 1000
}

/** Parse concrete CSS colors used by Mermaid config into RGBA. */
export function tryParseCssColor(color: string): RgbaColor | null {
  // Most paint in a drawing is a theme variable, which no form below reads.
  if (color.startsWith('var(')) return null
  const value = color.trim().toLowerCase()
  const named = Object.hasOwn(CSS_NAMED_COLORS, value) ? CSS_NAMED_COLORS[value] : undefined
  if (named) {
    const rgb = parseHex(named)
    return [rgb[0], rgb[1], rgb[2], 1]
  }
  if (value === 'transparent') return [0, 0, 0, 0]

  const hex = isHexColor(value) ? value.slice(1) : undefined
  if (hex) {
    const expanded = hex.length <= 4 ? [...hex].map(char => char + char).join('') : hex
    return [
      Number.parseInt(expanded.slice(0, 2), 16),
      Number.parseInt(expanded.slice(2, 4), 16),
      Number.parseInt(expanded.slice(4, 6), 16),
      expanded.length === 8 ? Number.parseInt(expanded.slice(6, 8), 16) / 255 : 1,
    ]
  }

  const rgb = value.match(/^rgba?\((.*)\)$/)
  if (rgb) {
    const body = rgb[1]!.trim()
    const slash = body.split('/').map(part => part.trim())
    if (slash.length > 2 || (slash.length === 2 && body.includes(','))) return null
    const components = (body.includes(',') ? body.split(',') : slash[0]!.split(/\s+/)).map(part => part.trim())
    let alphaToken = slash[1]
    if (body.includes(',') && components.length === 4 && alphaToken === undefined) alphaToken = components.pop()
    if (components.length !== 3) return null
    if (body.includes(',') && components.some(token => token.endsWith('%')) && !components.every(token => token.endsWith('%'))) return null
    const channel = (token: string): number | null => {
      const percent = token.endsWith('%')
      const number = parseCssNumber(token, percent)
      if (number === null) return null
      const resolved = percent ? number * 2.55 : number
      return Math.max(0, Math.min(255, resolved))
    }
    const channels = components.map(channel)
    if (channels.some(component => component === null)) return null
    const alpha = parseAlpha(alphaToken)
    if (alpha === null) return null
    return [channels[0]!, channels[1]!, channels[2]!, alpha]
  }

  const hsl = value.match(/^hsla?\((.*)\)$/)
  if (hsl) {
    const body = hsl[1]!.trim()
    const slash = body.split('/').map(part => part.trim())
    if (slash.length > 2 || (slash.length === 2 && body.includes(','))) return null
    const components = (body.includes(',') ? body.split(',') : slash[0]!.split(/\s+/)).map(part => part.trim())
    let alphaToken = slash[1]
    if (body.includes(',') && components.length === 4 && alphaToken === undefined) alphaToken = components.pop()
    if (components.length !== 3 || (body.includes(',') && (!components[1]!.endsWith('%') || !components[2]!.endsWith('%')))) return null
    const hue = parseCssHue(components[0]!)
    const saturation = parseCssNumber(components[1]!, components[1]!.endsWith('%'))
    const lightness = parseCssNumber(components[2]!, components[2]!.endsWith('%'))
    const alpha = parseAlpha(alphaToken)
    if (hue === null || saturation === null || lightness === null || alpha === null) return null
    const s = Math.max(0, saturation) / 100
    const l = lightness / 100
    const chroma = (1 - Math.abs(2 * l - 1)) * s
    const h = ((hue % 360) + 360) % 360 / 60
    const x = chroma * (1 - Math.abs(h % 2 - 1))
    const [r1, g1, b1] = h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0] : h < 3 ? [0, chroma, x] : h < 4 ? [0, x, chroma] : h < 5 ? [x, 0, chroma] : [chroma, 0, x]
    const m = l - chroma / 2
    const channels = [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255]
    if (channels.some(channel => !Number.isFinite(channel))) return null
    return [
      Math.max(0, Math.min(255, channels[0]!)),
      Math.max(0, Math.min(255, channels[1]!)),
      Math.max(0, Math.min(255, channels[2]!)),
      alpha,
    ]
  }

  return null
}

/** CSS hue angle → degrees. Bare numbers and `deg` are degrees; the other
 * units follow CSS Color 4. Reject trailing junk instead of parseFloat's
 * dangerous partial parse (for example, treating `0.5turn` as 0.5 degrees). */
function parseCssHue(token: string): number | null {
  const match = token.trim().match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)?$/i)
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  let degrees = value
  switch (match[2]?.toLowerCase()) {
    case 'grad': degrees *= 0.9; break
    case 'rad': degrees *= 180 / Math.PI; break
    case 'turn': degrees *= 360; break
  }
  return Number.isFinite(degrees) ? degrees : null
}

function parseAlpha(token: string | undefined): number | null {
  if (token === undefined) return 1
  const percent = token.endsWith('%')
  const value = parseCssNumber(token, percent)
  if (value === null) return null
  const alpha = percent ? value / 100 : value
  return Math.max(0, Math.min(1, alpha))
}

function parseCssNumber(token: string, percent: boolean): number | null {
  const pattern = percent
    ? /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%$/i
    : /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i
  if (!pattern.test(token)) return null
  const value = Number(percent ? token.slice(0, -1) : token)
  return Number.isFinite(value) ? value : null
}

/** Composite a concrete CSS color over a concrete background. */
export function compositeCssColor(color: string, background: string): [number, number, number] | null {
  const fg = tryParseCssColor(color)
  if (!fg) return null
  if (fg[3] === 1) return [fg[0], fg[1], fg[2]]
  const bg = tryParseCssColor(background)
  if (!bg) return null
  const bgAlpha = bg[3]
  const outAlpha = fg[3] + bgAlpha * (1 - fg[3])
  if (outAlpha <= 0) return null
  // Clamp: the blend can overshoot 255 by a rounding error (`#0F05` over white).
  return [0, 1, 2].map(index =>
    Math.min(255, Math.max(0, (fg[index]! * fg[3] + bg[index]! * bgAlpha * (1 - fg[3])) / outAlpha)),
  ) as [number, number, number]
}

/** WCAG 2.x relative luminance of an sRGB hex color. */
export function wcagRelativeLuminance(hex: string): number | null {
  const rgb = tryParseHex(hex)
  return rgb ? srgbRelativeLuminance(rgb) : null
}

/** WCAG 2.x contrast ratio between two hex colors (1..21), or null when
 * either color is not a parseable hex. */
export function wcagContrastRatio(a: string, b: string): number | null {
  const la = wcagRelativeLuminance(a)
  const lb = wcagRelativeLuminance(b)
  if (la === null || lb === null) return null
  return luminanceContrastRatio(la, lb)
}

/** Contrast for concrete CSS colors after alpha compositing. The background
 * itself is composited over `canvas`; foreground is then composited over the
 * resolved background, matching SVG paint order. */
export function wcagCssContrastRatio(foreground: string, background: string, canvas = '#ffffff'): number | null {
  const resolvedBackground = compositeCssColor(background, canvas)
  if (!resolvedBackground) return null
  const backgroundHex = toHex(...resolvedBackground)
  const resolvedForeground = compositeCssColor(foreground, backgroundHex)
  if (!resolvedForeground) return null
  return wcagContrastRatio(toHex(...resolvedForeground), backgroundHex)
}
