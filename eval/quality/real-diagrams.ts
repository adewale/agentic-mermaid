// ============================================================================
// Real diagrams: the inputs that decide diagram quality.
//
// A real diagram is one a person drew: an example from the official syntax
// pages at the pinned Mermaid revision (every registered family), or a gate
// fixture taken from a user's issue or from a file in a public repository (its
// text names the issue's github.com URL, or the file's URL at a commit). Generated graphs, stress cases and hand-built fixtures are robustness
// inputs: they guard against crashes and hard defects but do not decide what
// "better" means. See docs/contributing/diagram-quality.md.
// ============================================================================

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { extractOfficialCorpus } from '../shared/official-fences.ts'

export interface RealDiagram { id: string; family?: string; source: string; url?: string }

export const FIXTURES_DIR = resolve(import.meta.dir, '..', 'layout-compare', 'fixtures')
const ISSUE_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues\/\d+|blob\/[0-9a-f]{40}\/[^\s#?]+)/

/** The issue, or repository file at a commit, a fixture was taken from. */
export const issueUrl = (source: string): string | undefined => source.match(ISSUE_URL)?.[0]

/** The pinned official syntax-page examples, one per distinct fence, named
 * `official/<family>:<page>#<index>`. The older twelve-family docs corpus
 * (eval/mermaid-docs-corpus) is a subset of these pages at an earlier
 * revision, so it is not read here. */
export const officialDiagrams = (): RealDiagram[] =>
  extractOfficialCorpus().map(fence => ({ id: `official/${fence.id.replace(':official-syntax/', ':')}`, family: fence.family, source: fence.source }))

/** Every real diagram: the official syntax examples and the fixtures drawn
 * from user issues. `root` names the checkout whose fixtures are read. */
export async function realDiagrams(root = resolve(import.meta.dir, '..', '..')): Promise<RealDiagram[]> {
  const diagrams: RealDiagram[] = officialDiagrams()
  const dir = join(root, 'eval/layout-compare/fixtures')
  for (const name of readdirSync(dir).filter(file => file.endsWith('.mmd')).sort()) {
    const source = readFileSync(join(dir, name), 'utf8')
    const url = issueUrl(source)
    if (url) diagrams.push({ id: `fixture/${name}`, source, url })
  }
  return diagrams
}
