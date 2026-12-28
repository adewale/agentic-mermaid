// Reader/writer differential: a base checkout against a candidate checkout over
// mutated real diagrams, with Mermaid 12.2.0 as the third reader.
// Usage: bun eval/basalt/ci/reader-diff.ts --base <checkout> --candidate <checkout>
//          [--family <id>|all] [--count N] [--seed S] [--json] [--mermaid-reference <dir> | --no-mermaid]
//   --family    a family id (mindmap, flowchart, ...) or all (default all)
//   --count     mutated sources per family (default 200); the family's unmutated
//               real diagrams are always checked as well
//   --seed      mutation seed (default 1); a seed gives the same sources every run
//   --mermaid-reference  the pinned reference install (default $MERMAID_REFERENCE_DIR,
//               else ../mermaid-reference beside this checkout; `bun run reference:mermaid`
//               installs it). Without it the run stops (exit 2) unless --no-mermaid
//               is given, which leaves the Mermaid columns out.
// Each checkout needs node_modules (a symlink to the main checkout's is enough).
//
// Run it before pushing a change to how a family's source is read or written. The
// inputs are the repository's real diagrams (eval/quality/real-diagrams.ts, fixtures
// read from the candidate) with tokens that stress readers and writers inserted,
// deleted or duplicated after the family header. Generated input is legitimate
// here because every invariant class below is an invariant break, which counts
// from any input (CLAUDE.md "Real input decides what we build").
//
// Per source, for each checkout: its render (SVG hash and text count, or the
// refusal's error code), verify codes and typed round trip (parse, serialize, parse
// again: same facts, and Mermaid reads the written text); and Mermaid's parse
// verdict and label count.
//
// Classes (* = invariant). Some compare the checkouts directly:
//   * real-drew-refused              base draws an unmutated real diagram, candidate
//                                     refuses it (Mermaid is not needed to call that loss)
//   * drew-refused-mermaid-accepts   base draws a mutant, candidate refuses, Mermaid reads it
//     drew-refused                    the same where Mermaid rejects it or was not asked
//   * fewer-texts-than-base           both draw, the candidate fewer text labels
//     svg-differs                     both draw, different SVG
// The others are found on each checkout alone, and split by where they occur:
// `new` (candidate only, or with a reason base does not give for that source),
// `also on base` (both, same reason: present before the change) and `fixed`
// (base only):
//   * crash                           the render throws an engine error (the
//                                     checkout's own renderErrorOrigin), verify or the
//                                     round trip throws, verify reports INTERNAL_ERROR,
//                                     or RENDER_FAILED while the render draws
//   * unwarned-mermaid-rejection      draws, Mermaid rejects, verify names no
//                                     UNSUPPORTED_SYNTAX
//   * fewer-texts-than-mermaid        draws fewer text labels than Mermaid parses (sideFindings)
//   * round-trip                      draws, but the typed round trip breaks
// The run exits 1 when an invariant class comparing the checkouts, or the `new`
// part of one found alone, is non-empty; `also on base` and `fixed` are reported
// only. Usage errors and a missing reference exit 2. Each class reports its count, how many unmutated real diagrams it holds,
// and up to five examples, shortest first.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ParsedDiagram } from '../../../src/agent/types.ts'

// The worker imports nothing from this checkout: everything below that reads
// this checkout's src or eval is imported inside `main`.
const own = async () => ({
  ...await import('../../../src/agent/families.ts'),
  ...await import('../../../src/mermaid-source-wrapper.ts'),
  ...await import('../../quality/real-diagrams.ts'),
})

// ---------------------------------------------------------------- worker
// One child process per checkout, so the two never share a module graph or
// global state. It reads sources and writes one outcome per source.

interface Drawn { svg: string; texts: number }
/** `engine`: the checkout's own error-origin rule blames our code, not the source. */
interface Refused { error: string; message: string; engine?: boolean }
type Render = Drawn | Refused
interface RoundTrip { ok: boolean; reason?: string; written?: string; threw?: boolean }
/** `verifyThrew`: verify threw instead of reporting; `verify` is then empty. */
interface Outcome { render: Render; verify: string[]; verifyThrew?: string; roundTrip: RoundTrip }

