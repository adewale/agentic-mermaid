import { execFileSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { knownBuiltinFamilies } from '../../src/agent/core.ts'
import { canonical, harvestModernCorpus, type Sample } from './corpus.ts'
import { type AgenticGrammarResult, inspectAgenticGrammar } from './grammar-agentic.ts'
import { curatedFragments } from './grammar-fragments.ts'
import { projectAgenticOperations, projectReferenceOperations } from './grammar-operations.ts'
import { projectReferenceSemantic } from './grammar-semantics.ts'
import { startGrammarReference } from './grammar-reference.ts'
import { announces, ourReading, readsAsFamily, reduceGrammarWitness, reduceSilentRead, SILENT_READ_DEFINITION, type SilentReadExample, spellSource, verifyCodes } from './grammar-silent-reads.ts'
import { agenticMeaningChanged, triageGrammarWitness, type GrammarDefectKind, type GrammarTriageResult } from './grammar-triage.ts'
import type { GrammarObservation, GrammarReferenceReply } from './grammar-types.ts'
import { admitModernReference } from './reference.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const agenticRoot = resolve(HERE, '../..')
const agenticCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: agenticRoot, encoding: 'utf8' }).trim()
const agenticDirty = execFileSync('git', ['status', '--porcelain'], { cwd: agenticRoot, encoding: 'utf8' }).trim().length > 0
const args = process.argv.slice(2)
function option(name: string, fallback: string): string {
  const at = args.indexOf(name)
  if (at < 0) return fallback
  const value = args[at + 1]
  if (!value || value.startsWith('--')) throw new Error(`Missing ${name}`)
  return value
}
if (args.includes('--help')) {
  console.log('bun run eval/mermaid-modern-compat/grammar-run.ts [--mermaid-dir PATH] [--reference-dir PATH] [--fuzz 5000] [--seed 7] [--workers 4] [--families flowchart,sequence | --builtin-only] [--docs-only] [--corpus-limit 0] [--candidates-per-family 0] [--reduce-checks 150] [--output PATH]')
  process.exit(0)
}
const upstream = resolve(option('--mermaid-dir', process.env.MERMAID_UPSTREAM_DIR ?? join(HERE, '../../../mermaid')))
const referenceDir = resolve(option('--reference-dir', process.env.MERMAID_REFERENCE_DIR ?? join(HERE, '../../../mermaid-reference')))
const output = resolve(option('--output', join(HERE, 'output/grammar')))
const fuzz = Number(option('--fuzz', '5000')),
  seed = Number(option('--seed', '7')),
  workers = Number(option('--workers', '4')),
  corpusLimit = Number(option('--corpus-limit', '0')),
  candidatesPerFamily = Number(option('--candidates-per-family', '0')),
  reduceChecks = Number(option('--reduce-checks', '150'))
if (!Number.isSafeInteger(fuzz) || fuzz < 0 || fuzz > 100_000) throw new Error('--fuzz must be 0..100000 per family')
if (!Number.isSafeInteger(seed)) throw new Error('--seed must be an integer')
if (!Number.isSafeInteger(workers) || workers < 1 || workers > 8) throw new Error('--workers must be 1..8')
for (const [name, value, maximum] of [['corpus-limit', corpusLimit, 100_000], ['candidates-per-family', candidatesPerFamily, 32], ['reduce-checks', reduceChecks, 1000]] as const)
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new Error(`--${name} must be 0..${maximum}`)
const reference = admitModernReference(upstream, referenceDir)
const harvested = harvestModernCorpus(upstream, !args.includes('--docs-only'))
const allFamilies = [...harvested.expectedFamilies].sort()
const builtinFamilies = new Set<string>(knownBuiltinFamilies())
const families = option('--families', allFamilies.filter(family => !args.includes('--builtin-only') || builtinFamilies.has(family)).join(','))
  .split(',')
  .filter(Boolean)
for (const family of families) if (!harvested.expectedFamilies.has(family)) throw new Error(`Unknown core family: ${family}`)
mkdirSync(output, { recursive: true })

