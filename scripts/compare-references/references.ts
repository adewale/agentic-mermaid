// The pinned reference renderers (references.json) and where each is checked
// out: the directory its `directoryEnv` names, else a sibling of this checkout
// named after it (as `reference:mermaid` puts ../mermaid-reference).
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dir, '..', '..')

export interface Reference {
  id: string
  label: string
  repository: string
  version: string
  commit: string
  directoryEnv: string
  install: string[]
  /** A file the install creates; present means installed. */
  installed?: string
  outputs: ('svg' | 'terminal')[]
}

export const REFERENCES: Reference[] = JSON.parse(readFileSync(join(import.meta.dir, 'references.json'), 'utf8')).references

export const referenceDirectory = (reference: Reference): string =>
  resolve(process.env[reference.directoryEnv] || join(ROOT, '..', reference.id))

/** Mermaid's pin and the npm install `reference:mermaid` makes. */
export const MERMAID_PIN: { version: string; commit: string } = JSON.parse(readFileSync(join(ROOT, 'docs/project/upstream-mermaid-policy.json'), 'utf8')).pin
export const mermaidReferenceDirectory = (): string => resolve(process.env.MERMAID_REFERENCE_DIR || join(ROOT, '..', 'mermaid-reference'))

export function git(args: string[], cwd: string): { ok: boolean; out: string } {
  const r = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' } })
  return { ok: r.exitCode === 0, out: (r.exitCode === 0 ? r.stdout : r.stderr).toString().trim() }
}

/** The checkout's HEAD commit, or undefined when the directory is not one. */
export const headCommit = (directory: string): string | undefined => {
  if (!existsSync(directory)) return undefined
  const head = git(['rev-parse', 'HEAD'], directory)
  return head.ok ? head.out : undefined
}