const drew = (render: Render): render is Drawn => 'svg' in render

/** Non-empty <text> elements: one per drawn label line or label in every
 * renderer here. Text drawn another way (paths, images) is not counted. */
const textCount = (svg: string): number =>
  [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].filter(match => match[1]!.replace(/<[^>]*>/g, '').trim()).length

const errorCode = (error: unknown): Refused => {
  const e = error as { code?: unknown; name?: unknown; message?: unknown }
  return { error: String(e?.code ?? e?.name ?? 'Error'), message: String(e?.message ?? error).split('\n')[0]!.slice(0, 160) }
}

async function worker(root: string, input: string, output: string): Promise<void> {
  const { renderMermaidSVG } = await import(`${root}/src/index.ts`)
  const api = await import(`${root}/src/agent/index.ts`)
  // Which errors are ours: the checkout's own rule where it has one, else the
  // runtime classes that rule names.
  const originFile = `${root}/src/agent/error-origin.ts`
  const engine: (error: unknown) => boolean = existsSync(originFile)
    ? (origin => (error: unknown) => origin(error) === 'engine')((await import(originFile)).renderErrorOrigin)
    : (error: unknown) => error instanceof TypeError || error instanceof RangeError || error instanceof ReferenceError
  const sources = JSON.parse(readFileSync(input, 'utf8')) as string[]
  const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
  const out: Outcome[] = sources.map(source => {
    let render: Render
    try {
      const svg = renderMermaidSVG(source)
      render = { svg: hash(svg), texts: textCount(svg) }
    } catch (error) { render = { ...errorCode(error), engine: engine(error) } }
    let verify: string[] = [], verifyThrew: string | undefined
    try { verify = [...new Set<string>(api.verifyMermaid(source).warnings.map((warning: { code: string }) => warning.code))] } catch (error) {
      const { error: name, message } = errorCode(error)
      verifyThrew = `${name}: ${message}`
    }
    let trip: RoundTrip
    try { trip = roundTrip(api, source) } catch (error) {
      const { error: name, message } = errorCode(error)
      trip = { ok: false, reason: `throws ${name}: ${message}`, threw: true }
    }
    return { render, verify, ...verifyThrew === undefined ? {} : { verifyThrew }, roundTrip: trip }
  })
  writeFileSync(output, JSON.stringify(out))
}

/** What a round trip must keep: an opaque body's source (the writer ends it
 * with a newline), else the diagram's facts (`describeMermaidFacts`, the
 * statement the serialization closure and verify compare), as a multiset.
 * Body JSON is not compared: it holds source positions and authored spellings
 * that a faithful writer may change. */
function sameDiagram(api: typeof import('../../../src/agent/index.ts'), first: ParsedDiagram, second: ParsedDiagram): boolean {
  if (first.body.kind === 'opaque' || second.body.kind === 'opaque') {
    const source = (diagram: ParsedDiagram) => diagram.body.kind === 'opaque' ? diagram.body.source.trimEnd() : undefined
    return source(first) === source(second)
  }
  const facts = (diagram: ParsedDiagram) => [...api.describeMermaidFacts(diagram)].sort().join('\n')
  return facts(first) === facts(second)
}

/** Parse, serialize, parse again. A body the family keeps verbatim
 * (`preserved`) round-trips trivially. */
function roundTrip(api: typeof import('../../../src/agent/index.ts'), source: string): RoundTrip {
  const first = api.parseRegisteredMermaid(source)
  if (!first.ok) return { ok: false, reason: `typed parse refuses (${first.error[0]?.message.slice(0, 100)})` }
  let written: string
  // A writer or facts throw is a crash, whether or not the render draws.
  try { written = api.serializeMermaid(first.value) } catch (error) { return { ok: false, reason: `serialize throws ${errorCode(error).error}: ${errorCode(error).message}`, threw: true } }
  const second = api.parseRegisteredMermaid(written)
  if (!second.ok) return { ok: false, reason: `written text does not parse (${second.error[0]?.message.slice(0, 100)})`, written }
  try {
    if (!sameDiagram(api, first.value, second.value)) return { ok: false, reason: 'written text reads as a different diagram', written }
  } catch (error) { return { ok: false, reason: `facts throw ${errorCode(error).error}: ${errorCode(error).message}`, written, threw: true } }
  return { ok: true, written }
}

