#!/usr/bin/env bun
// Real-usage browser benchmark (issue #651): download, time to first diagram
// and live-preview latency per project in Chromium. See README.md.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { parseAmRev, usageCache, usageCacheRoot } from '../prepare.ts'
import { rng, shuffled as shuffle } from '../stats.ts'
import { arms as allArms, type Arm } from './arms.ts'
import { corpus, openCases, readEdits, type EditSequence } from './inputs.ts'
import { livePreview, NETWORK_PROFILES, pageOpen, StaticServer } from './measure.ts'
import { preparePeers, sha256 } from './prepare.ts'
import { BASE, buildReport, type Meta, type RawRecord, TWIN } from './report.ts'

const USAGE = `Usage: bun eval/basalt/usage/browser/run.ts [--quick] [options]
  --quick                 smoke: 3 families, 2 rounds, local network, 2 sequences per family
  --work <dir>            peer bundles, compressed files, results (default ../am-usage-browser)
  --cache <dir>           AM releases and npm installs, shared with the Node harness (default $AM_USAGE_CACHE, else ~/.cache/agentic-mermaid/usage)
  --out <dir>             results directory (default <work>/results/<UTC stamp>)
  --head <rev>            AM head revision (default origin/basalt-backend)
  --main <rev>            AM Main revision (default 78dc57487)
  --am-rev <LABEL=REV>    another AM revision as an arm (repeatable; a bare REV is labelled by its commit)
  --edits <file.jsonl>    edit sequences {"id","family","steps":[...]} (default: run eval/basalt/usage/sequences.ts when present)
  --arms <a,b,...>        subset of arms (${BASE} and ${TWIN} are always kept)
  --families <a,b,...>    subset of families
  --rounds <n>            interleaved rounds (default 5; quick 2)
  --throttled-rounds <n>  rounds that also open pages under the 4g profile (default 3; quick 0)
  --preview-rounds <n>    rounds that also run the live preview (default 3; quick 2)
  --max-sequences <n>     sequences per family (default all; quick 2)
  --seed <n>              order and bootstrap seed (default 651)
  --bootstrap <n>         bootstrap resamples (default 2000; quick 400)
  --chromium <path>       Chromium executable (default Playwright's own; install with bunx playwright install chromium)
  --wait-for <path>       before timing, wait while this file exists (repeatable)
  --verbose               log every page-open
  --prepare-only          build and install, then exit
  --report <raw.jsonl>    rebuild report.md and summary.json from a run's raw records`