interface Counters {
  inputs: number
  referenceAccepted: number
  referenceRejected: number
  agenticAccepted: number
  agenticRejected: number
  agenticUnsupported: number
  acceptanceSame: number
  referenceOnly: number
  agenticOnly: number
  structured: number
  opaque: number
  preserved: number
  envelopeRejected: number
  writerCompared: number
  writerRejected: number
  writerRejectedFromAccepted: number
  writerRejectedFromRejected: number
  writerFamilyChanged: number
  unchangedSource: number
  tokenStreamsCompared: number
  tokenStreamsChanged: number
  actionStreamsCompared: number
  actionStreamsChanged: number
  astCompared: number
  astChanged: number
  modelCompared: number
  modelDriftCandidates: number
  unstableObservations: number
  agenticStatementStreamsObserved: number
  agenticStatementEvents: number
  agenticTokenStreamsObserved: number
  agenticTokenEvents: number
  agenticMutationStreamsObserved: number
  agenticMutationEvents: number
  agenticControlsCompared: number
  agenticControlsChanged: number
  agenticSemanticsCompared: number
  agenticSemanticsChanged: number
  agenticSemanticsUnavailable: number
  agenticOperationsCompared: number
  agenticOperationsChanged: number
  agenticOperationsUnavailable: number
  agenticOperationItemsCompared: number
  referenceOperationItemsCompared: number
  /** Pinned Mermaid rejects and ours reads the family; verify was asked. */
  readsMermaidRejects: number
  silentReads: number
}
const counters = (): Counters => ({
  inputs: 0,
  referenceAccepted: 0,
  referenceRejected: 0,
  agenticAccepted: 0,
  agenticRejected: 0,
  agenticUnsupported: 0,
  acceptanceSame: 0,
  referenceOnly: 0,
  agenticOnly: 0,
  structured: 0,
  opaque: 0,
  preserved: 0,
  envelopeRejected: 0,
  writerCompared: 0,
  writerRejected: 0,
  writerRejectedFromAccepted: 0,
  writerRejectedFromRejected: 0,
  writerFamilyChanged: 0,
  unchangedSource: 0,
  tokenStreamsCompared: 0,
  tokenStreamsChanged: 0,
  actionStreamsCompared: 0,
  actionStreamsChanged: 0,
  astCompared: 0,
  astChanged: 0,
  modelCompared: 0,
  modelDriftCandidates: 0,
  unstableObservations: 0,
  agenticStatementStreamsObserved: 0,
  agenticStatementEvents: 0,
  agenticTokenStreamsObserved: 0,
  agenticTokenEvents: 0,
  agenticMutationStreamsObserved: 0,
  agenticMutationEvents: 0,
  agenticControlsCompared: 0,
  agenticControlsChanged: 0,
  agenticSemanticsCompared: 0,
  agenticSemanticsChanged: 0,
  agenticSemanticsUnavailable: 0,
  agenticOperationsCompared: 0,
  agenticOperationsChanged: 0,
  agenticOperationsUnavailable: 0,
  agenticOperationItemsCompared: 0,
  referenceOperationItemsCompared: 0,
  readsMermaidRejects: 0,
  silentReads: 0,
})
const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
function assertReferenceInstrumentation(reply: GrammarReferenceReply, context: string): void {
  if (reply.instrumentationErrors?.length) throw new Error(`Reference instrumentation error in ${context}: ${reply.instrumentationErrors.join('; ')}`)
}
function assertParserInstrumentation(result: AgenticGrammarResult, context: string): void {
  const observation = result.parser.observation
  if (observation.instrumentationErrors?.length) throw new Error(`Agentic parser instrumentation error in ${context}: ${observation.instrumentationErrors.join('; ')}`)
  if (observation.control && !observation.control.same) throw new Error(`Observation changed the Agentic parser result in ${context}: ${JSON.stringify(observation.control)}`)
}
/** Sort object keys only. Ordered events, edges, declarations and parent links
 * remain in the independently selected family semantics. */
function orderedValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(orderedValue)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, orderedValue(item)]),
    )
  return value
}
function compareAgenticSemantic(before: GrammarReferenceReply, agentic: AgenticGrammarResult) {
  if (!before.accepted) return { status: 'unavailable' as const, reason: 'Reference grammar rejected this input' }
  if (agentic.parser.status !== 'accepted') return { status: 'unavailable' as const, reason: `Agentic parser ${agentic.parser.status}` }
  const ours = agentic.parser.observation.semantic
  const reference = projectReferenceSemantic(before.requestedFamily, before)
  if (!ours || !reference) return { status: 'unavailable' as const, reason: 'No independent selected-field adapter for this family/model' }
  if (!equal([...ours.fields].sort(), [...reference.fields].sort())) throw new Error(`Agentic/reference semantic field scopes differ for ${before.requestedFamily}`)
  const left = orderedValue(reference.value),
    right = orderedValue(ours.value)
  const same = equal(left, right)
  return { status: 'compared' as const, same, fields: ours.fields, reference: reference.value, ...(same ? {} : { firstDifference: firstDifference(left, right) }) }
}
function firstDifference(a: unknown, b: unknown, path = '$'): unknown {
  if (equal(a, b)) return undefined
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>,
      right = b as Record<string, unknown>
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const difference = firstDifference(left[key], right[key], `${path}.${key}`)
      if (difference !== undefined) return difference
    }
  }
  return { path, before: a ?? null, after: b ?? null }
}
function compareObservation<T>(before: GrammarObservation<T>, after: GrammarObservation<T>, control?: GrammarObservation<T>) {
  if (before.status !== 'available' || after.status !== 'available') return { status: 'unavailable' as const }
  if (control && (control.status !== 'available' || !equal(before.value, control.value))) return { status: 'unstable' as const }
  return { status: 'compared' as const, same: equal(before.value, after.value), ...(equal(before.value, after.value) ? {} : { firstDifference: firstDifference(before.value, after.value) }) }
}
function compareModels(before: GrammarReferenceReply, after: GrammarReferenceReply, control?: GrammarReferenceReply) {
  if (!before.snapshot || !after.snapshot) return { status: 'unavailable' as const }
  const original = before.snapshot.data,
    serialized = after.snapshot.data
  const keys = [...new Set([...Object.keys(original), ...Object.keys(serialized)])].sort()
  const excluded = control?.snapshot ? keys.filter(key => !equal(original[key], control.snapshot!.data[key])) : []
  const stable = keys.filter(key => !excluded.includes(key))
  if (!stable.length) return { status: 'unavailable' as const, excluded }
  const changed = stable.filter(key => !equal(original[key], serialized[key]))
  return { status: 'compared' as const, same: changed.length === 0, changed, excluded, ...(changed.length ? { firstDifference: firstDifference(original[changed[0]!], serialized[changed[0]!], `$.${changed[0]}`) } : {}) }
}

