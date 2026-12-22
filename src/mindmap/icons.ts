import { LOCAL_ICON_PROGRAMS, iconPathLiteral, type CuratedIconPath } from '../shared/curated-icon-programs.ts'
import { resolveArchitectureIcon, resolveArchitectureIconProgram } from '../architecture/icons.ts'

export interface MindmapIconGlyph {
  viewBox: '0 0 24 24'
  paths: readonly string[]
  source: 'bundled-symbol' | '@iconify-json/mdi@1.2.3'
}

const LOCAL_ICONS: Readonly<Record<string, readonly string[]>> = Object.freeze(Object.fromEntries(Object.entries(LOCAL_ICON_PROGRAMS).map(([name, programs]) => [name, Object.freeze(programs.map(iconPathLiteral))])))

/**
 * Resolve only bounded local data. Font-awesome/MDI class spellings normalize
 * to semantic names; no ambient font, network, filesystem, or dynamic import
 * can affect the resulting SVG.
 */
function resolveMindmapIconSource<T>(raw: string, use: (glyph: MindmapIconGlyph, programs: readonly CuratedIconPath[] | undefined) => T): T | null {
  const tokens = raw.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const meaningful = tokens.findLast(token => !['fa', 'fas', 'far', 'fab', 'mdi'].includes(token)) ?? ''
  const name = meaningful.replace(/^(?:fa-|mdi-)/, '')
  const localName = name === 'book-open' ? 'book' : name === 'skull-outline' ? 'skull' : name
  const local = LOCAL_ICONS[localName]
  if (local) return use({ viewBox: '0 0 24 24', paths: local, source: 'bundled-symbol' }, Object.hasOwn(LOCAL_ICON_PROGRAMS, localName) ? LOCAL_ICON_PROGRAMS[localName as keyof typeof LOCAL_ICON_PROGRAMS] : undefined)

  const architecture = resolveArchitectureIcon(raw) ?? resolveArchitectureIcon(`mdi:${name}`)
  return architecture
    ? use({ viewBox: architecture.viewBox, paths: [architecture.path], source: architecture.source }, [resolveArchitectureIconProgram(architecture.canonicalName)!])
    : null
}

export function resolveMindmapIcon(raw: string): MindmapIconGlyph | null {
  return resolveMindmapIconSource(raw, glyph => glyph)
}

/** Numeric and literal events selected by the original resolver itself. */
export function resolveMindmapIconArtwork(raw: string): Readonly<{ glyph: MindmapIconGlyph; programs: readonly CuratedIconPath[] }> | null {
  return resolveMindmapIconSource(raw, (glyph, programs) => programs ? Object.freeze({ glyph, programs }) : null)
}
