import type { RenderRequestReceipt } from '../render-contract.ts'
import type { PngRuntimeProvenance } from '../png-contract.ts'
import type { PngLegibilityWarning } from './png-legibility-warnings.ts'

export interface PngFontWarning {
  code: 'PNG_FONT_COVERAGE'
  script: string
  chars: string[]
  message: string
}

/** Every structured warning a PNG raster can carry: glyph coverage plus the
 * BELOW_READABLE_SIZE legibility gate. All flat records, code-discriminated. */
export type PngRasterWarning = PngFontWarning | PngLegibilityWarning

export interface PngRasterResult {
  png: Uint8Array
  warnings: PngRasterWarning[]
  /** Receipt from the same resolved graphical request that produced the PNG. */
  receipt: RenderRequestReceipt
  /** Artifact/runtime provenance, separate from the logical request receipt. */
  runtime: PngRuntimeProvenance
}

export interface PngFontWarningOptions {
  /**
   * How system fonts entered the coverage check: `loaded` when they could
   * draw text and the installed set was checked, `unknown` when every
   * installed font was loaded but the set cannot be reproduced (the outcome
   * is machine-dependent), `unavailable` when fallback was allowed but the
   * installed set cannot be enumerated (none was used), `not-loaded` when
   * they were disabled or the substrate has none. Omitted means `not-loaded`.
   */
  readonly systemFonts?: 'loaded' | 'unknown' | 'unavailable' | 'not-loaded'
  /** Scripts an installed system font would cover had fallback been allowed. */
  readonly coveredBySystemFonts?: ReadonlySet<string>
  /** Scripts an installed system font covers but could not be prepared to draw. */
  readonly unpreparedBySystemFonts?: ReadonlySet<string>
}

export function buildPngFontWarnings(
  uncovered: readonly { script: string; chars: string[] }[],
  options: PngFontWarningOptions = {},
): PngFontWarning[] {
  return uncovered.map(({ script, chars }) => {
    const examples = chars.slice(0, 5).join(' ')
    const unprepared = options.unpreparedBySystemFonts?.has(script) ?? false
    const sources = unprepared ? 'loaded' : options.systemFonts === 'loaded' ? 'bundled, caller-provided or installed system' : 'known loaded'
    const unenumerated = options.systemFonts === 'unavailable'
      ? ' Installed system fonts cannot be enumerated on this platform, so none were used.'
      : options.systemFonts === 'unknown'
        ? ' They are absent from bundled/caller-provided fonts; an installed system font may cover them, so final shaping is machine-dependent.'
        : ''
    const colorEmoji = script === 'emoji'
      ? ' The rasterizer draws outline glyphs only, so color-bitmap emoji fonts (such as Noto Color Emoji) do not count; use a monochrome outline face. Bundled Noto Emoji covers standard emoji.'
      : ''
    const systemRemedy = options.coveredBySystemFonts?.has(script)
      ? ' An installed system font covers them: omit loadSystemFonts: false (CLI: --no-system-fonts) to use it, at the cost of output that depends on the host\'s fonts.'
      : ''
    const unpreparedNote = unprepared
      ? ' An installed system font covers them, but it could not be linked or copied for the rasterizer, so it was not used.'
      : ''
    return {
      code: 'PNG_FONT_COVERAGE' as const,
      script,
      chars: [...chars],
      message: `no ${sources} face covers ${chars.length} ${script} character${chars.length === 1 ? '' : 's'} (${examples}) in one grapheme cluster. They may draw as tofu or fail to shape as one grapheme.${unenumerated}${unpreparedNote}${colorEmoji} Supply fontDirs (CLI: --font-dirs <dir>) with a face that covers the cluster.${systemRemedy}`,
    }
  })
}