function compareAgenticOperations(before: GrammarReferenceReply, agentic: AgenticGrammarResult) {
  const mutations = agentic.parser.observation.mutations
  if (mutations.status !== 'available') return { status: 'unavailable' as const, reason: mutations.reason }
  const ours = projectAgenticOperations(before.requestedFamily, mutations.value),
    reference = projectReferenceOperations(before.requestedFamily, before)
  if (!ours || !reference) return { status: 'unavailable' as const, reason: 'Recorded Agentic mutation/reference action operands are not available for this family' }
  if (!before.accepted || agentic.parser.status !== 'accepted') return { status: 'unavailable' as const, reason: 'Both engines must accept before ordered operations are compared', ours, reference }
  if (!ours.operations.length && !reference.operations.length) return { status: 'unavailable' as const, reason: 'Neither trace contains an operation in the declared scope', ours, reference }
  const left = orderedValue(reference.operations),
    right = orderedValue(ours.operations),
    same = equal(left, right)
  return { status: 'compared' as const, same, ours, reference, ...(same ? {} : { firstDifference: firstDifference(left, right) }) }
}

interface Comparison {
  acceptance: 'unavailable' | 'same' | 'reference-only' | 'agentic-only'
  writerAccepted?: boolean
  writerError?: string
  writerFamilySame?: boolean
  tokens?: ReturnType<typeof compareObservation>
  actions?: ReturnType<typeof compareObservation>
  ast?: ReturnType<typeof compareObservation>
  model?: ReturnType<typeof compareModels>
  agenticSemantic: ReturnType<typeof compareAgenticSemantic>
  agenticOperations: ReturnType<typeof compareAgenticOperations>
}
function compareCase(before: GrammarReferenceReply, agentic: AgenticGrammarResult, after?: GrammarReferenceReply, control?: GrammarReferenceReply): Comparison {
  const acceptance = agentic.parser.status === 'unsupported' ? 'unavailable' : before.accepted === (agentic.parser.status === 'accepted') ? 'same' : before.accepted ? 'reference-only' : 'agentic-only'
  const agenticSemantic = compareAgenticSemantic(before, agentic)
  const agenticOperations = compareAgenticOperations(before, agentic)
  if (!after) return { acceptance, agenticSemantic, agenticOperations }
  const familySame = canonical(before.type) === canonical(after.detectedType ?? after.type)
  return {
    acceptance,
    agenticSemantic,
    agenticOperations,
    writerAccepted: after.accepted,
    writerFamilySame: familySame,
    ...(after.error ? { writerError: after.error } : {}),
    ...(before.accepted && after.accepted
      ? {
          tokens: compareObservation(before.tokens, after.tokens, control?.tokens),
          actions: compareObservation(before.actions, after.actions, control?.actions),
          ast: compareObservation(before.ast, after.ast, control?.ast),
          model: compareModels(before, after, control),
        }
      : {}),
  }
}
function count(c: Counters, before: GrammarReferenceReply, agentic: AgenticGrammarResult, result: Comparison, unchanged: boolean): void {
  c.inputs++
  if (before.accepted) c.referenceAccepted++
  else c.referenceRejected++
  if (agentic.parser.status === 'accepted') c.agenticAccepted++
  else if (agentic.parser.status === 'rejected') c.agenticRejected++
  else c.agenticUnsupported++
  const ours = agentic.parser.observation
  for (const [field, streams, events] of [
    ['statements', 'agenticStatementStreamsObserved', 'agenticStatementEvents'],
    ['tokens', 'agenticTokenStreamsObserved', 'agenticTokenEvents'],
    ['mutations', 'agenticMutationStreamsObserved', 'agenticMutationEvents'],
  ] as const)
    if (ours[field].status === 'available') {
      c[streams]++
      c[events] += ours[field].value.length
    }
  if (ours.control) {
    c.agenticControlsCompared++
    if (!ours.control.same) c.agenticControlsChanged++
  }
  if (result.agenticSemantic.status === 'compared') {
    c.agenticSemanticsCompared++
    if (!result.agenticSemantic.same) c.agenticSemanticsChanged++
  } else c.agenticSemanticsUnavailable++
  if (result.agenticOperations.status === 'compared') {
    c.agenticOperationsCompared++
    if (!result.agenticOperations.same) c.agenticOperationsChanged++
    c.agenticOperationItemsCompared += result.agenticOperations.ours.operations.length
    c.referenceOperationItemsCompared += result.agenticOperations.reference.operations.length
  } else c.agenticOperationsUnavailable++
  if (result.acceptance === 'same') c.acceptanceSame++
  else if (result.acceptance === 'reference-only') c.referenceOnly++
  else if (result.acceptance === 'agentic-only') c.agenticOnly++
  if (agentic.envelope.status === 'rejected') c.envelopeRejected++
  else if (agentic.envelope.representation === 'structured') c.structured++
  else if (agentic.envelope.representation === 'opaque') c.opaque++
  else if (agentic.envelope.representation === 'preserved') c.preserved++
  if (result.writerAccepted !== undefined) {
    c.writerCompared++
    if (!result.writerAccepted) {
      c.writerRejected++
      if (before.accepted) c.writerRejectedFromAccepted++
      else c.writerRejectedFromRejected++
    }
    if (!result.writerFamilySame) c.writerFamilyChanged++
    if (unchanged) c.unchangedSource++
  }
  for (const [field, compared, changed] of [
    ['tokens', 'tokenStreamsCompared', 'tokenStreamsChanged'],
    ['actions', 'actionStreamsCompared', 'actionStreamsChanged'],
    ['ast', 'astCompared', 'astChanged'],
    ['model', 'modelCompared', 'modelDriftCandidates'],
  ] as const) {
    const observation = result[field]
    if (observation?.status === 'compared') {
      c[compared]++
      if (!observation.same) c[changed]++
    }
    if (observation?.status === 'unstable') c.unstableObservations++
  }
}

