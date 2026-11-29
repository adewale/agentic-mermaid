import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const root = process.cwd()
const entries = JSON.parse(readFileSync(resolve(root, 'audit-evidence/manifest.json'), 'utf8')) as Array<{
  id: string
  base: string
  head: string
  fixtures: Array<{ id: string; source: string }>
}>
const key = process.env.EVIDENCE_KEY || 'all'
const selected = entries.filter(entry => key === 'all' || entry.id === key)
if (!selected.length) throw new Error(`Unknown evidence key ${key}`)
const output = resolve(root, 'bench-report/seven-pr-evidence')
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
try {
  for (const entry of selected) {
    if (!/^[a-z-]+$/.test(entry.id) || ![entry.base, entry.head].every(sha => /^[a-f0-9]{40}$/.test(sha))) throw new Error('Invalid pinned evidence entry')
    const fetch = Bun.spawnSync(['git', 'fetch', '--no-tags', 'origin', entry.base, entry.head], { stdout: 'inherit', stderr: 'inherit' })
    if (fetch.exitCode) throw new Error(`Cannot fetch ${entry.id} revisions`)
    const directory = resolve(output, entry.id)
    mkdirSync(directory, { recursive: true })
    const fixtures = resolve(directory, 'fixtures.json')
    writeFileSync(fixtures, JSON.stringify(entry.fixtures, null, 2) + '\n')
    const result = Bun.spawnSync([
      'bun', 'scripts/pr-assets/meaning-preservation-evidence.ts', entry.base, entry.head, directory,
    ], { env: { ...process.env, AM_AUDIT_FIXTURES: fixtures }, stdout: 'inherit', stderr: 'inherit' })
    if (result.exitCode) throw new Error(`Production evidence failed for ${entry.id}`)
    for (const fixture of entry.fixtures) {
      for (const suffix of ['-after.svg', '-after.png']) {
        if (!readFileSync(resolve(directory, fixture.id + suffix)).byteLength) throw new Error(`Empty after output: ${fixture.id}`)
      }
    }
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    await page.setContent(readFileSync(resolve(directory, 'terminal-review.html'), 'utf8'))
    await page.screenshot({ path: resolve(directory, 'terminal-review.png'), fullPage: true })
    await page.close()
    writeFileSync(resolve(directory, 'ci-provenance.json'), JSON.stringify({
      sourceBase: entry.base,
      sourceHead: entry.head,
      evidenceCommit: process.env.GITHUB_SHA || 'local',
      runId: process.env.GITHUB_RUN_ID || 'local',
      bun: Bun.version,
      chromium: browser.version(),
      fixtureBytesSha256: createHash('sha256').update(readFileSync(fixtures)).digest('hex'),
      limitation: 'Production output and scoped named inputs; independent behavioral tests and review are described in each PR. Browser terminal typography is presentation, not proof of all cell ownership or every font.',
    }, null, 2) + '\n')
  }
} finally {
  await browser.close()
}
