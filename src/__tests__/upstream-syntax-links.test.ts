// The Mermaid syntax pages shipped in the skill bundle are the upstream pages
// at the pinned commit with only link destinations changed
// (scripts/docs/pin-upstream-syntax-links.ts): a link that does not resolve
// beside the copy names the pinned commit on GitHub, and text in code stays
// as written.

import { describe, expect, test } from 'bun:test'
import { pinUpstreamSyntaxLinks } from '../../scripts/docs/pin-upstream-syntax-links.ts'

const COMMIT = 'c0ffee'
const BLOB = `https://github.com/mermaid-js/mermaid/blob/${COMMIT}`
const pin = (markdown: string) => pinUpstreamSyntaxLinks(markdown, COMMIT, new Set(['flowchart.md']))

describe('pinned upstream syntax links', () => {
  test.each([
    ['a repository path', '[theming](../config/theming.md#top)', `[theming](${BLOB}/docs/config/theming.md#top)`],
    ['an image', '![shape](./img/shape.png)', `![shape](https://raw.githubusercontent.com/mermaid-js/mermaid/${COMMIT}/docs/syntax/img/shape.png)`],
    ['a page shipped beside the copy', '[flow](./flowchart.md?id=x)', '[flow](./flowchart.md?id=x)'],
    ['a path reaching a shipped page', '[flow](../syntax/flowchart.md#shapes)', '[flow](flowchart.md#shapes)'],
    ['link text holding code', '[`init`](../config/directives.md)', `[\`init\`](${BLOB}/docs/config/directives.md)`],
    // The docs site builds each route from the docs page of that path, and
    // its schema pages from the configuration schema.
    ['a site route', '[Tidy Tree](/config/tidy-tree)', `[Tidy Tree](${BLOB}/docs/config/tidy-tree.md)`],
    ['a site page', '[config](/config/configuration.html#frontmatter)', `[config](${BLOB}/docs/config/configuration.md#frontmatter)`],
    ['a generated schema page', '[packet](/config/schema-docs/config-defs-packet-diagram-config.html)', `[packet](${BLOB}/packages/mermaid/src/schemas/config.schema.yaml)`],
    ['an external link', '[site](https://mermaid.js.org/intro/)', '[site](https://mermaid.js.org/intro/)'],
  ])('%s', (_, link, pinned) => {
    expect(pin(`See ${link}.\n`)).toBe(`See ${pinned}.\n`)
  })

  test.each([
    ['a code span', 'Write `[a](../config/a.md)` literally.\n'],
    ['a fence whose content opens another fence', '```md\n```mermaid\n[a](../config/a.md)\n```\n'],
    ['a tilde fence', '~~~\n[a](../config/a.md)\n~~~\n'],
    ['indented code', 'Example:\n\n    [a](../config/a.md)\n'],
    ['raw HTML', '<pre>\n[a](../config/a.md)\n</pre>\n'],
  ])('leaves a link written in %s as written', (_, markdown) => {
    expect(pin(markdown)).toBe(markdown)
  })
})