function random(initial: number): () => number {
  let state = initial >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
function mutate(seeds: readonly Sample[], fragments: readonly string[], rnd: () => number): { source: string; parent: string } {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!
  const parent = pick(seeds)
  let source = parent.source
  const edits = 1 + Math.floor(rnd() * 3)
  for (let i = 0; i < edits; i++) {
    const at = Math.floor(rnd() * (source.length + 1)),
      choice = rnd()
    if (choice < 0.35) source = source.slice(0, at) + pick(fragments) + source.slice(at)
    else if (choice < 0.6) source = source.slice(0, at) + source.slice(at + 1 + Math.floor(rnd() * 3))
    else if (choice < 0.75) {
      const other = pick(seeds).source,
        from = Math.floor(rnd() * other.length)
      source = source.slice(0, at) + other.slice(from, from + Math.floor(rnd() * 20)) + source.slice(at)
    } else if (choice < 0.9) source = source.slice(0, at) + source.slice(at, at + Math.floor(rnd() * 6)) + source.slice(at)
    else source = source.slice(0, at) + pick(fragments) + source.slice(at + 1)
  }
  return { source, parent: parent.id }
}

// Ours runs on this one thread, so a hang in it blocks every worker and no
// error ever names the input. Each call into ours first records its input;
// a run that never finishes leaves the last one behind.
const inProgress = join(output, 'in-progress.json')
const entering = (family: string, id: string, stage: string, source: string): void => writeFileSync(inProgress, JSON.stringify({ family, id, stage, source }) + '\n')
/** Silent reads reduced per family; the rest are counted, not reduced. */
const SILENT_REDUCTIONS = args.includes('--candidates-per-family') ? candidatesPerFamily : 8
interface ContractExample {
  family: string
  id: string
  seed: number
  contract: GrammarDefectKind
  source: string
  original: string
  triage: GrammarTriageResult
}
const pending = [...families]
const results: Array<{ family: string; silentReads: { corpus: number; mutations: number; examples: SilentReadExample[] }; contractCandidates: { checked: number; examples: ContractExample[] } }> = []
// A timeout must leave an explicitly partial receipt, including already
// completed families, rather than a stale successful summary from an old run.
const checkpoint = (): void => writeFileSync(join(output, 'summary.json'), JSON.stringify({
  status: 'incomplete', reference, agenticCommit, agenticDirty, seed, mutationsPerFamily: fuzz,
  familiesAssessed: results.length, familiesRequested: families.length,
  silentReads: { examples: results.flatMap(row => row.silentReads.examples) },
  contractCandidates: { examples: results.flatMap(row => row.contractCandidates.examples) },
  families: results,
}, null, 2) + '\n')
checkpoint()
async function worker(): Promise<void> {
  const oracle = startGrammarReference(referenceDir, upstream)
  try {
    for (let family = pending.shift(); family; family = pending.shift()) {
      const allSamples = [...harvested.corpus.values()].filter(sample => sample.provenance.some(origin => origin.familyHint === family))
      const validSeed = allSamples.find(sample => sample.provenance.some(origin => origin.kind === 'docs' && origin.familyHint === family))
      if (!validSeed) throw new Error(`No official documentation seed for ${family}`)
      let samples = allSamples
      if (corpusLimit) {
        const pool = allSamples.filter(sample => sample.source.length <= 4000)
        const choose = random(seed)
        for (let i = pool.length - 1; i > 0; i--) {
          const at = Math.floor(choose() * (i + 1))
          ;[pool[i], pool[at]] = [pool[at]!, pool[i]!]
        }
        samples = pool.slice(0, corpusLimit)
      }
      entering(family, validSeed.id, 'prepare-reference', validSeed.source)
      const preparation = await oracle.prepare(family, validSeed.source)
      // Observation hooks must preserve the release parser's behavior. Only
      // getters stable under an observed repeat can establish that control.
      const observedSeed = await oracle.parse(family, validSeed.source)
      assertReferenceInstrumentation(observedSeed, `${family}/seed/observed`)
      const unobservedSeed = await oracle.control(family, validSeed.source)
      assertReferenceInstrumentation(unobservedSeed, `${family}/seed/unobserved`)
      const repeatedSeed = await oracle.parse(family, validSeed.source)
      assertReferenceInstrumentation(repeatedSeed, `${family}/seed/repeated`)
      const observationControl = compareModels(observedSeed, unobservedSeed, repeatedSeed)
      if (observedSeed.accepted !== unobservedSeed.accepted || (observationControl.status === 'compared' && !observationControl.same)) {
        throw new Error(`Observation changed the real reference semantics for ${family}: ${JSON.stringify(observationControl)}`)
      }
      const corpusCounts = counters(),
        mutationCounts = counters()
      // Token images Mermaid's lexer produced on this family's corpus; the
      // fixed fragments of grammar-fragments.ts join them before mutation.
      const vocabulary = new Set<string>()
      const examples: unknown[] = []
      const silent: Array<{ sample: Sample; verify: string[] }> = []
      const contracts = new Map<GrammarDefectKind, Array<{ sample: Sample; triage: GrammarTriageResult }>>()
      let contractChecks = 0
      const stream = openSync(join(output, `${family}.jsonl`), 'w')
      let details = 0
      const detailCounts = new Map<string, number>()
      const detailStream = openSync(join(output, `${family}-examples.jsonl`), 'w')
      try {
        async function assess(batch: readonly Sample[], c: Counters): Promise<void> {
          const originals = await oracle.parseMany(batch.map(sample => ({ family: family!, source: sample.source })))
          originals.forEach((reply, i) => assertReferenceInstrumentation(reply, `${family}/${batch[i]!.id}/original`))
          const local = batch.map(sample => {
            entering(family!, sample.id, 'inspect', sample.source)
            return inspectAgenticGrammar(family!, sample.source)
          })
          local.forEach((result, i) => assertParserInstrumentation(result, `${family}/${batch[i]!.id}`))
          const extraRequests: Array<{ family: string; source: string }> = []
          const indices = batch.map((sample, i) => {
            const serialized = local[i]!.serialized
            if (serialized === undefined) return undefined
            if (serialized === sample.source) return { unchanged: true as const }
            const afterIndex = extraRequests.length
            extraRequests.push({ family: family!, source: serialized })
            const controlIndex = originals[i]!.accepted ? extraRequests.length : undefined
            if (controlIndex !== undefined) extraRequests.push({ family: family!, source: sample.source })
            return { unchanged: false as const, afterIndex, controlIndex }
          })
          const extra = extraRequests.length ? await oracle.parseMany(extraRequests) : []
          for (let i = 0; i < batch.length; i++) {
            const sample = batch[i]!,
              before = originals[i]!,
              agentic = local[i]!,
              index = indices[i]
            const after = index ? (index.unchanged ? before : extra[index.afterIndex]) : undefined
            const control = index && !index.unchanged && index.controlIndex !== undefined ? extra[index.controlIndex] : undefined
            if (after) assertReferenceInstrumentation(after, `${family}/${sample.id}/serialized`)
            if (control) assertReferenceInstrumentation(control, `${family}/${sample.id}/original-repeat`)
            const result = compareCase(before, agentic, after, control)
            count(c, before, agentic, result, index?.unchanged === true)
            if (before.tokens.status === 'available' && vocabulary.size < 240) for (const [, image] of before.tokens.value) if (image && image.length <= 40) vocabulary.add(image)
            let verify: string[] | undefined
            const sameFamily = agentic.envelope.family === family
            const sourceOnly = sameFamily && agentic.envelope.status === 'accepted' && (agentic.envelope.representation === 'opaque' || agentic.envelope.representation === 'preserved')
            if ((!before.accepted && readsAsFamily(family!, agentic)) || (candidatesPerFamily > 0 && sourceOnly)) {
              if (!before.accepted && readsAsFamily(family!, agentic)) c.readsMermaidRejects++
              entering(family!, sample.id, 'verify', sample.source)
              verify = verifyCodes(sample.source)
              if (!before.accepted && readsAsFamily(family!, agentic) && !announces(verify)) {
                c.silentReads++
                if (silent.length < SILENT_REDUCTIONS) silent.push({ sample, verify })
              }
            }
            // Shortlist actual public-contract observations independently of
            // admission mismatches. Raw reference model/action/token changes
            // remain diagnostics and cannot select these witnesses.
            const hints: GrammarDefectKind[] = []
            if (sameFamily && agentic.envelope.representation === 'structured' && after && (!after.accepted || result.writerFamilySame === false)) hints.push('portable-export')
            if (sameFamily && agentic.envelope.representation === 'structured' && agentic.parser.status === 'rejected') hints.push('agentic-admission')
            if (sourceOnly && verify && !announces(verify)) hints.push('source-only-admission')
            if (verify?.some(code => code.startsWith('THREW:'))) hints.push('verification-error')
            if (agentic.parser.status === 'accepted' && agentic.envelope.status === 'rejected') hints.push('portable-export')
            if (candidatesPerFamily && agentic.parser.status === 'accepted' && agentic.serialized !== undefined && agentic.serialized !== sample.source) {
              const reloaded = inspectAgenticGrammar(family!, agentic.serialized)
              assertParserInstrumentation(reloaded, `${family}/${sample.id}/agentic-reload`)
              if (reloaded.parser.status !== 'accepted') hints.push('agentic-reload')
              if (agenticMeaningChanged(family!, agentic.parser.observation, reloaded.parser.observation)) hints.push('meaning-change')
            }
            if (hints.some(kind => (contracts.get(kind)?.length ?? 0) < candidatesPerFamily)) {
              entering(family!, sample.id, 'contract-triage', sample.source)
              const triage = await triageGrammarWitness({ family: family!, source: sample.source }, async (_, source) => source === sample.source ? before : source === agentic.serialized && after ? after : oracle.control(family!, source))
              contractChecks++
              for (const { kind } of triage.defects) {
                const retained = contracts.get(kind) ?? []
                if (retained.length < candidatesPerFamily && !retained.some(row => row.sample.source === sample.source)) retained.push({ sample, triage })
                contracts.set(kind, retained)
              }
            }
            const compact = {
              id: sample.id,
              source: sample.source,
              origins: sample.provenance,
              reference: { accepted: before.accepted, type: before.type, error: before.error, engine: before.engine, tokens: before.tokens.status, actions: before.actions.status, ast: before.ast.status, instrumentationErrors: before.instrumentationErrors },
              agentic,
              comparison: result,
              ...(verify ? { verify, silentRead: !announces(verify) } : {}),
            }
            writeSync(stream, JSON.stringify(compact) + '\n')
            const reason =
              result.acceptance === 'reference-only' || result.acceptance === 'agentic-only'
                ? 'agentic-admission'
                : result.writerAccepted === false
                  ? 'writer-rejection'
                  : result.agenticSemantic.status === 'compared' && !result.agenticSemantic.same
                    ? 'agentic-semantic-drift'
                    : result.agenticOperations.status === 'compared' && !result.agenticOperations.same
                      ? 'agentic-operation-drift'
                      : result.model?.status === 'compared' && !result.model.same
                        ? 'model-drift'
                        : result.ast?.status === 'compared' && !result.ast.same
                          ? 'ast-drift'
                          : result.actions?.status === 'compared' && !result.actions.same
                            ? 'action-stream'
                            : result.tokens?.status === 'compared' && !result.tokens.same
                              ? 'token-stream'
                              : undefined
            if (reason && details < 48 && (detailCounts.get(reason) ?? 0) < 8) {
              writeSync(detailStream, JSON.stringify({ ...compact, originalGrammar: before, serializedGrammar: after, originalRepeat: control }) + '\n')
              examples.push({ id: sample.id, reason, comparison: result })
              details++
              detailCounts.set(reason, (detailCounts.get(reason) ?? 0) + 1)
            }
          }
        }
        for (let at = 0; at < samples.length; at += 32) await assess(samples.slice(at, at + 32), corpusCounts)
        const seeds = samples.filter(sample => sample.source.length <= 4000)
        if (!seeds.length) throw new Error(`No bounded mutation seeds for ${family}`)
        const rnd = random(seed)
        const curated = curatedFragments(family)
        const fragments = [...new Set([...curated, ...vocabulary])]
        let attempts = 0,
          tooLong = 0
        for (let at = 0; at < fuzz; ) {
          const batch: Sample[] = []
          while (batch.length < Math.min(32, fuzz - at)) {
            if (++attempts > Math.max(1000, fuzz * 10)) throw new Error(`Cannot generate ${fuzz} bounded mutations for ${family}`)
            const mutation = mutate(seeds, fragments, rnd)
            if (mutation.source.length > 4000) {
              tooLong++
              continue
            }
            batch.push({ id: `${family}-mutation-${seed}-${at + batch.length}`, source: mutation.source, provenance: [{ kind: 'mutation', file: '<seeded grammar mutation>', line: at + batch.length + 1, familyHint: family, parent: mutation.parent }] })
          }
          await assess(batch, mutationCounts)
          at += batch.length
          if (at % 1024 === 0) console.log(`${family}: corpus ${samples.length}, mutations ${at}/${fuzz}`)
        }
        // Reduce the first silent reads, corpus before mutations, and list
        // each distinct reduction once with the input it came from.
        const reductions = new Map<string, SilentReadExample>()
        for (const { sample, verify } of silent) {
          entering(family, sample.id, 'reduce', sample.source)
          const source = await reduceSilentRead(family, sample.source, async candidate => (await oracle.control(family!, candidate)).accepted, reduceChecks)
          const seen = reductions.get(source)
          if (seen) {
            seen.occurrences++
            continue
          }
          const mermaid = (await oracle.control(family, source)).error ?? ''
          const parent = sample.provenance.find(origin => origin.parent)?.parent
          reductions.set(source, { family, id: sample.id, ...(parent ? { parent } : {}), seed, source, spelled: spellSource(source), mermaid: mermaid.slice(0, 400), ours: ourReading(family, source), verify: verifyCodes(source), occurrences: 1, original: sample.source, originalVerify: verify })
        }
        const silentReads = { corpus: corpusCounts.silentReads, mutations: mutationCounts.silentReads, reduced: silent.length, examples: [...reductions.values()] }
        const contractExamples: ContractExample[] = []
        for (const [contract, retained] of contracts) for (const { sample, triage } of retained) {
          entering(family, sample.id, `reduce-${contract}`, sample.source)
          const parse = (_: string, source: string) => oracle.control(family!, source)
          const source = await reduceGrammarWitness(sample.source, async candidate => (await triageGrammarWitness({ family: family!, source: candidate }, parse)).defects.some(defect => defect.kind === contract), reduceChecks)
          contractExamples.push({ family, id: sample.id, seed, contract, source, original: sample.source, triage: source === sample.source ? triage : await triageGrammarWitness({ family, source }, parse) })
        }
        const contractCandidates = { checked: contractChecks, examples: contractExamples }
        const row = {
          family,
          agenticAdmissionProfile: 'canonical-renderer-request',
          preparation,
          observationControl,
          corpus: corpusCounts,
          corpusSelection: { available: allSamples.length, selected: samples.length, limit: corpusLimit, method: corpusLimit ? 'Seeded shuffle of sources at most 4000 characters' : 'Full harvested corpus' },
          mutations: mutationCounts,
          mutationGeneration: { requested: fuzz, executed: mutationCounts.inputs, attempts, skippedOver4000: tooLong, seed, fragmentCount: fragments.length, curatedFragmentCount: curated.length },
          silentReads,
          contractCandidates,
          examples,
        }
        results.push(row)
        writeFileSync(join(output, `${family}-summary.json`), JSON.stringify(row, null, 2) + '\n')
        checkpoint()
        console.log(
          `${family}: complete; reference-only ${corpusCounts.referenceOnly + mutationCounts.referenceOnly}, agentic-only ${corpusCounts.agenticOnly + mutationCounts.agenticOnly}, model drift candidates ${corpusCounts.modelDriftCandidates + mutationCounts.modelDriftCandidates}, silent reads ${silentReads.corpus + silentReads.mutations}`,
        )
      } finally {
        closeSync(stream)
        closeSync(detailStream)
      }
    }
  } finally {
    oracle.close()
  }
}

console.log(`Mermaid ${reference.version}: ${families.length} core families, ${fuzz} mutations EACH, seed ${seed}, ${workers} workers`)
await Promise.all(Array.from({ length: Math.min(workers, families.length) }, worker))
results.sort((a, b) => a.family.localeCompare(b.family))
const silentReads = {
  definition: SILENT_READ_DEFINITION,
  total: results.reduce((sum, row) => sum + row.silentReads.corpus + row.silentReads.mutations, 0),
  byFamily: Object.fromEntries(results.filter(row => row.silentReads.corpus + row.silentReads.mutations).map(row => [row.family, { corpus: row.silentReads.corpus, mutations: row.silentReads.mutations }])),
  examples: results.flatMap(row => row.silentReads.examples),
}
const contractCandidates = {
  definition: 'Bounded witnesses of actual portable export, Agentic reload/meaning, or source-diagnostic contracts, confirmed by existing triage; independent of raw admission and reference-stream differences.',
  perFamilyPerContract: candidatesPerFamily,
  reductionChecks: reduceChecks,
  checked: results.reduce((sum, row) => sum + row.contractCandidates.checked, 0),
  examples: results.flatMap(row => row.contractCandidates.examples),
}
const summary = {
  status: 'completed',
  generatedAt: new Date().toISOString(),
  reference,
  agenticCommit,
  agenticDirty,
  agenticCommitAtCompletion: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: agenticRoot, encoding: 'utf8' }).trim(),
  agenticDirtyAtCompletion: execFileSync('git', ['status', '--porcelain'], { cwd: agenticRoot, encoding: 'utf8' }).trim().length > 0,
  invocation: process.argv.slice(2),
  method: {
    reference: 'Actual selected Mermaid grammar, tokens and semantic actions or AST; forced family also on malformed headers.',
    acceptance: 'Actual Agentic renderer parser; opaque/preserved envelopes are separate, unsupported families unavailable.',
    tokensAndActions: 'Original reference stream versus reference parsing of Agentic structured serialization. This is round-trip observation, NOT direct Agentic lexer/yy parity.',
    agenticObservations: 'Actual Agentic-parser consumed classified statements, Flowchart compound fragments and builder operations in actual execution order, including deferred and two-phase writes; values copied at call time. Every observed Agentic parser attempt has an unobserved acceptance/error/model control.',
    agenticTokenParity: 'unavailable: Agentic statement/fragment kinds are not homologous Mermaid terminal kinds; both actual streams are retained separately',
    agenticActionParity: 'unavailable: Agentic builder operations are not the Mermaid yy protocol; both actual operation streams are retained separately',
    agenticSemantics:
      'Independent family adapters compare declared selected semantic fields from Agentic parser models against actual reference getters/actions/AST. Parents, endpoints, marker sides, logical IDs and ordered authored values are retained where applicable. Differences remain diagnostics pending review, not proof of a bug.',
    agenticOperations:
      'Independent scoped adapters compare ordered operands from ACTUAL Agentic mutation events and ACTUAL reference calls, expanding only recorded batch arguments (State/Sequence/Radar). Returned IR, getter snapshots and serialized text are not used to construct operation streams. Operations are never sorted. Every case records scope and selected/unmapped source-event and batch-operand counts; omitted operations and empty traces are not full parity evidence.',
    interpretation:
      'Raw stream differences are diagnostics. Whitespace, declaration ordering, normalization and intentional generous input policies may differ. Round-trip model snapshots compare normalized values from stable getters and retain parent fields, with explicit normalization of non-JSON values/cycles; they cannot alone prove full fidelity. Selected-field Agentic semantics have explicit per-family scope. Drift candidates require semantic review.',
    corpus: 'Official documentation plus static upstream spec literals; extracted literals do not port upstream assertions.',
    unsupported: 'Source-preserved or opaque success is never counted as Agentic grammar or semantic fidelity.',
    silentReads: `${SILENT_READ_DEFINITION} The first ${SILENT_REDUCTIONS} per family, corpus before mutations, are reduced by line and then code point while they stay silent reads; each distinct reduction is listed once.`,
  },
  coreFamiliesAvailable: allFamilies.length,
  familiesAssessed: families.length,
  mutationsPerFamily: fuzz,
  seed,
  skippedInterpolatedTemplates: harvested.skippedInterpolatedTemplates,
  silentReads,
  contractCandidates,
  families: results,
}
writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
rmSync(inProgress, { force: true })
console.log(`\nSilent reads, seed ${seed}: ${silentReads.total} (${SILENT_READ_DEFINITION})`)
for (const [family, counts] of Object.entries(silentReads.byFamily)) console.log(`  ${family}: corpus ${counts.corpus}, mutations ${counts.mutations}`)
for (const example of silentReads.examples) console.log(`  ${example.family} ${example.id} x${example.occurrences}: ${example.spelled}\n    ours (${example.ours.parser} parser, ${example.ours.envelope}): ${JSON.stringify(example.ours.read).slice(0, 300)}`)
console.log(`Saved ${join(output, 'summary.json')}`)
