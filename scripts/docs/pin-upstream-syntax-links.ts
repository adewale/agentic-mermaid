// The Mermaid syntax pages in the skill bundle are copied from the pinned
// upstream commit and ship in the npm package. Their relative links point into
// Mermaid's repository (`../config/…`, `./img/…`) and site-absolute ones into
// its docs site (`/config/…`), none of which ship. The copy keeps every link
// that resolves beside it and pins the rest: repository paths to the pinned
// commit on GitHub (raw bytes for images), site routes to the docs site. The
// sync workflow applies this to a fresh upstream copy before comparing, so the
// references stay the upstream text apart from those link targets.
//
//   bun scripts/docs/pin-upstream-syntax-links.ts <directory of syntax pages>

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'

export const UPSTREAM_SYNTAX_REFERENCES = join(import.meta.dir, '..', '..', 'skills', 'agentic-mermaid-diagram-workflow', 'references', 'upstream')
const POLICY = join(import.meta.dir, '..', '..', 'docs', 'project', 'upstream-mermaid-policy.json')
const SYNTAX_DIR = 'docs/syntax'

function pinnedTarget(href: string, image: boolean, commit: string, pages: ReadonlySet<string>): string {
  if (/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) return href
  const [, path = '', suffix = ''] = /^([^?#]*)(.*)$/s.exec(href) ?? []
  if (path.startsWith('/')) return `https://mermaid.js.org${path}${suffix}`
  const target = posix.join(SYNTAX_DIR, path)
  const local = posix.relative(SYNTAX_DIR, target)
  if (pages.has(local)) return posix.normalize(path) === local ? href : `${local}${suffix}`
  return image
    ? `https://raw.githubusercontent.com/mermaid-js/mermaid/${commit}/${target}${suffix}`
    : `https://github.com/mermaid-js/mermaid/blob/${commit}/${target}${suffix}`
}

/** Pin the inline links of one upstream syntax page; code stays verbatim. */
export function pinUpstreamSyntaxLinks(markdown: string, commit: string, pages: ReadonlySet<string>): string {
  let fence: string | undefined
  return markdown.split('\n').map(line => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker && (fence === undefined || marker.startsWith(fence))) {
      fence = fence === undefined ? marker : undefined
      return line
    }
    if (fence !== undefined) return line
    // A link's text may hold code; a link written inside a code span is text.
    const code = [...line.matchAll(/`+[^`]*`+/g)].map(span => [span.index, span.index + span[0].length] as const)
    return line.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (match, bang: string, text: string, href: string, offset: number) => {
      const target = offset + bang.length + text.length + 2
      return code.some(([start, end]) => start <= target && target < end) ? match : `${bang}[${text}](${pinnedTarget(href, bang === '!', commit, pages)})`
    })
  }).join('\n')
}

/** Rewrite every page of `directory` in place; returns the pages changed. */
export function pinUpstreamSyntaxDirectory(directory: string, commit: string): string[] {
  const pages = new Set(readdirSync(directory).filter(file => file.endsWith('.md')))
  const changed: string[] = []
  for (const page of [...pages].sort()) {
    const file = join(directory, page)
    const before = readFileSync(file, 'utf8')
    const after = pinUpstreamSyntaxLinks(before, commit, pages)
    if (after !== before) {
      writeFileSync(file, after)
      changed.push(page)
    }
  }
  return changed
}

if (import.meta.main) {
  const directory = process.argv[2] ?? UPSTREAM_SYNTAX_REFERENCES
  const { pin } = JSON.parse(readFileSync(POLICY, 'utf8')) as { pin: { commit: string } }
  const changed = pinUpstreamSyntaxDirectory(directory, pin.commit)
  console.log(`Pinned links in ${changed.length} upstream syntax page(s) at ${pin.commit}`)
}
