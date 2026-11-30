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
   * How system fonts entered the coverage check: `loaded` when the rasterizer
   * loaded them and the check included them, `unknown` when they were loaded
   * but their set could not be reproduced (the outcome is machine-dependent),
   * `not-loaded` otherwise. Omitted means `not-loaded`.
   */
  readonly systemFonts?: 'loaded' | 'unknown' | 'not-loaded'
  /** Scripts an installed, unloaded system font would cover. */
  readonly coveredBySystemFonts?: ReadonlySet<string>
}

export function buildPngFontWarnings(
  uncovered: readonly { script: string; chars: string[] }[],
  options: PngFontWarningOptions = {},
): PngFontWarning[] {
  return uncovered.map(({ script, chars }) => {
    const examples = chars.slice(0, 5).join(' ')
    const sources = options.systemFonts === 'loaded' ? 'bundled, caller-provided or installed system' : 'known loaded'
    const outcome = options.systemFonts === 'unknown'
      ? ' They are absent from bundled/caller-provided fonts; an installed system font may cover them, so final shaping is machine-dependent.'
      : ' They may draw as tofu or fail to shape as one grapheme.'
    const colorEmoji = script === 'emoji'
      ? ' The rasterizer draws outline glyphs only, so color-bitmap emoji fonts (such as Noto Color Emoji) do not count; use a monochrome outline face. The native renderer bundles Noto Emoji, which covers standard emoji.'
      : ''
    const systemRemedy = options.coveredBySystemFonts?.has(script)
      ? ' An installed system font covers them: set loadSystemFonts: true (CLI: --system-fonts) to use it, at the cost of machine-dependent output.'
      : ''
    return {
      code: 'PNG_FONT_COVERAGE' as const,
      script,
      chars: [...chars],
      message: `no ${sources} face covers ${chars.length} ${script} character${chars.length === 1 ? '' : 's'} (${examples}) in one grapheme cluster.${outcome}${colorEmoji} Supply fontDirs (CLI: --font-dirs <dir>) with a face that covers the cluster.${systemRemedy}`,
    }
  })
}
