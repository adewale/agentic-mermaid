import { resolveMindmapIconSource, type MindmapIconGlyph } from '../../mindmap/icons.ts'
import { LOCAL_ICON_PROGRAMS, MDI_ICON_PROGRAMS, type CuratedIconPath } from '../../shared/curated-icon-programs.ts'

const localPrograms: Readonly<Record<string, readonly CuratedIconPath[]>> = LOCAL_ICON_PROGRAMS
const architecturePrograms: Readonly<Record<string, CuratedIconPath>> = MDI_ICON_PROGRAMS

/** Numeric artwork follows the original resolver's exact selected key. The
 * ordinary literal renderer never imports the command programme. */
export function resolveMindmapIconArtwork(raw: string): Readonly<{ glyph: MindmapIconGlyph; programs: readonly CuratedIconPath[] }> | null {
  return resolveMindmapIconSource(raw, (glyph, key) => {
    if (key === undefined) return null
    const programs = key.startsWith('mdi:') ? [architecturePrograms[key.slice(4)]!] : localPrograms[key]
    return programs ? Object.freeze({ glyph, programs }) : null
  })
}
