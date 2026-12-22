import { MDI_ICON_PROGRAMS, iconPathLiterals, type CuratedIconPath } from '../shared/curated-icon-programs.ts'
// Curated, offline Architecture icon registry.
//
// Paths are a size-bounded subset of Material Design Icons distributed by
// @iconify-json/mdi 1.2.3 (Apache-2.0). Only SVG path data is stored: there is
// no raw SVG, dynamic import, filesystem lookup, or network resolver.

export interface ResolvedArchitectureIcon {
  canonicalName: `mdi:${string}`
  viewBox: '0 0 24 24'
  path: string
  source: '@iconify-json/mdi@1.2.3'
  license: 'Apache-2.0'
}

export const ARCHITECTURE_ICON_LIMITS = Object.freeze({
  maxIcons: 32,
  maxNameBytes: 128,
  maxPathBytes: 4096,
})

const MDI_PATHS = iconPathLiterals(MDI_ICON_PROGRAMS)

type MdiIconName = keyof typeof MDI_PATHS

const COMPATIBILITY_ALIASES: Readonly<Record<string, MdiIconName>> = Object.freeze({
  'logos:aws': 'cloud',
  'logos:aws-lambda': 'function-variant',
  'logos:aws-aurora': 'database',
  'logos:aws-glacier': 'archive',
  'logos:aws-s3': 'harddisk',
  'logos:aws-ec2': 'server',
  'logos:microsoft-azure': 'microsoft-azure',
  'logos:google-cloud': 'google-cloud',
})

const PATH_GRAMMAR = /^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/
const ICON_NAME_GRAMMAR = /^[a-z0-9][a-z0-9:_/-]*$/

function assertRegistryIntegrity(): void {
  const entries = Object.entries(MDI_PATHS)
  if (entries.length > ARCHITECTURE_ICON_LIMITS.maxIcons) throw new Error('Architecture icon registry exceeds maxIcons')
  for (const [name, path] of entries) {
    if (name.length > ARCHITECTURE_ICON_LIMITS.maxNameBytes || !ICON_NAME_GRAMMAR.test(name)) {
      throw new Error(`Unsafe Architecture icon name: ${name}`)
    }
    if (path.length > ARCHITECTURE_ICON_LIMITS.maxPathBytes || !PATH_GRAMMAR.test(path)) {
      throw new Error(`Unsafe or oversized Architecture icon path: ${name}`)
    }
  }
}
assertRegistryIntegrity()

function registryName(icon: string): MdiIconName | undefined {
  const raw = icon.trim().toLowerCase()
  if (!raw || raw.length > ARCHITECTURE_ICON_LIMITS.maxNameBytes || !ICON_NAME_GRAMMAR.test(raw)) return undefined
  const alias = COMPATIBILITY_ALIASES[raw]
  if (alias) return alias
  const candidate = raw.startsWith('mdi:') ? raw.slice(4) : raw.startsWith('mdi/') ? raw.slice(4) : raw
  if (candidate.includes(':') || candidate.includes('/')) return undefined
  return Object.prototype.hasOwnProperty.call(MDI_PATHS, candidate) ? candidate as MdiIconName : undefined
}

export function resolveArchitectureIcon(icon: string): ResolvedArchitectureIcon | null {
  const name = registryName(icon)
  if (!name) return null
  return {
    canonicalName: `mdi:${name}`,
    viewBox: '0 0 24 24',
    path: MDI_PATHS[name],
    source: '@iconify-json/mdi@1.2.3',
    license: 'Apache-2.0',
  }
}

/** Read-only test/docs manifest; callers cannot mutate the registry. */
export function architectureIconManifest(): readonly ResolvedArchitectureIcon[] {
  return Object.keys(MDI_PATHS).sort().map(name => resolveArchitectureIcon(`mdi:${name}`)!)
}

/** The same bounded registry selection, before any literal path consumer. */
export function resolveArchitectureIconProgram(icon: string): CuratedIconPath | null {
  const name = registryName(icon)
  return name ? MDI_ICON_PROGRAMS[name] : null
}
