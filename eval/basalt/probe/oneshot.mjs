// What one render costs in a fresh process: import and first render, per entry.
//   bun eval/basalt/probe/oneshot.mjs [checkout] [base-checkout] [--runs 15] [--source file.mmd]
// Each checkout needs its own `bun run build`. Three entries, one small Flowchart:
//   node      the packaged library under Node: import dist/index.js, first renderMermaidSVG
//   cli       the packaged CLI under Node, its compile cache warm, as from the second run on:
//             import of the command module, then `am render` in that process
//   cli-wall  `node dist/am.js render` as typed, process start to exit
//   bun       the library from source under Bun
// One process at a time, after an untimed round. With a base, the two checkouts
// run back to back and swap order every round, and `change` is the median over
// rounds of checkout minus base, with quartiles. Compare within one run only.
// A reported measure: no threshold.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const self = fileURLToPath(import.meta.url)
const load = path => import(pathToFileURL(path).href)

if (process.argv[2] === 'child') {
  const [, , , entry, root, input, output] = process.argv
  const start = performance.now()
  let render
  if (entry === 'cli') {
    ;(await import('node:module')).enableCompileCache()
    const chunk = readdirSync(join(root, 'dist')).find(name => /^cli-[A-Z0-9]{8}\.js$/.test(name))
    const { runCli } = await load(join(root, 'dist', chunk))
    render = async () => { if (await runCli(['render', input, '--format', 'svg', '--output', output]) !== 0) throw Error('am render failed') }
  } else {
    const { renderMermaidSVG } = await load(join(root, entry === 'node' ? 'dist/index.js' : 'src/index.ts'))
    const source = readFileSync(input, 'utf8')
    render = () => renderMermaidSVG(source)
  }
  const imported = performance.now()
  await render()
  console.log(JSON.stringify({ import: imported - start, firstRender: performance.now() - imported }))
  process.exit(0)
}

const args = process.argv.slice(2), roots = []
let runs = 15, input
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--runs') runs = Number(args[++i])
  else if (args[i] === '--source') input = resolve(args[++i])
  else roots.push(resolve(args[i]))
}
if (!roots.length) roots.push(process.cwd())
if (roots.length > 2 || !Number.isInteger(runs) || runs < 3) {
  console.error('Usage: oneshot.mjs [checkout] [base-checkout] [--runs N, at least 3] [--source file.mmd]')
  process.exit(2)
}
const work = mkdtempSync(join(tmpdir(), 'am-oneshot-'))
try {
  if (!input) writeFileSync(input = join(work, 'in.mmd'), 'flowchart LR\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Ship]\n  B -->|no| A\n')
  const run = (entry, at) => {
    const root = roots[at], output = join(work, 'out.svg')
    const command = entry === 'bun' ? 'bun' : 'node'
    const argv = entry === 'cli-wall' ? [join(root, 'dist/am.js'), 'render', input, '--format', 'svg', '--output', output] : [self, 'child', entry, root, input, output]
    const start = performance.now()
    const child = spawnSync(command, argv, { encoding: 'utf8', env: { ...process.env, NODE_COMPILE_CACHE: entry.startsWith('cli') ? join(work, `cache-${at}`) : '' } })
    const wall = performance.now() - start
    if (child.status !== 0) throw Error(`${entry} in ${root} exited ${child.status} (built?): ${child.stderr}`)
    return entry === 'cli-wall' ? { wall } : { ...JSON.parse(child.stdout), wall }
  }
  const quantile = (values, q) => {
    const sorted = [...values].sort((a, b) => a - b), at = (sorted.length - 1) * q, low = Math.floor(at)
    return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low)
  }
  const summary = values => `${quantile(values, 0.5).toFixed(1)} [${quantile(values, 0.25).toFixed(1)}, ${quantile(values, 0.75).toFixed(1)}]`
  const entries = ['node', 'cli', 'cli-wall', 'bun']
  const samples = Object.fromEntries(entries.map(entry => [entry, roots.map(() => [])]))
  for (let round = -1; round < runs; round++) for (const entry of entries) {
    const order = roots.map((_, at) => at)
    if (round % 2) order.reverse()
    for (const at of order) { const sample = run(entry, at); if (round >= 0) samples[entry][at].push(sample) }
  }
  console.log(`ms, median [quartiles], ${runs} runs; checkout ${roots[0]}${roots[1] ? `, base ${roots[1]}` : ''}`)
  for (const entry of entries) for (const measure of Object.keys(samples[entry][0][0])) {
    const [mine, base] = samples[entry].map(arm => arm.map(sample => sample[measure]))
    console.log(`${entry.padEnd(9)} ${measure.padEnd(12)} ${summary(mine)}${base ? `   base ${summary(base)}   change ${summary(mine.map((value, i) => value - base[i]))}` : ''}`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
