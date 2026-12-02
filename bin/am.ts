#!/usr/bin/env bun
import architectsDaughter from '../assets/fonts/ArchitectsDaughter.ttf' with { type: 'file' }
import caveat from '../assets/fonts/Caveat.ttf' with { type: 'file' }
import dejaVuSansBold from '../assets/fonts/DejaVuSans-Bold.ttf' with { type: 'file' }
import dejaVuSans from '../assets/fonts/DejaVuSans.ttf' with { type: 'file' }
import ebGaramond from '../assets/fonts/EBGaramond.ttf' with { type: 'file' }
import fontLicenses from '../assets/fonts/FONT-LICENSES.md' with { type: 'file' }
import interBold from '../assets/fonts/Inter-Bold.ttf' with { type: 'file' }
import interMedium from '../assets/fonts/Inter-Medium.ttf' with { type: 'file' }
import interRegular from '../assets/fonts/Inter-Regular.ttf' with { type: 'file' }
import interSemiBold from '../assets/fonts/Inter-SemiBold.ttf' with { type: 'file' }
import notoEmoji from '../assets/fonts/NotoEmoji-Regular.ttf' with { type: 'file' }
import shareTechMono from '../assets/fonts/ShareTechMono.ttf' with { type: 'file' }
import { registerEmbeddedFontResourceFiles } from '../src/agent/embedded-font-resources.ts'
import { dependencyStartupMessage } from './dependency-error.ts'
import { SOURCE_TOOL_CHILD_ARG } from '../src/mcp/source-worker-limits.ts'

function bundledFilePath(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Bun file imports must resolve to a bundled path')
  return value
}

// Bun rewrites file imports to opaque `/$bunfs/...` paths in a compiled
// executable. Preserve the canonical manifest paths alongside them so the PNG
// host can reconstruct and verify the complete offline resource closure.
registerEmbeddedFontResourceFiles([
  { manifestPath: 'assets/fonts/Inter-Regular.ttf', embeddedPath: bundledFilePath(interRegular) },
  { manifestPath: 'assets/fonts/Inter-Medium.ttf', embeddedPath: bundledFilePath(interMedium) },
  { manifestPath: 'assets/fonts/Inter-SemiBold.ttf', embeddedPath: bundledFilePath(interSemiBold) },
  { manifestPath: 'assets/fonts/Inter-Bold.ttf', embeddedPath: bundledFilePath(interBold) },
  { manifestPath: 'assets/fonts/Caveat.ttf', embeddedPath: bundledFilePath(caveat) },
  { manifestPath: 'assets/fonts/EBGaramond.ttf', embeddedPath: bundledFilePath(ebGaramond) },
  { manifestPath: 'assets/fonts/ArchitectsDaughter.ttf', embeddedPath: bundledFilePath(architectsDaughter) },
  { manifestPath: 'assets/fonts/ShareTechMono.ttf', embeddedPath: bundledFilePath(shareTechMono) },
  { manifestPath: 'assets/fonts/DejaVuSans.ttf', embeddedPath: bundledFilePath(dejaVuSans) },
  { manifestPath: 'assets/fonts/DejaVuSans-Bold.ttf', embeddedPath: bundledFilePath(dejaVuSansBold) },
  { manifestPath: 'assets/fonts/NotoEmoji-Regular.ttf', embeddedPath: bundledFilePath(notoEmoji) },
  { manifestPath: 'assets/fonts/FONT-LICENSES.md', embeddedPath: bundledFilePath(fontLicenses) },
])

if (process.argv.includes(SOURCE_TOOL_CHILD_ARG) && process.send) {
  await import('../src/mcp/source-supervisor.ts')
} else try {
  const entry = await import('../src/cli/run-entrypoint.ts')
  const code = await entry.runAmCli(process.argv.slice(2)); if (code !== 0) process.exit(code)
} catch (error) {
  process.stderr.write(`agentic-mermaid: ${dependencyStartupMessage(error)}\n`)
  process.exit(1)
}