const argv = process.argv.slice(2)
if (argv.includes('--help')) { console.log(USAGE); process.exit(0) }
const arg = (name: string) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1] }
const args = (name: string) => argv.flatMap((value, i) => (argv[i - 1] === name ? [value] : []))
const int = (name: string, fallback: number) => { const value = Number(arg(name) ?? fallback); if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a nonnegative integer`); return value }
const list = (name: string) => (arg(name) ? new Set(arg(name)!.split(',').filter(Boolean)) : undefined)

if (arg('--report')) {
  const rawPath = resolve(arg('--report')!), dir = resolve(rawPath, '..')
  const records = readFileSync(rawPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as RawRecord)
  const { summary, markdown } = buildReport(records, JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as Meta)
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2))
  writeFileSync(join(dir, 'report.md'), markdown)
  console.log(markdown)
  process.exit(0)
}

const quick = argv.includes('--quick'), verbose = argv.includes('--verbose')
const repoRoot = resolve(import.meta.dir, '../../../..')
const work = resolve(arg('--work') ?? join(repoRoot, '..', 'am-usage-browser'))
const rounds = int('--rounds', quick ? 2 : 5), throttledRounds = int('--throttled-rounds', quick ? 0 : 3), previewRounds = Math.min(rounds, int('--preview-rounds', quick ? 2 : 3))
const seed = int('--seed', 651), iterations = int('--bootstrap', quick ? 400 : 2000), maxSequences = int('--max-sequences', quick ? 2 : Number.MAX_SAFE_INTEGER)
const families = list('--families') ?? (quick ? new Set(['flowchart', 'sequence', 'pie']) : undefined)
if (rounds < 1) throw new Error('--rounds must be at least 1')

// Prepare every distribution before anything is timed.
mkdirSync(work, { recursive: true })
// Agentic Mermaid arms serve the packed release's dist/, installed from the
// cache the Node harness uses (the same builds and installs).
const cache = usageCache(repoRoot, usageCacheRoot(repoRoot, arg('--cache')), (...parts) => console.error('[prepare]', ...parts))
const amDir = (key: string, sha: string) => join(cache.amPrefix(key, sha), 'node_modules', 'agentic-mermaid')
const headSha = cache.resolveRev(arg('--head') ?? 'origin/basalt-backend'), mainSha = cache.resolveRev(arg('--main') ?? '78dc57487')
const headDir = amDir('am-head-a', headSha), mainDir = amDir('am-main', mainSha)
const extras = args('--am-rev').map(parseAmRev).map(({ label, rev }) => { const sha = cache.resolveRev(rev); return { label: label ?? sha.slice(0, 9), sha, dir: amDir(`am-${sha.slice(0, 9)}`, sha) } })
const peers = await preparePeers(cache.npmPrefix, work)
const selectedArms = list('--arms')
const arms: Arm[] = allArms({ headDir, headSha, mainDir, mainSha, extras, peers }).filter(arm => !selectedArms || selectedArms.has(arm.id) || arm.id === BASE || arm.id === TWIN)
const server = new StaticServer(arms, join(work, 'compressed'))
console.error('[prepare] precompressing served files')
server.precompress()
if (argv.includes('--prepare-only')) process.exit(0)

// Inputs.
const { diagrams, undetected } = await corpus(repoRoot)
const cases = openCases(diagrams, families)
// Without --edits, the sibling generator writes the sequences when this
// checkout has it.
const generator = join(repoRoot, 'eval/basalt/usage/sequences.ts')
let editsPath = arg('--edits')
if (!editsPath && existsSync(generator)) {
  editsPath = join(work, quick ? 'sequences-quick.jsonl' : 'sequences.jsonl')
  console.error(`[inputs] generating edit sequences: ${editsPath}`)
  const generated = Bun.spawnSync(['bun', generator, '--out', editsPath, ...(quick ? ['--quick'] : [])], { cwd: repoRoot, stdout: 'inherit', stderr: 'inherit' })
  if (generated.exitCode !== 0) throw new Error('Edit-sequence generator failed')
}
let sequences: EditSequence[] = []
if (editsPath) {
  const perFamily = new Map<string, number>()
  sequences = readEdits(resolve(editsPath)).filter(sequence => (!families || families.has(sequence.family)) && (perFamily.set(sequence.family, (perFamily.get(sequence.family) ?? 0) + 1).get(sequence.family)! <= maxSequences))
} else console.error('[inputs] no edit sequences: live preview and heap are not measured')

const out = resolve(arg('--out') ?? join(work, 'results', new Date().toISOString().replace(/[:.]/g, '-')))
mkdirSync(out, { recursive: true })
const rawPath = join(out, 'raw.jsonl')
writeFileSync(rawPath, '')
const records: RawRecord[] = []
const record = (value: RawRecord) => { records.push(value); appendFileSync(rawPath, `${JSON.stringify(value)}\n`) }

for (const lock of args('--wait-for')) {
  while (existsSync(lock)) { console.error(`[wait] ${lock} exists`); await Bun.sleep(30_000) }
}

const browser = await chromium.launch({ headless: true, ...(arg('--chromium') ? { executablePath: resolve(arg('--chromium')!) } : {}), args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
const origin = await server.start()
const profiles = ['local', ...(throttledRounds ? ['4g'] : [])]
const meta: Meta = {
  arms: arms.map(arm => ({ id: arm.id, project: arm.project, distribution: arm.distribution, version: arm.version, entrySha256: sha256(join(arm.root, arm.entry)) })),
  rounds,
  bootstrap: iterations,
  seed,
  quick,
  headSha,
  mainSha,
  profiles: Object.fromEntries(profiles.map(id => [id, NETWORK_PROFILES[id]])),
  throttledRounds,
  previewRounds,
  chromium: browser.version(),
  machine: { cpus: cpus().length, cpuModel: cpus()[0]?.model, memoryGB: Math.round(totalmem() / 2 ** 30), loadAverageStart: loadavg() },
  corpus: { diagrams: diagrams.length, undetected: undetected.length, openCases: cases.map(c => ({ key: c.key, id: c.diagram.id, bytes: c.diagram.bytes })) },
  edits: editsPath ? { path: resolve(editsPath), sequences: sequences.length, steps: sequences.reduce((sum, s) => sum + s.steps.length, 0) } : null,
  startedAt: new Date().toISOString(),
}
writeFileSync(join(out, 'meta.json'), JSON.stringify(meta, null, 2))

try {
  // Untimed: one page per arm warms Chromium's process start-up paths.
  for (const arm of arms) await pageOpen(browser, server, origin, arm, cases[0]!.diagram.source, null, 60_000)
  const random = rng(seed)
  for (let round = 0; round < rounds; round++) {
    for (const profileId of profiles) {
      if (profileId !== 'local' && round >= throttledRounds) continue
      const units = shuffle(arms.flatMap(arm => cases.map(c => ({ arm, c }))), random)
      let done = 0
      for (const { arm, c } of units) {
        const wall = performance.now()
        const result = await pageOpen(browser, server, origin, arm, c.diagram.source, NETWORK_PROFILES[profileId] ?? null, profileId === 'local' ? 30_000 : 120_000)
        if (verbose) console.error(`[open] ${profileId} ${arm.id} ${c.key} ${result.failure ?? `${result.ttfdMs?.toFixed(0)} ms`} (wall ${(performance.now() - wall).toFixed(0)} ms)`)
        record({ kind: 'open', round, profile: profileId, arm: arm.id, key: c.key, family: c.family, size: c.size, diagram: c.diagram.id, ...result })
        if (++done % 50 === 0) console.error(`[round ${round + 1}/${rounds}] open ${profileId} ${done}/${units.length}`)
      }
    }
    if (sequences.length && round < previewRounds) {
      const order = shuffle(sequences, random)
      for (const arm of shuffle(arms, random)) {
        console.error(`[round ${round + 1}/${rounds}] preview ${arm.id}`)
        const result = await livePreview(browser, server, origin, arm, order, 15_000)
        for (const sequence of result.sequences) record({ kind: 'preview', round, arm: arm.id, id: sequence.id, family: order.find(s => s.id === sequence.id)!.family, steps: sequence.steps, ...(sequence.failure ? { failure: sequence.failure } : {}) })
        record({ kind: 'memory', round, arm: arm.id, heapAfterLoad: result.heapAfterLoad, heapAfterPreview: result.heapAfterPreview, reloads: result.reloads, transfer: result.transfer, external: result.external })
      }
    }
  }
} finally {
  await browser.close()
  server.stop()
}
meta.finishedAt = new Date().toISOString()
;(meta.machine as Record<string, unknown>).loadAverageEnd = loadavg()
writeFileSync(join(out, 'meta.json'), JSON.stringify(meta, null, 2))
const { summary, markdown } = buildReport(records, meta)
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2))
writeFileSync(join(out, 'report.md'), markdown)
console.log(markdown)
console.error(`[done] ${out}`)
