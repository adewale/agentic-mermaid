import { safeCssFontFamily } from './css-font.ts'
import { syntaxError } from './syntax-error.ts'

/** Local text is prepared before CSS exists. Relative values inherit the
 * captured diagram authority; external variables use a concrete fallback.
 * A host-dependent value projects to that authority and verify names the loss. */
export function authoredNodeFontFamily(value: string | undefined, onProjection?: (reason: string) => void): string | undefined {
  if (value === undefined) return undefined
  const safe = safeCssFontFamily(value)
  if (safe === undefined) throw syntaxError({
    what: `Invalid font-family ${JSON.stringify(value)}`,
    expectedForm: 'a safe non-fetching CSS family or family stack',
    example: 'style A font-family:monospace',
  })
  const project = (reason: string): undefined => { onProjection?.(reason); return undefined }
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