// ---------------------------------------------------------------- inputs

/** mulberry32: small, seedable, the same on every platform. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Tokens that have broken readers or writers: quoting and escaping, comments,
 * every bracket shape, markdown strings, statement and line breaks inside labels,
 * class and icon decorations, HTML breaks and entities, wide characters. */
const TOKENS = [
  '"', '"', '\\"', '\\', "'", '%%', ' %% note', ' %% "x', '%%{', ';', ':', '|', '#', '&',
  '[', ']', '(', ')', '"(a)"', '["(a)"]', '{', '}', '((', '))', '[[', ']]', '{{', '}}', '[(', ')]', '([', '])', '>', '<', '[/', '/]', '[\\', '\\]',
  '`', '"`', '`"', '"`**b**`"', '**', '_',
  '\n', '\n    ', '\n  x\n', '["a\nb"]',
  ':::c', ' ::icon(fa fa-x)', '::icon(', '\n    ::icon(fa fa-x)', '\n    :::c', '<br/>', '<br>', '#quot;', '#59;', '&amp;', '&lt;', '#9829;',
  '漢字', 'ｗｉｄｅ', '😀', 'é', '\u00a0',
]

/** The family header and everything before it: frontmatter, blank lines and
 * `%%` lines. Mutations go after it, so every source stays in its family. */
function headerEnd(source: string, frontmatter: number): number {
  let at = frontmatter
  while (at < source.length) {
    const end = source.indexOf('\n', at)
    const line = source.slice(at, end < 0 ? source.length : end).trim()
    const next = end < 0 ? source.length : end + 1
    if (line && !line.startsWith('%%')) return next
    at = next
  }
  return source.length
}

/** Characters where a reader changes lexer state. */
const STRESS = /["'\\%;:|#&[\](){}<>`*_]/g

/** Delimiters inserted as a pair around a span, or the wrong way round. A pair
 * that opens in one statement and closes in a later one is how a quote opened
 * in a decoration swallows the nodes after it. */
const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'], ['"', '"'], ['"', '"'], ["'", "'"], ['`', '`'], ['"`', '`"'],
  ['(', ')'], ['[', ']'], ['{', '}'], ['((', '))'], ['["', '"]'], ['::icon(', ')'], ['%%', '\n'],
]

/** One to three edits after the header. Most land next to a stress
 * character, where an off-by-one in a reader's state shows. */
