import { safeCssFontFamily } from './css-font.ts'
import { syntaxError } from './syntax-error.ts'

/** Recognize inert family data without decoding or admitting it to SVG/CSS.
 * Legacy source can retain Unicode and CSS escapes beyond the emission grammar. */
function inertFamilySpelling(value: string): 'literal' | 'inherited' | undefined {
  const escaped = value.replace(/\\(?:[0-9a-f]{1,6}[ \t]?|[^0-9a-f\r\n\f])/gi, 'x').trim()
  if (escaped.includes('\\')) return undefined
  const literals = escaped.replace(/"[^"\x00-\x1f\x7f-\x9f]*"|'[^'\x00-\x1f\x7f-\x9f]*'/g, 'x')
  if (literals.split(',').every(name => name.trim().length > 0 && /^[A-Za-z0-9_ \t\u00a0-\uffff-]+$/.test(name))) return 'literal'
  // Only the already-supported whole var() structure, bounded by input size.
  const variable = value.length <= 256 && /^var\(\s*(--[\w-]+)\s*,\s*(.*)\)$/i.exec(escaped)
  if (!variable) return undefined
  const fallback = inertFamilySpelling(variable[2]!)
  return fallback && (variable[1] === '--font' ? 'inherited' : fallback)
}

/** Local text is prepared before CSS exists. Relative values inherit the
 * captured diagram authority; external variables use a concrete fallback.
 * A host-dependent value projects to that authority and verify names the loss. */
export function authoredNodeFontFamily(value: string | undefined, onProjection?: (reason: string) => void): string | undefined {
  if (value === undefined) return undefined
  const project = (reason: string): undefined => { onProjection?.(reason); return undefined }
  const safe = safeCssFontFamily(value)
  const inert = safe === undefined ? inertFamilySpelling(value) : undefined
  if (inert === 'inherited') return undefined
  if (inert === 'literal') return project('the literal family spelling is outside the portable font grammar; the captured diagram font is used')
  if (safe === undefined) throw syntaxError({
    what: `Invalid font-family ${JSON.stringify(value)}`,
    expectedForm: 'a safe non-fetching CSS family or family stack',
    example: 'style A font-family:monospace',
  })
  let family = safe
  // Each fallback is a strict substring of the at-most-256-character input.
  while (true) {
    if (/^(?:inherit|unset|revert|revert-layer)$/i.test(family)) return undefined
    if (/^initial$/i.test(family)) return project('the platform-defined initial font is unavailable before layout; the captured diagram font is used')
    const variable = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.*))?\)$/i.exec(family)
    if (variable) {
      if (variable[1] === '--font') return undefined
      const fallback = variable[2] && safeCssFontFamily(variable[2])
      if (!fallback) return project('an external font variable has no concrete fallback; the captured diagram font is used')
      family = fallback
      continue
    }
    const unquoted = family.replace(/'[^']*'/g, '')
    if (unquoted.includes('(') || /(?:^|,)\s*(?:inherit|initial|unset|revert|revert-layer)\s*(?:,|$)/i.test(unquoted)) {
      return project('the font expression cannot be resolved before layout; the captured diagram font is used')
    }
    // This face is already shipped to the PNG host. Named stacks stay authored.
    return /^(?:ui-)?monospace\s*(?:,|$)/i.test(family) ? `'Share Tech Mono', ${family}` : family
  }
}
