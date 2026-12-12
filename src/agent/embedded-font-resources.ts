import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import {
  NodeResourceResolver,
  ResourceResolutionError,
  type InstalledResourceVerification,
  type ResourceResolutionCode,
} from '../node-resource-resolver.ts'
import { snapshotResourceManifest, type ResourceManifest } from '../resource-manifest.ts'
import { registeredEmbeddedFontResourceFiles, type EmbeddedFontResourceFile } from './embedded-font-registry.ts'

export { registerEmbeddedFontResourceFiles, type EmbeddedFontResourceFile } from './embedded-font-registry.ts'

const ROOT_PREFIX = 'agentic-mermaid-embedded-resources-'
/** Verification holds its root for milliseconds; one this old was abandoned. */
const ABANDONED_ROOT_MS = 60 * 60 * 1000

/**
 * Remove the roots of verifications whose process died before its `finally`
 * ran (killed mid-verification). Every version of this module holds its root
 * only during one synchronous verification, so a root of this user's
 * untouched for an hour is in use by no one: a process stopped that long
 * mid-verification finds its files gone and fails verification, never
 * loading unverified bytes.
 */
function removeAbandonedRoots(): void {
  const now = Date.now()
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined
  let names: string[]
  try {
    names = readdirSync(tmpdir())
  } catch {
    return
  }
  for (const name of names) {
    if (!name.startsWith(ROOT_PREFIX)) continue
    const path = join(tmpdir(), name)
    try {
      const stat = lstatSync(path)
      if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid) || now - stat.mtimeMs <= ABANDONED_ROOT_MS) continue
      rmSync(path, { recursive: true, force: true })
    } catch {
      // Removed by another process meanwhile.
    }
  }
}

interface ManifestPathOwner {
  readonly resourceId: string
  readonly missingCode: Extract<ResourceResolutionCode, 'RESOURCE_MISSING' | 'RESOURCE_LICENSE_NOTICE_MISSING'>
}

/**
 * Reconstruct a private manifest-shaped package root from opaque embedded-file
 * paths, then delegate every trust decision to NodeResourceResolver. The
 * resolver snapshots verified bytes before this temporary root is removed, so
 * downstream rasterization never reads an unverified embedded path directly.
 */
export function verifyEmbeddedFontResourceFiles(
  manifest: ResourceManifest,
  files: readonly EmbeddedFontResourceFile[],
): InstalledResourceVerification {
  const snapshot = snapshotResourceManifest(manifest)
  const pathOwners = new Map<string, ManifestPathOwner>()
  for (const entry of snapshot.resources) {
    pathOwners.set(entry.path, { resourceId: entry.identity.id, missingCode: 'RESOURCE_MISSING' })
    if (!pathOwners.has(entry.license.noticePath)) {
      pathOwners.set(entry.license.noticePath, {
        resourceId: entry.identity.id,
        missingCode: 'RESOURCE_LICENSE_NOTICE_MISSING',
      })
    }
  }

  removeAbandonedRoots()
  const root = mkdtempSync(join(tmpdir(), ROOT_PREFIX))
  try {
    const materialized = new Set<string>()
    for (const file of files) {
      const owner = pathOwners.get(file.manifestPath)
      if (!owner) {
        throw new ResourceResolutionError(
          'UNKNOWN_RESOURCE',
          file.manifestPath,
          `embedded path is not declared by the font resource manifest: ${file.manifestPath}`,
        )
      }
      if (materialized.has(file.manifestPath)) {
        throw new ResourceResolutionError(
          'INVALID_RESOURCE_MANIFEST',
          owner.resourceId,
          `duplicate embedded path: ${file.manifestPath}`,
        )
      }

      let bytes: Uint8Array
      try {
        bytes = readFileSync(file.embeddedPath)
      } catch {
        throw new ResourceResolutionError(
          owner.missingCode,
          owner.resourceId,
          `embedded source is unavailable for declared path: ${file.manifestPath}`,
        )
      }
      const target = join(root, file.manifestPath)
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      writeFileSync(target, bytes, { flag: 'wx', mode: 0o400 })
      materialized.add(file.manifestPath)
    }

    return new NodeResourceResolver(root, snapshot).verifyInstalled()
  } finally {
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {
      // Cleanup must not mask the resource verifier's stable failure code.
    }
  }
}

/** Verify the binary host's registered closure, if this is such a host. */
export function verifyRegisteredEmbeddedFontResources(
  manifest: ResourceManifest,
): InstalledResourceVerification | undefined {
  const registeredFiles = registeredEmbeddedFontResourceFiles()
  return registeredFiles ? verifyEmbeddedFontResourceFiles(manifest, registeredFiles) : undefined
}