function mutate(source: string, frontmatter: number, next: () => number): string {
  const start = headerEnd(source, frontmatter)
  let text = source
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!
  const tokens = () => Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(TOKENS)).join('')
  const insert = (at: number, value: string) => { text = text.slice(0, at) + value + text.slice(at) }
  for (let edits = 1 + Math.floor(next() * 3); edits > 0; edits--) {
    const body = text.slice(start)
    const stress = [...body.matchAll(STRESS)].map(match => start + match.index!)
    // Before or after a stress character.
    const near = [...new Set(stress.flatMap(at => [at, at + 1]))]
    const kind = !body ? 'insert' : !stress.length ? pick(['insert', 'line-end', 'line']) : pick(['insert', 'near', 'near', 'pair', 'pair', 'line-end', 'delete', 'duplicate', 'line'])
    if (kind === 'insert') insert(start + Math.floor(next() * (body.length + 1)), tokens())
    else if (kind === 'near') insert(pick(near), tokens())
    else if (kind === 'pair') {
      // Open just inside an opening delimiter, close just inside a closing
      // one at or after it, often on a later line; sometimes with a comment
      // after the statement that opens it, which a reader that joined the
      // lines between would cut there.
      const [open, close] = next() < 0.8 ? pick(PAIRS) : [...pick(PAIRS)].reverse() as [string, string]
      const openers = [...body.matchAll(/[([{"]/g)].map(match => start + match.index! + 1)
      const from = openers.length ? pick(openers) : pick(near)
      const closers = [...body.matchAll(/[)\]}"]|$/gm)].map(match => start + match.index!).filter(at => at >= from)
      const lineEnd = text.indexOf('\n', from) < 0 ? text.length : text.indexOf('\n', from)
      const to = closers.length ? pick(closers) : from
      insert(to, close)
      if (to > lineEnd && next() < 0.5) insert(lineEnd, ' %% note')
      insert(from, open)
    } else if (kind === 'line-end') {
      // A comment or token after a statement.
      insert(pick([...body.matchAll(/\n|$/g)].map(match => start + match.index!)), pick([' %% note', ' %% "x', '%%', ';', ' :::c', '<br/>', '"', ')', ' \\']))
    } else if (kind === 'delete') {
      const at = pick(stress)
      text = text.slice(0, at) + text.slice(at + 1)
    } else if (kind === 'duplicate') {
      const at = pick(stress)
      insert(at, text[at]!)
    } else {
      // Duplicate a whole body line.
      const lines = body.split('\n')
      const index = Math.floor(next() * lines.length)
      lines.splice(index, 0, lines[index]!)
      text = text.slice(0, start) + lines.join('\n')
    }
  }
  return text
}

// ---------------------------------------------------------------- Mermaid

interface MermaidVerdict { ok: boolean; labels?: number; error?: string }

/** The pinned Mermaid, in `processes` Node workers. Each takes at most four
 * sources at a time: a deeper queue makes its line protocol slower per source. */
async function mermaidReader(referenceDir: string, processes = 2) {
  const { startModernReference } = await import('../../mermaid-modern-compat/reference.ts')
  const { referenceLabels } = await import('../../mermaid-modern-compat/label-census.ts')
  const workers = Array.from({ length: processes }, () => ({ reference: startModernReference(referenceDir), busy: 0, waiting: [] as Array<() => void> }))
  const cache = new Map<string, Promise<MermaidVerdict>>()
  const parse = async (worker: typeof workers[number], source: string) => {
    if (worker.busy >= 4) await new Promise<void>(resolve => worker.waiting.push(resolve))
    worker.busy++
    try { return await worker.reference.parse(source) } finally {
      worker.busy--
      worker.waiting.shift()?.()
    }
  }
  return {
    read(family: string, source: string): Promise<MermaidVerdict> {
      const key = `${family}\0${source}`
      let hit = cache.get(key)
      if (!hit) {
        hit = parse(workers[cache.size % processes]!, source).then(reply => reply.ok
          ? { ok: true, labels: referenceLabels(family, reply)?.length }
          : { ok: false, error: reply.error.split('\n')[0]!.slice(0, 120) })
        cache.set(key, hit)
      }
      return hit
    },
    close: () => { for (const worker of workers) worker.reference.close() },
  }
}

// ---------------------------------------------------------------- main

interface Row {
  family: string
  /** The real diagram this source came from; `real` when it is that diagram unmutated. */
  parent: string
  real: boolean
  source: string
  base: Outcome
  candidate: Outcome
  mermaid?: MermaidVerdict
  /** Mermaid's verdict on each checkout's written text. */
  written: Partial<Record<Side, MermaidVerdict>>
}

type Side = 'base' | 'candidate'
const PAIR_CLASSES = ['real-drew-refused', 'drew-refused-mermaid-accepts', 'fewer-texts-than-base', 'drew-refused', 'svg-differs'] as const
const SIDE_CLASSES = ['crash', 'unwarned-mermaid-rejection', 'fewer-texts-than-mermaid', 'round-trip'] as const
type PairClass = typeof PAIR_CLASSES[number]
type SideClass = typeof SIDE_CLASSES[number]
const INVARIANT = new Set<string>(['real-drew-refused', 'drew-refused-mermaid-accepts', 'fewer-texts-than-base', ...SIDE_CLASSES])

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name)
  return at < 0 ? undefined : args[at + 1]
}

const codes = (outcome: Outcome) => `verify [${outcome.verify.join(', ')}]`

/** The classes comparing the two checkouts on one source. */
function pairFindings(row: Row): Array<[PairClass, string]> {
  const out: Array<[PairClass, string]> = []
  const base = row.base.render, cand = row.candidate.render
  const mermaid = row.mermaid ? (row.mermaid.ok ? 'Mermaid reads it' : `Mermaid rejects it: ${row.mermaid.error}`) : 'Mermaid not asked'
  if (drew(base) && !drew(cand)) out.push([row.real ? 'real-drew-refused' : row.mermaid?.ok ? 'drew-refused-mermaid-accepts' : 'drew-refused', `candidate ${cand.error}: ${cand.message}; ${mermaid}`])
  if (drew(base) && drew(cand) && base.svg !== cand.svg) out.push(['svg-differs', `texts ${base.texts} -> ${cand.texts}`])
  if (drew(base) && drew(cand) && cand.texts < base.texts) out.push(['fewer-texts-than-base', `${cand.texts} texts, base ${base.texts}; ${codes(row.candidate)}`])
  return out
}

/** The classes one checkout shows on one source by itself.
 *
 * Lost content, cheaply: fewer non-empty <text> elements than Mermaid parses
 * labels (label-census.ts `referenceLabels`, which covers most families). The
 * count is not an identity check: a lost label offset by an extra one is
 * missed, and a family whose renderer joins several Mermaid labels into one
 * <text> would always count short. So it applies only to mutants of a real
 * diagram that meets it unmutated on the same checkout, and is skipped where
 * Mermaid rejects the source. */
function sideFindings(row: Row, side: Side, parentMeets: boolean): Array<[SideClass, string, string]> {
  const out: Array<[SideClass, string, string]> = []
  const outcome = row[side], render = outcome.render
  const crashes = [
    ...!drew(render) && render.engine ? [`render throws ${render.error}: ${render.message}`] : [],
    ...outcome.verifyThrew === undefined ? [] : [`verify throws ${outcome.verifyThrew}`],
    ...outcome.verify.filter(code => code === 'INTERNAL_ERROR' || (code === 'RENDER_FAILED' && drew(render))).map(code => `verify reports ${code}${drew(render) ? ' while the render draws' : ''}`),
    ...outcome.roundTrip.threw ? [`round trip: ${outcome.roundTrip.reason}`] : [],
  ]
  if (crashes.length) out.push(['crash', crashes.join('; '), crashes.join('; ')])
  if (!drew(render)) return out
  // A verify that threw is a crash above, not a silence.
  if (row.mermaid && !row.mermaid.ok && outcome.verifyThrew === undefined && !outcome.verify.includes('UNSUPPORTED_SYNTAX')) out.push(['unwarned-mermaid-rejection', '', `Mermaid rejects it: ${row.mermaid.error}; ${codes(outcome)}`])
  const labels = row.mermaid?.ok ? row.mermaid.labels : undefined
  // No reason: with both checkouts short, a further loss is fewer-texts-than-base,
  // and a candidate that restores some labels must not turn the old finding new.
  if (labels !== undefined && parentMeets && render.texts < labels) out.push(['fewer-texts-than-mermaid', '', `${render.texts} texts, Mermaid ${labels} labels; ${codes(outcome)}`])
  // Writing must be valid Mermaid; judged only where Mermaid reads the
  // authored source, since a verbatim writer may keep what Mermaid rejects.
  const trip = outcome.roundTrip, written = row.written[side]
  if (!trip.ok && !trip.threw) out.push(['round-trip', trip.reason!, `${trip.reason}${trip.written === undefined ? '' : `\n--- written ---\n${trip.written}`}`])
  else if (trip.ok && written && !written.ok) out.push(['round-trip', `Mermaid rejects the written text: ${written.error}`, `Mermaid rejects the written text: ${written.error}\n--- written ---\n${trip.written}`])
  return out
}

/** Five examples: the shortest of each family first, then the next shortest. */
function examples<T extends { row: Row }>(found: T[]): T[] {
  const sorted = [...found].sort((a, b) => a.row.source.length - b.row.source.length || a.row.source.localeCompare(b.row.source))
  const firsts = sorted.filter((item, index) => sorted.findIndex(other => other.row.family === item.row.family) === index)
  return [...new Set([...firsts, ...sorted])].slice(0, 5)
}

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  if (args[0] === '--worker') {
    await worker(args[1]!, args[2]!, args[3]!)
    return 0
  }
  const base = option(args, '--base'), candidate = option(args, '--candidate')
  if (!base || !candidate) {
    console.error('usage: bun eval/basalt/ci/reader-diff.ts --base <checkout> --candidate <checkout> [--family <id>|all] [--count N] [--seed S] [--json] [--mermaid-reference <dir> | --no-mermaid]')
    return 2
  }
  const family = option(args, '--family') ?? 'all', count = Number(option(args, '--count') ?? 200), seed = Number(option(args, '--seed') ?? 1)
  const json = args.includes('--json'), noMermaid = args.includes('--no-mermaid')
  const referenceDir = resolve(option(args, '--mermaid-reference') ?? process.env.MERMAID_REFERENCE_DIR ?? join(import.meta.dir, '../../../../mermaid-reference'))
  const started = performance.now()
  // Without Mermaid three classes cannot be found, so a missing reference stops the run.
  const haveMermaid = existsSync(join(referenceDir, 'node_modules/mermaid'))
  if (!haveMermaid && !noMermaid) {
    console.error(`reader-diff: no Mermaid reference at ${referenceDir}. Run \`bun run reference:mermaid\`, set MERMAID_REFERENCE_DIR or pass --mermaid-reference; --no-mermaid runs without it.`)
    return 2
  }

  // Inputs: every real diagram of the chosen families, then `count` mutants each.
  const { detectRegisteredFamilyFromFirstLine, matchMermaidFrontmatter, mermaidFirstLine, realDiagrams } = await own()
  const byFamily = new Map<string, Array<{ id: string; source: string }>>()
  for (const diagram of await realDiagrams(resolve(candidate))) {
    const id = diagram.family ?? detectRegisteredFamilyFromFirstLine(mermaidFirstLine(diagram.source))
    if (!id || (family !== 'all' && id !== family)) continue
    byFamily.set(id, [...byFamily.get(id) ?? [], diagram])
  }
  if (!byFamily.size) { console.error(`reader-diff: no real diagrams of family ${family}`); return 2 }
  const inputs: Array<{ family: string; parent: string; real: boolean; source: string }> = []
  const seen = new Set<string>()
  for (const [id, diagrams] of [...byFamily].sort(([a], [b]) => a.localeCompare(b))) {
    for (const diagram of diagrams) { seen.add(diagram.source); inputs.push({ family: id, parent: diagram.id, real: true, source: diagram.source }) }
    const next = random(seed ^ Number(BigInt(Bun.hash(id)) & 0xffffffffn))
    for (let made = 0, tries = 0; made < count && tries < count * 4; tries++) {
      const parent = diagrams[Math.floor(next() * diagrams.length)]!
      const source = mutate(parent.source, matchMermaidFrontmatter(parent.source)?.source.length ?? 0, next)
      if (seen.has(source)) continue
      seen.add(source)
      inputs.push({ family: id, parent: parent.id, real: false, source })
      made++
    }
  }

  // Both checkouts at once, each in two processes taking half the sources.
  const scratch = mkdtempSync(join(tmpdir(), 'reader-diff-'))
  const run = async (root: string, role: string, from: number, to: number): Promise<Outcome[]> => {
    const input = join(scratch, `${role}-${from}.in.json`), output = join(scratch, `${role}-${from}.json`)
    writeFileSync(input, JSON.stringify(inputs.slice(from, to).map(item => item.source)))
    const child = Bun.spawn(['bun', import.meta.path, '--worker', resolve(root), input, output, role], { stdout: 'inherit', stderr: 'inherit' })
    if (await child.exited !== 0) throw new Error(`reader-diff: the ${role} worker (${root}) exited ${child.exitCode}`)
    return JSON.parse(readFileSync(output, 'utf8')) as Outcome[]
  }
  const half = Math.ceil(inputs.length / 2)
  // Mermaid reads the sources while the checkouts render them.
  const mermaid = haveMermaid && !noMermaid ? await mermaidReader(referenceDir) : undefined
  const verdicts = mermaid ? Promise.all(inputs.map(input => mermaid.read(input.family, input.source))) : undefined
  const [base1, base2, candidate1, candidate2] = await Promise.all([run(base, 'base', 0, half), run(base, 'base', half, inputs.length), run(candidate, 'candidate', 0, half), run(candidate, 'candidate', half, inputs.length)])
  const baseOut = [...base1, ...base2], candidateOut = [...candidate1, ...candidate2]
  rmSync(scratch, { recursive: true, force: true })
  const rows: Row[] = inputs.map((input, index) => ({ ...input, base: baseOut[index]!, candidate: candidateOut[index]!, written: {} }))
  if (mermaid) {
    const read = await verdicts!
    // The written text matters only where Mermaid reads the source (sideFindings).
    await Promise.all(rows.map(async (row, index) => {
      row.mermaid = read[index]
      for (const side of ['base', 'candidate'] as const) {
        const trip = row[side].roundTrip
        if (row.mermaid?.ok && trip.ok && trip.written !== undefined) row.written[side] = await mermaid.read(row.family, trip.written)
      }
    }))
    mermaid.close()
  }

  // A real diagram meets the Mermaid label count on a checkout when its unmutated render there does.
  const meets = (side: Side) => new Map(rows.filter(row => row.real).map(row => {
    const render = row[side].render
    return [row.parent, drew(render) && row.mermaid?.labels !== undefined && render.texts >= row.mermaid.labels] as const
  }))
  const meetsOn = { base: meets('base'), candidate: meets('candidate') }
  type Found = { row: Row; detail: string }
  const classes = new Map<string, Found[]>()
  const add = (name: string, found: Found) => classes.set(name, [...classes.get(name) ?? [], found])
  for (const row of rows) {
    for (const [name, detail] of pairFindings(row)) add(name, { row, detail })
    // A finding is the same on both checkouts when its class and reason are.
    const key = ([name, reason]: [SideClass, string, string]) => `${name}\0${reason}`
    const before = sideFindings(row, 'base', meetsOn.base.get(row.parent) ?? false)
    const after = sideFindings(row, 'candidate', meetsOn.candidate.get(row.parent) ?? false)
    const was = new Set(before.map(key)), is = new Set(after.map(key))
    for (const finding of after) add(`${finding[0]} ${was.has(key(finding)) ? 'also on base' : 'new'}`, { row, detail: finding[2] })
    for (const finding of before) if (!is.has(key(finding))) add(`${finding[0]} fixed`, { row, detail: finding[2] })
  }
  const seconds = (performance.now() - started) / 1000

  const names = [...PAIR_CLASSES, ...SIDE_CLASSES.flatMap(name => [`${name} new`, `${name} also on base`, `${name} fixed`])]
  const report = {
    base: resolve(base), candidate: resolve(candidate), family, count, seed,
    sources: rows.length, real: rows.filter(row => row.real).length,
    mermaid: mermaid ? referenceDir : '--no-mermaid: Mermaid columns left out',
    seconds: Math.round(seconds * 10) / 10,
    classes: names.map(name => {
      const found = classes.get(name) ?? []
      return {
        // Only a class comparing the checkouts, or the new part of one, decides the exit.
        name, invariant: INVARIANT.has(name.replace(/ (new|also on base|fixed)$/, '')), decides: !/ (also on base|fixed)$/.test(name), count: found.length,
        real: found.filter(item => item.row.real).length,
        parents: new Set(found.map(item => item.row.parent)).size,
        families: Object.fromEntries([...new Set(found.map(item => item.row.family))].map(id => [id, found.filter(item => item.row.family === id).length])),
        examples: examples(found).map(({ row, detail }) => ({ family: row.family, parent: row.parent, real: row.real, source: row.source, detail })),
      }
    }),
  }
  if (json) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(`reader-diff ${report.base} -> ${report.candidate}: family ${family}, ${report.sources} sources (${report.real} real), seed ${seed}, ${report.seconds}s`)
    console.log(`Mermaid: ${report.mermaid}`)
    for (const found of report.classes) {
      console.log(`\n${found.invariant && found.decides ? '*' : ' '} ${found.name}: ${found.count} (${found.real} unmutated real diagrams; sources from ${found.parents} real diagrams) ${JSON.stringify(found.families)}`)
      for (const example of found.examples) {
        console.log(`  - ${example.family} ${example.parent}${example.real ? ' (unmutated)' : ''}: ${example.detail.split('\n').join('\n      ')}`)
        console.log(`      ${JSON.stringify(example.source)}`)
      }
    }
  }
  return report.classes.some(found => found.invariant && found.decides && found.count) ? 1 : 0
}

process.exit(await main())
