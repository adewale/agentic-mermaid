#!/usr/bin/env bun
// npm runs this before it packs (`prepack`). npm publish builds first
// (`prepublishOnly`); a bare `npm pack` does not, and on an unbuilt or
// since-edited checkout it would pack no dist, or a dist that no longer
// matches the source. This refuses such a pack and builds nothing.
// `npm pack --ignore-scripts` skips it, for inspecting a checkout as it is.

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { BUILD_GRAPHS } from './verify-publish-package.ts'

const NODE_GRAPH = 'dist/metafile-node.json'

interface PackageJson {
  main?: string
  types?: string
  bin?: Record<string, string>
  exports?: Record<string, string | Record<string, string>>
}

/** Why `root`'s dist cannot be packed: a file the package names is missing,
 * or a build input a metafile records is gone or changed since that build. */
export function packageBuildProblems(root: string): string[] {
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as PackageJson
  const targets = new Set<string>()
  for (const target of [packageJson.main, packageJson.types, ...Object.values(packageJson.bin ?? {})]) if (target) targets.add(target)
  for (const entry of Object.values(packageJson.exports ?? {})) for (const target of typeof entry === 'string' ? [entry] : Object.values(entry)) targets.add(target)
  const problems = [...targets].map(target => target.replace(/^\.\//, '')).filter(path => path.startsWith('dist/') && !existsSync(join(root, path))).sort().map(path => `missing ${path}`)
  for (const graph of BUILD_GRAPHS) if (!existsSync(join(root, graph))) problems.push(`missing ${graph}`)
  if (problems.length) return problems
  // The Node build reads its inputs as written (the browser builds transform
  // theirs as they load them), so its metafile records each input's size.
  // The build regenerates some inputs between its steps, so an input counts
  // as edited when its size differs or it is newer than the last build step.
  const built = Math.max(...BUILD_GRAPHS.map(graph => statSync(join(root, graph)).mtimeMs))
  const { inputs } = JSON.parse(readFileSync(join(root, NODE_GRAPH), 'utf8')) as { inputs: Record<string, { bytes: number }> }
  for (const [input, { bytes }] of Object.entries(inputs)) {
    if (input.includes('node_modules/') || input.includes(':')) continue
    const file = join(root, input)
    const stat = existsSync(file) ? statSync(file) : undefined
    if (!stat) problems.push(`${input} is gone since the build`)
    else if (stat.size !== bytes || stat.mtimeMs > built) problems.push(`${input} changed since the build`)
  }
  return problems
}

if (import.meta.main) {
  const problems = packageBuildProblems(join(import.meta.dir, '..', '..'))
  if (problems.length) {
    console.error(`Refusing to pack: dist is missing or stale. Run \`bun run build\` first.\n${problems.slice(0, 20).map(problem => `  ${problem}`).join('\n')}${problems.length > 20 ? `\n  … and ${problems.length - 20} more` : ''}`)
    process.exit(1)
  }
}
