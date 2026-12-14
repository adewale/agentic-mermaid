// ============================================================================
// reference:renderers — check out and install the pinned reference renderers
// that `compare:references` draws beside ours (references.json).
//
// Each one goes to the directory its `directoryEnv` names, else a sibling of
// this checkout named after it. Re-running is cheap: a clean checkout already
// at its pin with its install present is left alone. An existing checkout is
// moved to the pin in place, never deleted; a directory that is not a
// checkout of the recorded repository, or one with local changes, is refused.
// Mermaid itself is installed by `bun run reference:mermaid`.
//
//   bun run reference:renderers [id...]
// ============================================================================

import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { git, headCommit, REFERENCES, referenceDirectory, type Reference } from './references.ts'

const sameRepository = (url: string, repository: string) =>
  url.replace(/\.git$/, '').replace(/^git@github\.com:/, 'https://github.com/') === repository

function setup(reference: Reference): string | undefined {
  const directory = referenceDirectory(reference)
  const at = `${reference.label} ${reference.version} (${reference.commit.slice(0, 9)})`
  if (existsSync(directory) && readdirSync(directory).length) {
    const toplevel = git(['rev-parse', '--show-toplevel'], directory)
    if (!toplevel.ok) return `${directory} is not empty and is not a git checkout; move it or set ${reference.directoryEnv}`
    const origin = git(['remote', 'get-url', 'origin'], directory)
    if (!origin.ok || !sameRepository(origin.out, reference.repository)) return `${directory} is a checkout of '${origin.out || 'no origin'}', not ${reference.repository}; move it or set ${reference.directoryEnv}`
    if (git(['status', '--porcelain', '--untracked-files=no'], directory).out) return `${directory} has local changes; commit, stash or discard them first`
  } else {
    mkdirSync(directory, { recursive: true })
    console.log(`Cloning ${at} into ${directory}`)
    for (const args of [['init', '-q'], ['remote', 'add', 'origin', reference.repository]]) {
      const r = git(args, directory)
      if (!r.ok) return `git ${args.join(' ')}: ${r.out}`
    }
  }
  let moved = false
  if (headCommit(directory) !== reference.commit) {
    if (!git(['cat-file', '-e', `${reference.commit}^{commit}`], directory).ok) {
      const fetched = git(['fetch', '--no-tags', '--depth', '1', 'origin', reference.commit], directory)
      if (!fetched.ok) return `could not fetch ${reference.commit} from ${reference.repository}: ${fetched.out}`
    }
    const checkout = git(['-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', reference.commit], directory)
    if (!checkout.ok) return `could not check out ${reference.commit}: ${checkout.out}`
    console.log(`${reference.label}: checked out ${at}`)
    moved = true
  } else {
    console.log(`${reference.label}: already at ${at}`)
  }
  if (reference.install.length && (moved || !reference.installed || !existsSync(join(directory, reference.installed)))) {
    console.log(`${reference.label}: ${reference.install.join(' ')}`)
    const r = Bun.spawnSync(reference.install, { cwd: directory, stdout: 'inherit', stderr: 'inherit' })
    if (r.exitCode !== 0) return `${reference.install.join(' ')} failed in ${directory}`
  }
  console.log(`${reference.directoryEnv}=${directory}`)
  return undefined
}

const wanted = process.argv.slice(2)
const unknown = wanted.filter(id => !REFERENCES.some(reference => reference.id === id))
if (unknown.length) {
  console.error(`unknown reference ${unknown.join(', ')}; known: ${REFERENCES.map(reference => reference.id).join(', ')}`)
  process.exit(2)
}
let failed = false
for (const reference of REFERENCES.filter(reference => !wanted.length || wanted.includes(reference.id))) {
  const problem = setup(reference)
  if (problem) { console.error(`reference:renderers: ${reference.label}: ${problem}`); failed = true }
}
console.log('Mermaid itself: bun run reference:mermaid')
if (failed) process.exit(1)
