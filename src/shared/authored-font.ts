import { safeCssFontFamily } from './css-font.ts'
import { syntaxError } from './syntax-error.ts'

/** Local generic monospace labels use a face already shipped to the PNG host.
 * Named stacks remain authored; SVG viewers still supply their own font files. */
export function authoredNodeFontFamily(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const safe = safeCssFontFamily(value)
  if (safe === undefined) throw syntaxError({
    what: `Invalid font-family ${JSON.stringify(value)}`,
    expectedForm: 'a safe non-fetching CSS family or family stack',
    example: 'style A font-family:monospace',
  })
  return /^(?:ui-)?monospace\s*(?:,|$)/i.test(safe) ? `'Share Tech Mono', ${safe}` : safe
}
