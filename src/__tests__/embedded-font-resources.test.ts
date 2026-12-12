import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  verifyEmbeddedFontResourceFiles,
  type EmbeddedFontResourceFile,
} from '../agent/embedded-font-resources.ts'
import { ResourceResolutionError } from '../node-resource-resolver.ts'
import { createExtensionIdentity } from '../shared/extension-identity.ts'
import type { ResourceManifest } from '../resource-manifest.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const temp = useTempDirs()

function fixture(): {
  manifest: ResourceManifest
  files: EmbeddedFontResourceFile[]
  fontBytes: Uint8Array
  fontSource: string
} {
  const root = temp.dir('agentic-mermaid-embedded-fixture-')
  const fontBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x07])
  const fontSource = join(root, 'opaque-font-asset')
  const licenseSource = join(root, 'opaque-license-asset')
  writeFileSync(fontSource, fontBytes)
  writeFileSync(licenseSource, 'fixture licence')
  const manifest: ResourceManifest = {
    version: 1,
    resources: [{
      identity: createExtensionIdentity({
        id: 'resource:test/embedded.ttf',
        kind: 'resource',
        version: '1.0.0',
        provenance: { owner: 'test', source: 'embedded-fixture' },
      }),
      path: 'assets/fonts/embedded.ttf',
      mediaType: 'font/ttf',
      sha256: createHash('sha256').update(fontBytes).digest('hex'),
      bytes: fontBytes.byteLength,
      license: { spdx: 'OFL-1.1', noticePath: 'assets/fonts/FONT-LICENSES.md' },
      required: true,
      network: 'forbidden',
    }],
  }
  return {
    manifest,
    files: [
      { manifestPath: 'assets/fonts/embedded.ttf', embeddedPath: fontSource },
      { manifestPath: 'assets/fonts/FONT-LICENSES.md', embeddedPath: licenseSource },
    ],
    fontBytes,
    fontSource,
  }
}

function expectCode(run: () => unknown, code: ResourceResolutionError['code']): void {
  try {
    run()
    throw new Error(`expected ${code}`)
  } catch (error) {
    expect(error).toBeInstanceOf(ResourceResolutionError)
    expect((error as ResourceResolutionError).code).toBe(code)
  }
}

describe('compiled-host embedded font resources', () => {
  test('materializes opaque host paths and returns only manifest-verified snapshots', () => {
    const { manifest, files, fontBytes, fontSource } = fixture()
    const result = verifyEmbeddedFontResourceFiles(manifest, files)
    expect(result.diagnostics).toEqual([])
    expect(result.resources).toHaveLength(1)

    writeFileSync(fontSource, new Uint8Array(fontBytes.byteLength).fill(0xff))
    expect(result.resources[0]!.readBytes()).toEqual(fontBytes)
  })

  test('fails closed for missing required bytes, licence closure, and digest drift', () => {
    const missingFont = fixture()
    expectCode(
      () => verifyEmbeddedFontResourceFiles(missingFont.manifest, missingFont.files.slice(1)),
      'RESOURCE_MISSING',
    )

    const missingLicense = fixture()
    expectCode(
      () => verifyEmbeddedFontResourceFiles(missingLicense.manifest, missingLicense.files.slice(0, 1)),
      'RESOURCE_LICENSE_NOTICE_MISSING',
    )

    const changed = fixture()
    writeFileSync(changed.fontSource, new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x08]))
    expectCode(
      () => verifyEmbeddedFontResourceFiles(changed.manifest, changed.files),
      'RESOURCE_DIGEST_MISMATCH',
    )
  })

  test('rejects undeclared and duplicate embedded paths', () => {
    const undeclared = fixture()
    expectCode(
      () => verifyEmbeddedFontResourceFiles(undeclared.manifest, [
        ...undeclared.files,
        { manifestPath: 'assets/fonts/unlisted.ttf', embeddedPath: undeclared.fontSource },
      ]),
      'UNKNOWN_RESOURCE',
    )

    const duplicate = fixture()
    expectCode(
      () => verifyEmbeddedFontResourceFiles(duplicate.manifest, [
        ...duplicate.files,
        duplicate.files[0]!,
      ]),
      'INVALID_RESOURCE_MANIFEST',
    )
  })
  // A process killed mid-verification leaves its materialized root; a later
  // verification removes this user's roots untouched for an hour and leaves
  // a live verification's root alone.
  test('removes the roots of verifications killed part-way', () => {
    const { manifest, files } = fixture()
    const tmp = temp.dir('am-embedded-tmp-')
    const abandoned = join(tmp, 'agentic-mermaid-embedded-resources-killed')
    const live = join(tmp, 'agentic-mermaid-embedded-resources-live')
    for (const root of [abandoned, live]) {
      mkdirSync(join(root, 'assets', 'fonts'), { recursive: true })
      writeFileSync(join(root, 'assets', 'fonts', 'embedded.ttf'), 'partial')
    }
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
    utimesSync(abandoned, twoHoursAgo, twoHoursAgo)
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }
    Object.assign(process.env, { TMPDIR: tmp, TEMP: tmp, TMP: tmp })
    try {
      expect(verifyEmbeddedFontResourceFiles(manifest, files).resources).toHaveLength(1)
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
    expect(existsSync(abandoned)).toBe(false)
    expect(readdirSync(tmp)).toEqual(['agentic-mermaid-embedded-resources-live'])
  })
})
