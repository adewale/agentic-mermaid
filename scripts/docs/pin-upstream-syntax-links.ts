// The Mermaid syntax pages in the skill bundle are copied from the pinned
// upstream commit and ship in the npm package. Their relative links point into
// Mermaid's repository (`../config/…`, `./img/…`) and site-absolute ones into
// its docs site (`/config/…`), none of which ship. The copy keeps every link
// that resolves beside it and pins the rest to the pinned commit on GitHub
// (raw bytes for images): a repository path as it is, a site route to the
// docs page it is built from, and a generated schema page to the schema. The
// sync workflow applies this to a fresh upstream copy before comparing, so the
// references stay the upstream text apart from those link targets.
//
// Link destinations are found by the Markdown parser the package's link check
// uses (Bun.markdown), so text in code blocks, indented code and code spans
// stays as written; each page is checked to render identically apart from
// href and src.
//
//   bun scripts/docs/pin-upstream-syntax-links.ts [directory] [--check-targets]
//
// --check-targets fetches every GitHub target the pinning wrote and fails on
// one that does not exist: a one-off check for a sync, not a suite test.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'

export const UPSTREAM_SYNTAX_REFERENCES = join(import.meta.dir, '..', '..', 'skills', 'agentic-mermaid-diagram-workflow', 'references', 'upstream')
const POLICY = join(import.meta.dir, '..', '..', 'docs', 'project', 'upstream-mermaid-policy.json')
const SYNTAX_DIR = 'docs/syntax'

function pinnedTarget(href: string, image: boolean, commit: string, pages: ReadonlySet<string>): string {
  if (/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) return href
  const [, path = '', suffix = ''] = /^([^?#]*)(.*)$/s.exec(href) ?? []
  // The site builds its schema pages from the configuration schema, and
  // each other route from the docs page of the same path.
  const target = path.startsWith('/config/schema-docs/') ? 'packages/mermaid/src/schemas/config.schema.yaml'
    : path.startsWith('/') ? `docs${path.replace(/\/$/, '/index').replace(/\.html$/, '')}.md`
    : posix.join(SYNTAX_DIR, path)
  const local = posix.relative(SYNTAX_DIR, target)
  if (!path.startsWith('/') && pages.has(local)) return posix.normalize(path) === local ? href : `${local}${suffix}`
  return image
    ? `https://raw.githubusercontent.com/mermaid-js/mermaid/${commit}/${target}${suffix}`
    : `https://github.com/mermaid-js/mermaid/blob/${commit}/${target}${suffix}`
}

const LINK = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g
const blankDestinations = (html: string) => html.replace(/ (href|src)="[^"]*"/g, ' $1=""')

/** Pin the inline links of one upstream syntax page; all else stays verbatim.
 * `targets` collects the external targets written. */
export function pinUpstreamSyntaxLinks(markdown: string, commit: string, pages: ReadonlySet<string>, targets?: Set<string>): string {
  // A candidate is a link only where the parser renders its sentinel as a
  // destination; the same text in code renders as text.
  const sentinel = (index: number) => `https://am-pin.invalid/${index}`
  let index = 0
  const probe = Bun.markdown.html(markdown.replace(LINK, (_, bang: string, text: string) => `${bang}[${text}](${sentinel(index++)})`))
  const links = new Set([...probe.matchAll(/ (?:href|src)="https:\/\/am-pin\.invalid\/(\d+)"/g)].map(match => Number(match[1])))
  index = 0
  const pinned = markdown.replace(LINK, (match, bang: string, text: string, href: string) => {
    if (!links.has(index++)) return match
    const target = pinnedTarget(href, bang === '!', commit, pages)
    if (target !== href && /^https:\/\/(?:github\.com|raw\.githubusercontent\.com)\//.test(target)) targets?.add(target)
    return `${bang}[${text}](${target})`
  })
  if (blankDestinations(Bun.markdown.html(pinned)) !== blankDestinations(Bun.markdown.html(markdown))) {
    throw new Error('Pinning changed more than link destinations')
  }
  return pinned
}

/** Rewrite every page of `directory` in place; returns the pages changed. */
export function pinUpstreamSyntaxDirectory(directory: string, commit: string, targets?: Set<string>): string[] {
  const pages = new Set(readdirSync(directory).filter(file => file.endsWith('.md')))
  const changed: string[] = []
  for (const page of [...pages].sort()) {
    const file = join(directory, page)
    const before = readFileSync(file, 'utf8')
    const after = pinUpstreamSyntaxLinks(before, commit, pages, targets)
    if (after !== before) {
      writeFileSync(file, after)
      changed.push(page)
    }
  }
  return changed
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const directory = args.find(arg => !arg.startsWith('--')) ?? UPSTREAM_SYNTAX_REFERENCES
  const { pin } = JSON.parse(readFileSync(POLICY, 'utf8')) as { pin: { commit: string } }
  const targets = new Set<string>()
  const changed = pinUpstreamSyntaxDirectory(directory, pin.commit, targets)
  console.log(`Pinned links in ${changed.length} upstream syntax page(s) at ${pin.commit}`)
  if (args.includes('--check-targets')) {
    const missing: string[] = []
    for (const target of [...targets].sort()) {
      const raw = target.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//, 'https://raw.githubusercontent.com/$1/').replace(/[?#].*$/s, '')
      const response = await fetch(raw, { method: 'HEAD' })
      if (!response.ok) missing.push(`${response.status} ${target}`)
    }
    console.log(`${targets.size - missing.length} of ${targets.size} pinned targets exist`)
    if (missing.length) {
      console.error(missing.join('\n'))
      process.exit(1)
    }
  }
}
