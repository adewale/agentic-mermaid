import { RESOLVED_SCENE_CAPABILITY } from '../scene/resolved-types.ts'
import { flagEnabled, flagValue, type ParsedArgs } from './args.ts'
import { GLOBAL_USAGE } from './help.ts'
import { CliArgumentError, preflightCli, type PreparedCli } from './preflight.ts'
export * from './args.ts'
export { GLOBAL_USAGE, COMMAND_HELP } from './help.ts'
import { applyMutationBatch, publishedEdit } from '../agent/mutate.ts'
import { applyOps, type VerifySummary } from '../agent/apply.ts'
import type { SourceEditPreservation } from '../agent/source-projection.ts'
// ============================================================================
// am — agentic-mermaid CLI (v4).
// ============================================================================

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DESCRIBE_FORMATS, describeMermaid, describeMermaidTree, isDescribeFormat } from '../agent/describe.ts'
import { describeMermaidFacts } from '../agent/facts.ts'
import type { FamilyConformanceReport } from '../agent/families.ts'
import { BUILTIN_FAMILY_METADATA, builtinFamilyMetadata, getFamily, getFamilyConformanceReport, isBuiltinFamilyId, knownFamilies } from '../agent/families.ts'
import { layoutMermaidWithReceipt, renderMermaidASCII, renderMermaidASCIIWithReceipt, renderMermaidPNG, renderMermaidPNGWithReceipt, renderMermaidSVG } from '../agent/index.ts'
import { verifyMutationResult } from '../agent/apply.ts'
import { parseRegisteredMermaid } from '../agent/parse.ts'
import { serializeMermaid } from '../agent/serialize.ts'
import { synthesizeFromGraph } from '../agent/synthesize.ts'
import { logToolInvocation } from '../agent/trace-log.ts'
import type { AnyMutationOp, LayoutWarning, MutationError, ParsedDiagram, Result, ValidDiagram, WarningCode, WarningOrigin } from '../agent/types.ts'
import { WARNING_SEVERITY, WARNING_TIER } from '../agent/types.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { verifyOptionsProblem } from '../agent/verify-options.ts'
import { WARNING_CATALOG } from '../agent/warning-catalog.ts'
import type { CliRenderFormat } from '../render-contract.ts'
import { CLI_RENDER_FORMATS, DEFAULT_CLI_RENDER_FORMAT, isCliRenderFormat, renderOutputForCliFormat, validateSerializableRenderOptions } from '../render-contract.ts'
import { parseFailedDiagnostic, type RenderErrorDiagnostic } from '../render-error-diagnostic.ts'
import type { StyleInput } from '../scene/style-registry.ts'
import { inferBackend, knownStyleDescriptors, resolveStyleStack, validateStyleSpec } from '../scene/style-registry.ts'
import { collectBatched } from '../shared/batched.ts'
import type { RenderOptions } from '../types.ts'
import { PACKAGE_VERSION } from '../version.ts'
import { EXIT_ARG_ERROR, EXIT_INTERNAL, EXIT_OK, EXIT_VERIFY_FAILED } from './exit-codes.ts'
import { cliStructuredRenderFailure, installCliRenderers, parseErrorEnvelope, parseStyleFlag, preflightCliRenderableSource, readSourceArg, renderSourceToFormatWithReceipt, reportCliFailure, runRenderCommand } from './render.ts'
import { initAgentFiles } from './init-agent.ts'
import { extractMermaidFences } from './markdown-fences.ts'
import { HOSTED_MCP_TOOL_NAMES, inlineToolList, LOCAL_MCP_TOOL_NAMES } from '../mcp/tool-names.ts'
import { compactVerification, verifySummaryPayload } from '../mcp/source-tools.ts'
import { EXISTING_DIAGRAM_WORKFLOW, FAMILY_NARROWING_NOTE, NEW_DIAGRAM_POLICY } from '../shared/agent-workflow.ts'

export { renderSourceToFormatWithReceipt, renderWatchFrame, watchPathForChanges } from './render.ts'
export type { PathWatchHandle, RenderFormatOptions, RenderFormatResult } from './render.ts'

installCliRenderers({ ascii: renderMermaidASCIIWithReceipt, layout: layoutMermaidWithReceipt, png: renderMermaidPNGWithReceipt })

function replacer(_k: string, v: unknown): unknown {
  return v instanceof Map ? Object.fromEntries(v) : v instanceof Set ? Array.from(v) : v
}

export function runCli(argv: string[]): number | Promise<number> {
  const prepared = preflightCli(argv)
  return 'exitCode' in prepared ? prepared.exitCode : runPreparedCli(prepared)
}

/** Argument/help preflight and ordinary commands stay synchronous; batch streams. */
export function runPreparedCli({ args, json }: PreparedCli): number | Promise<number> {
  // Opt-in invocation logging: when AM_TRACE_LOG names a file, append one JSON
  // line per real command run. Shares the sink with the library and hosted MCP
  // (src/agent/trace-log.ts) so the agent-usage eval can grade traceOk from
  // observed calls on ANY channel. The library verify/mutate/create the CLI
  // commands call also log, so `am verify`/`am mutate` are covered even here.
  if (args.command === 'render') return runRenderCommand({ args, json })
  logToolInvocation(args.command)
  try {
    switch (args.command) {
      case 'verify':
        return cmdVerify(args)
      case 'parse':
        return cmdParse(args)
      case 'serialize':
        return cmdSerialize()
      case 'mutate':
        return cmdMutate(args, json)
      case 'preview':
        return cmdPreview(args, json)
      case 'format':
        return cmdFormat(args)
      case 'describe':
        return cmdDescribe(args, json)
      case 'capabilities':
        return cmdCapabilities(args)
      case 'styles':
        return cmdStyles(json)
      case 'llms-txt':
        return cmdLlmsTxt()
      case 'init-agent':
        return cmdInitAgent(args, json)
      case 'batch':
        return cmdBatch().catch(e => reportCliFailure(args, json, e))
      case 'render-markdown':
        return cmdRenderMarkdown(args)
      default:
        process.stderr.write(`Unknown command: ${args.command}\n${GLOBAL_USAGE}`)
        return EXIT_ARG_ERROR
    }
  } catch (e) {
    return reportCliFailure(args, json, e)
  }
}

function cmdVerify(args: ParsedArgs): number {
  const summary = !flagEnabled(args, 'full')
  const source = readSourceArg(args.positional[0])
  const suppressFlag = flagValue(args, 'suppress')
  let suppress: WarningCode[] | undefined
  if (suppressFlag !== undefined) {
    const values = suppressFlag
      .split(',')
      .map(value => value.trim())
      .filter(Boolean)
    const known = new Set(Object.keys(WARNING_SEVERITY))
    if (values.length === 0 || values.some(value => !known.has(value))) {
      throw new CliArgumentError('am verify --suppress accepts only known warning codes')
    }
    suppress = values as WarningCode[]
  }
  const labelCapFlag = flagValue(args, 'label-cap')
  let labelCharCap: number | undefined
  if (labelCapFlag !== undefined) {
    // A flag is text: only decimal digits name the integer the library admits.
    labelCharCap = /^[1-9]\d*$/.test(labelCapFlag.trim()) ? Number(labelCapFlag) : Number.NaN
    if (verifyOptionsProblem({ labelCharCap })) {
      throw new CliArgumentError('am verify --label-cap must be a positive safe integer')
    }
  }
  let style: StyleInput[] | undefined
  const styleFlag = flagValue(args, 'style')
  if (styleFlag !== undefined) {
    try {
      style = parseStyleFlag(styleFlag)
      resolveStyleStack(style)
    } catch (error) {
      throw new CliArgumentError(`am verify --style: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const options = { suppress, labelCharCap, ...(style ? { renderOptions: { style } } : {}) }
  if (flagEnabled(args, 'markdown')) {
    const blocks = verifyMarkdownBlocks(source, options)
    const ok = blocks.every(block => block.ok)
    process.stdout.write(JSON.stringify({ ok, file: args.positional[0] ?? '<stdin>', blocks }, replacer) + '\n')
    return ok ? EXIT_OK : verifyFailureExit(blocks.flatMap(block => block.warnings))
  }
  if (summary) {
    const payload = verifySummaryPayload(source, options)
    process.stdout.write(JSON.stringify(payload, replacer) + '\n')
    return payload.ok ? EXIT_OK : verifyFailureExit(payload.warnings as LayoutWarning[])
  }
  const r = verifyMermaid(source, options)
  process.stdout.write(JSON.stringify(r, replacer) + '\n')
  return r.ok ? EXIT_OK : verifyFailureExit(r.warnings)
}

/** A verify failure whose every error is INTERNAL_ERROR is an engine defect,
 * not the diagram's, so it exits with the internal status. */
function verifyFailureExit(warnings: readonly LayoutWarning[]): number {
  const errors = warnings.filter(warning => WARNING_SEVERITY[warning.code] === 'error')
  return errors.length > 0 && errors.every(warning => warning.code === 'INTERNAL_ERROR') ? EXIT_INTERNAL : EXIT_VERIFY_FAILED
}

function cmdParse(args: ParsedArgs): number {
  // CLI parsing is a transport envelope rather than the closed TypeScript
  // ValidDiagram API. Use the registered parser so a trusted host that installs
  // an extension can inspect the same source it can already render and verify.
  // Built-in payloads remain byte-for-byte the existing ValidDiagram shape.
  const r = parseRegisteredMermaid(readSourceArg(args.positional[0]))
  if (!r.ok) {
    // Error envelope matches the documented batch shape (cli/index.ts:107).
    // Success emits the bare ParsedDiagram payload. Built-in results retain the
    // existing ValidDiagram shape and remain pipeable into `am serialize`.
    process.stdout.write(JSON.stringify(parseErrorEnvelope(r.error)) + '\n')
    return EXIT_ARG_ERROR
  }
  process.stdout.write(JSON.stringify(toJsonSafe(r.value), replacer) + '\n')
  return EXIT_OK
}

function cmdSerialize(): number {
  const stdin = readSourceArg('-')
  let payload: unknown
  try {
    payload = JSON.parse(stdin)
  } catch (e) {
    process.stderr.write(`serialize: invalid JSON: ${(e as Error).message}\n`)
    return EXIT_ARG_ERROR
  }
  const r = synthesizeFromGraph(payload as Parameters<typeof synthesizeFromGraph>[0])
  if (!r.ok) {
    process.stderr.write(`serialize: ${JSON.stringify(r.error)}\n`)
    return EXIT_ARG_ERROR
  }
  process.stdout.write(serializeMermaid(r.value))
  return EXIT_OK
}

type CliMutationError = MutationError | { code: string; message: string; details?: unknown }

/** `family` and `opIndex` mirror the MCP mutate envelope ({ok, family,
 * opIndex?, error}); `error.details` keeps the CLI's {index, op} locator. */
type MutationRunResult =
  | { ok: true; family: string; source: string; verify: VerifySummary; mode?: 'source-preserving'; preservation?: SourceEditPreservation }
  | { ok: false; family: string | null; opIndex?: number; error: CliMutationError; verify?: VerifySummary }

/** `full` embeds verify's complete result; `summary` embeds the compact
 * verification MCP verify returns. Source-preserving edits already embed the
 * compact { ok, warnings, checks } either way. */
export type MutationVerifyView = 'full' | 'summary'

function parseMutationOpsFlag(args: ParsedArgs): Result<AnyMutationOp[], CliMutationError> {
  const opStr = flagValue(args, 'op') ?? ''
  const opsStr = flagValue(args, 'ops') ?? ''
  if (opStr && opsStr) return { ok: false, error: { code: 'INVALID_OP', message: 'mutate accepts either --op or --ops, not both' } }
  if (!opStr && !opsStr) return { ok: false, error: { code: 'INVALID_OP', message: 'mutate requires --op <JSON> or --ops <JSON array|file.json>' } }
  try {
    if (opStr) return { ok: true, value: [JSON.parse(opStr) as AnyMutationOp] }
    const raw = existsSync(opsStr) ? readFileSync(opsStr, 'utf8') : opsStr
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return { ok: false, error: { code: 'INVALID_OP', message: '--ops must be a JSON array of MutationOps' } }
    if (parsed.length === 0) return { ok: false, error: { code: 'INVALID_OP', message: '--ops must contain at least one MutationOp' } }
    return { ok: true, value: parsed as AnyMutationOp[] }
  } catch (e) {
    return { ok: false, error: { code: 'INVALID_OP', message: `invalid mutation JSON: ${(e as Error).message}` } }
  }
}


export function mutateSource(source: string, ops: AnyMutationOp[], preserveSource = false, verifyView: MutationVerifyView = 'full'): MutationRunResult {
  if (preserveSource) {
    const result = applyOps({ source, ops, mode: 'source-preserving' })
    if (!result.ok) {
      const { opIndex } = result
      return { ok: false, family: result.family, ...(opIndex !== undefined ? { opIndex } : {}), error: { ...result.error, ...(opIndex !== undefined ? { details: { index: opIndex, op: ops[opIndex] } } : {}) } }
    }
    return { ok: true, family: result.family, source: result.source, verify: result.verify, mode: 'source-preserving', ...(result.preservation ? { preservation: result.preservation } : {}) }
  }
  const r0 = parseRegisteredMermaid(source)
  if (!r0.ok) {
    return { ok: false, family: null, error: parseFailedDiagnostic(r0.error) }
  }
  const family = r0.value.kind
  if (r0.value.body.kind === 'opaque' || r0.value.body.kind === 'preserved' || r0.value.body.kind === 'extension' || !getFamily(r0.value.kind)?.mutate) {
    return { ok: false, family, error: { code: 'UNSUPPORTED_FAMILY', message: `No structured mutation contract for ${family}` } }
  }
  const batch = applyMutationBatch(r0.value, ops)
  if (!batch.ok) {
    const { opIndex, ...error } = batch.error
    return { ok: false, family, opIndex, error: { ...error, details: { index: opIndex, op: ops[opIndex] } } }
  }
  const { source: written, diagram: current } = publishedEdit(batch.value)
  const { accepted, verification } = verifyMutationResult(current, r0.value)
  const verify = verifyView === 'summary' ? compactVerification(current, verification) : verification
  if (!accepted) {
    return {
      ok: false,
      family,
      error: { code: 'VERIFY_FAILED', message: 'mutated diagram failed verify; source was not emitted', details: verify.warnings },
      verify,
    }
  }
  return { ok: true, family, source: written, verify }
}

function cmdMutate(args: ParsedArgs, json: boolean): number {
  const source = readSourceArg(args.positional[0])
  const ops = parseMutationOpsFlag(args)
  if (!ops.ok) {
    throw new CliArgumentError(`mutate: ${ops.error.message}`)
  }
  const verifyView = flagEnabled(args, 'full') ? 'full' : 'summary'
  // Source-preserving is the default; --canonical selects the whole-diagram rewrite.
  return emitMutationRun(mutateSource(source, ops.value, args.flags.canonical !== true, verifyView), json)
}

function emitMutationRun(r: MutationRunResult, json: boolean): number {
  if (!r.ok) {
    process.stdout.write(JSON.stringify({ ok: false, family: r.family, opIndex: r.opIndex, error: r.error, verify: r.verify }, replacer) + '\n')
    // A source-preserving failure carries its warnings in error.details, not verify.
    const warnings = r.verify?.warnings ?? ('details' in r.error && Array.isArray(r.error.details) ? r.error.details as LayoutWarning[] : [])
    return r.error.code === 'VERIFY_FAILED' ? verifyFailureExit(warnings) : EXIT_ARG_ERROR
  }
  if (!json && r.preservation?.method === 'canonical') process.stderr.write(`mutate: source preservation fell back to canonical serialization: ${r.preservation.reason}\n`)
  process.stdout.write(json ? JSON.stringify({ ok: true, family: r.family, source: r.source, verify: r.verify, ...(r.mode ? { mode: r.mode } : {}), ...(r.preservation ? { preservation: r.preservation } : {}) }, replacer) + '\n' : r.source)
  return EXIT_OK
}

export function buildPreviewHtml(source: string, opts: { security?: 'default' | 'strict' } = {}): Result<string, { code: string; message: string; details?: unknown }> {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) {
    const env = parseErrorEnvelope(parsed.error)
    return { ok: false, error: env.error }
  }
  const svg = renderMermaidSVG(source, { security: opts.security ?? 'strict' })
  const title = parsed.value.meta.frontmatter?.title ?? 'Mermaid preview'
  const escapedTitle = escapeHtml(String(title))
  const escapedSource = escapeHtml(source)
  return {
    ok: true,
    value: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapedTitle}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; grid-template-rows: auto 1fr; background: #f8fafc; color: #0f172a; font-family: system-ui, sans-serif; }
    header { padding: 12px 16px; border-bottom: 1px solid #e2e8f0; background: white; }
    main { padding: 24px; overflow: auto; }
    .canvas { width: max-content; max-width: 100%; margin: 0 auto; background: white; box-shadow: 0 18px 70px rgba(15,23,42,.12); }
    svg { display: block; max-width: 100%; height: auto; }
    details { margin-top: 16px; }
    pre { white-space: pre-wrap; background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; }
  </style>
</head>
<body>
  <header><strong>${escapedTitle}</strong></header>
  <main>
    <div class="canvas">${svg}</div>
    <details><summary>Mermaid source</summary><pre>${escapedSource}</pre></details>
  </main>
</body>
</html>`,
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function openPreviewFile(path: string): { ok: true } | { ok: false; error: string } {
  const override = process.env.AM_OPEN_COMMAND
  const command = override || (process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open')
  const args = override ? [path] : process.platform === 'win32' ? ['/c', 'start', '', path] : [path]
  const r = spawnSync(command, args, { stdio: 'ignore' })
  if (r.error || r.status !== 0) return { ok: false, error: `open command failed: ${command}` }
  return { ok: true }
}

function cmdPreview(args: ParsedArgs, json: boolean): number {
  const source = readSourceArg(args.positional[0])
  const security = 'strict' as const
  const securityFlag = flagValue(args, 'security')
  if (securityFlag !== undefined && securityFlag !== 'strict') {
    throw new CliArgumentError('am preview --security accepts only strict')
  }
  const html = buildPreviewHtml(source, { security })
  if (!html.ok) {
    process.stdout.write(JSON.stringify({ ok: false, error: html.error }) + '\n')
    return EXIT_ARG_ERROR
  }
  const open = flagEnabled(args, 'open')
  let outFile = flagValue(args, 'output') ?? ''
  if (!outFile && open) outFile = join(mkdtempSync(join(tmpdir(), 'am-preview-')), 'preview.html')
  if (outFile) {
    const path = resolve(outFile)
    writeFileSync(path, html.value)
    let opened = false
    if (open) {
      const openedResult = openPreviewFile(path)
      if (!openedResult.ok) {
        process.stderr.write(`am preview --open: ${openedResult.error}\n`)
        return EXIT_INTERNAL
      }
      opened = true
    }
    if (json) process.stdout.write(JSON.stringify({ ok: true, path, opened, bytes: html.value.length }) + '\n')
    else process.stdout.write(`${path}\n`)
    return EXIT_OK
  }
  process.stdout.write(json ? JSON.stringify({ ok: true, html: html.value }) + '\n' : html.value)
  return EXIT_OK
}

function cmdFormat(args: ParsedArgs): number {
  const r = parseRegisteredMermaid(readSourceArg(args.positional[0]))
  if (!r.ok) {
    process.stderr.write(`format: parse failed: ${JSON.stringify(r.error)}\n`)
    return EXIT_ARG_ERROR
  }
  const wrapper = flagEnabled(args, 'canonical-wrapper') ? ('canonical' as const) : ('verbatim' as const)
  process.stdout.write(serializeMermaid(r.value, { wrapper }))
  return EXIT_OK
}

function cmdDescribe(args: ParsedArgs, json: boolean): number {
  const source = readSourceArg(args.positional[0])
  const rawFormat = flagValue(args, 'format')
  const format = rawFormat === undefined ? 'text' : isDescribeFormat(rawFormat) ? rawFormat : undefined
  if (!format) {
    throw new CliArgumentError(`am describe --format must be one of: ${DESCRIBE_FORMATS.join(', ')}`)
  }
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) {
    const env = parseErrorEnvelope(parsed.error)
    if (json || format === 'json') process.stdout.write(JSON.stringify(env) + '\n')
    else process.stderr.write(`describe: parse failed: ${env.error.message}\n`)
    return EXIT_ARG_ERROR
  }
  // Describe is a read surface, but a successful description is still a
  // commit point: it must not certify source that the canonical verifier says
  // cannot render. Keep the failure envelope aligned with the local/hosted MCP
  // describe tools and use the documented verify-failed exit status.
  const verification = verifyMermaid(parsed.value)
  if (!verification.ok) {
    const env = {
      ok: false,
      family: parsed.value.kind,
      warnings: verification.warnings,
    }
    if (json || format === 'json') process.stdout.write(JSON.stringify(env, replacer) + '\n')
    else process.stderr.write(`describe: verify failed: ${verification.warnings.map(warning => warning.code).join(', ')}\n`)
    return verifyFailureExit(verification.warnings)
  }
  // The --json envelope carries verify's warnings in every format, as the
  // MCP describe payload does; plain output stays the bare description.
  const envelope = (payload: Record<string, unknown>): string => JSON.stringify({ ok: true, ...payload, warnings: verification.warnings }, replacer) + '\n'
  if (format === 'json') {
    const tree = describeMermaidTree(parsed.value)
    process.stdout.write(json ? envelope({ tree }) : JSON.stringify(tree) + '\n')
    return EXIT_OK
  }
  if (format === 'facts') {
    const facts = describeMermaidFacts(parsed.value)
    process.stdout.write(json ? envelope({ facts }) : facts.join('\n') + '\n')
    return EXIT_OK
  }
  const described = describeMermaid(parsed.value)
  process.stdout.write(json ? envelope({ text: described }) : described + '\n')
  return EXIT_OK
}

// ---- Loop 7 / A3.1: capabilities ------------------------------------------

type FamilyEditPolicy = 'structured-when-narrowed' | 'source-level-only'

interface FamilyCapability {
  id: string
  identity: {
    id: string
    version: string
    compatibility: Readonly<Record<string, string>>
    provenance: Readonly<Record<string, string>>
  }
  /** Bounded discovery projection. Stable witness ids remain available from
   * `getFamilyConformanceReport`; routine discovery retains every field needed
   * for capability negotiation and diagnostics. */
  conformance: FamilyConformanceDiscovery
  hasMutate: boolean
  hasExtractLabels: boolean
  mutationOps: string[]
  /** Full field shapes for each op — { opKind: [{name, required, type}] }, with
   *  enum vocabularies spelled out inline in `type`. Lets a model fill an op
   *  correctly on the first try instead of guessing field names/values and
   *  learning them only from the INVALID_OP error. Absent for source-level-only
   *  families (no structured ops). */
  opFields?: Record<string, OpFieldDoc[]>
  editPolicy: FamilyEditPolicy
  /** The `as*` narrower to call before structured mutation (e.g. `asState`). */
  narrower?: string
  /** Mermaid header keyword(s) that open this family (e.g. `stateDiagram-v2`,
   *  `architecture-beta`) — so a model authoring from blank opens with the right
   *  header instead of inferring it from `example` or defaulting to flowchart. */
  headers?: readonly string[]
  /** Bounded canonical source (header + core syntax) used by executable
   * registration conformance and agent discovery. */
  example: string
}

interface WarningCodeCapability {
  code: WarningCode
  tier: string
  severity: string
  /** Who can cause this code: the source, its configuration, or the engine. */
  origins: readonly WarningOrigin[]
}

interface CapabilitiesEnvelope {
  resolvedScene: typeof RESOLVED_SCENE_CAPABILITY
  sdkVersion: string
  families: FamilyCapability[]
  warningCodes: WarningCodeCapability[]
  outputFormats: CliRenderFormat[]
}

// Source of truth now lives in the agent layer (src/agent/mutation-ops.ts) so
// the mutators can name their valid ops in errors; imported and re-exported here
// to keep the capabilities envelope and existing `from '../cli/index.ts'`
// importers working.
import { MUTATION_OPS_BY_FAMILY } from '../agent/mutation-ops.ts'

export { MUTATION_OPS_BY_FAMILY }

import { describeOps, hasOpSchema, type OpFieldDoc } from '../agent/op-schema.ts'

type MutableFamilyId = keyof typeof MUTATION_OPS_BY_FAMILY

function boundedStringRecord(value: object): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

type FamilyConformanceDiscovery = Omit<FamilyConformanceReport, 'capabilities'> & {
  readonly capabilities: readonly Omit<FamilyConformanceReport['capabilities'][number], 'witnessId'>[]
}

/** Keep routine capability negotiation bounded without weakening the full
 * public conformance report. The rest projection deliberately carries future
 * result fields forward; only the audit-oriented witness locator is omitted. */
function familyConformanceDiscovery(report: FamilyConformanceReport): FamilyConformanceDiscovery {
  return {
    ...report,
    capabilities: report.capabilities.map(({ witnessId: _witnessId, ...result }) => result),
  }
}

export function buildCapabilities(): CapabilitiesEnvelope {
  const sdkVersion = PACKAGE_VERSION
  const mutableFamilies = new Set(Object.keys(MUTATION_OPS_BY_FAMILY))
  const families: FamilyCapability[] = knownFamilies().map(id => {
    const p = getFamily(id)!
    const mutationOps = id in MUTATION_OPS_BY_FAMILY ? [...MUTATION_OPS_BY_FAMILY[id as MutableFamilyId]] : []
    const editPolicy: FamilyEditPolicy = mutationOps.length > 0 ? 'structured-when-narrowed' : 'source-level-only'
    return {
      id,
      identity: {
        id: p.identity.id,
        version: p.identity.version,
        compatibility: boundedStringRecord(p.identity.compatibility),
        provenance: boundedStringRecord(p.identity.provenance),
      },
      conformance: familyConformanceDiscovery(getFamilyConformanceReport(id)!),
      // Capabilities describe the public agent surface, not whether the
      // implementation currently lives in a FamilyDescriptor hook or central
      // dispatch. Every registered family parses, serializes, verifies, and
      // renders — so those constant booleans are omitted (they read as a
      // "probe-me" menu with nothing to branch on). Only what actually varies
      // is emitted: whether structured mutation and label extraction apply.
      hasMutate: mutableFamilies.has(id),
      hasExtractLabels: Boolean(p.extractLabels),
      mutationOps,
      opFields: hasOpSchema(id) ? describeOps(id) : undefined,
      editPolicy,
      narrower: isBuiltinFamilyId(id) ? builtinFamilyMetadata(id)?.narrower : undefined,
      headers: p.headers,
      example: p.example,
    }
  })
  const warningCodes: WarningCodeCapability[] = (Object.keys(WARNING_SEVERITY) as WarningCode[]).map(code => ({
    code,
    tier: WARNING_TIER[code],
    severity: WARNING_SEVERITY[code],
    origins: WARNING_CATALOG[code].origins,
  }))
  return {
    sdkVersion,
    resolvedScene: RESOLVED_SCENE_CAPABILITY,
    families,
    warningCodes,
    outputFormats: [...CLI_RENDER_FORMATS],
  }
}

function cmdStyles(json: boolean): number {
  const rows = knownStyleDescriptors().map(descriptor => ({
    name: descriptor.inputName,
    canonicalId: descriptor.identity.id,
    label: descriptor.displayLabel,
    kind: descriptor.kind,
    isDefault: descriptor.isDefault,
    backend: inferBackend(descriptor.spec),
    ...(descriptor.spec.intent ? { intent: descriptor.spec.intent } : {}),
    blurb: descriptor.spec.blurb ?? '',
  }))
  if (json) {
    process.stdout.write(JSON.stringify(rows) + '\n')
    return EXIT_OK
  }
  const nameWidth = Math.max(...rows.map(r => r.name.length))
  for (const r of rows) {
    process.stdout.write(`${r.name.padEnd(nameWidth)}  ${r.kind.padEnd(7)}  ${r.blurb}\n`)
  }
  process.stdout.write(`\nStack styles with: am render <file> --style <name[,name|file.json...]> [--seed N]\nAuthor your own: docs/style-authoring.md (JSON records; validate with validateStyleSpec).\n`)
  return EXIT_OK
}

/** `--summary` view: what an agent needs to pick a family and its typed path,
 * with one `--family` call for the op field schemas, conformance and example. */
export interface CapabilitiesSummary {
  view: 'summary'
  sdkVersion: string
  families: Array<Pick<FamilyCapability, 'id' | 'editPolicy' | 'narrower' | 'headers' | 'mutationOps'>>
  warningCodes: WarningCode[]
  outputFormats: CliRenderFormat[]
  detail: string
}

export function capabilitiesSummary(capabilities: CapabilitiesEnvelope): CapabilitiesSummary {
  return {
    view: 'summary',
    sdkVersion: capabilities.sdkVersion,
    families: capabilities.families.map(({ id, editPolicy, narrower, headers, mutationOps }) => ({ id, editPolicy, narrower, headers, mutationOps })),
    warningCodes: capabilities.warningCodes.map(warning => warning.code),
    outputFormats: capabilities.outputFormats,
    detail: 'am capabilities --family <id>[,<id>...] for opFields, conformance, identity and example',
  }
}

/** The envelope with `families` narrowed to the requested ids, in request order. */
export function capabilitiesForFamilies(capabilities: CapabilitiesEnvelope, ids: readonly string[]): CapabilitiesEnvelope {
  const byId = new Map(capabilities.families.map(family => [family.id, family]))
  const unknown = ids.filter(id => !byId.has(id))
  if (ids.length === 0 || unknown.length > 0) {
    throw new CliArgumentError(`am capabilities --family: ${ids.length === 0 ? 'expected one or more family ids' : `unknown family ${unknown.map(id => JSON.stringify(id)).join(', ')}`}; valid ids: ${[...byId.keys()].join(', ')}`)
  }
  return { ...capabilities, families: [...new Set(ids)].map(id => byId.get(id)!) }
}

/** `am capabilities`: `--summary` and `--full` choose the view; without
 * either, the index unless `--family` asks for those families' full entries. */
function capabilitiesSummaryRequested(args: ParsedArgs, summaryByDefault: boolean): boolean {
  const summary = flagEnabled(args, 'summary')
  const full = flagEnabled(args, 'full')
  if (summary && full) throw new CliArgumentError('am capabilities: --summary and --full are mutually exclusive')
  return summary || (!full && summaryByDefault)
}

function cmdCapabilities(args: ParsedArgs): number {
  const familyFlag = flagValue(args, 'family')
  // --family asks for the named families' detail (opFields, example), so it
  // keeps their full entries unless --summary is explicit.
  const summary = capabilitiesSummaryRequested(args, familyFlag === undefined)
  let capabilities = buildCapabilities()
  if (familyFlag !== undefined) capabilities = capabilitiesForFamilies(capabilities, familyFlag.split(',').map(id => id.trim()).filter(Boolean))
  process.stdout.write(JSON.stringify(summary ? capabilitiesSummary(capabilities) : capabilities) + '\n')
  return EXIT_OK
}

// ---- Loop 11 / M4 (#6430): llms.txt agent-discovery digest ----------------

/**
 * Build an llms.txt digest (https://llmstxt.org) for agent discovery.
 * Derived from buildCapabilities() so the family list, warning codes, and
 * output formats stay in sync with the actual SDK surface.
 */
export function buildLlmsTxt(): string {
  const cap = buildCapabilities()
  const families = cap.families.map(f => f.id).join(', ')
  const structured = cap.families.filter(f => f.hasMutate).map(f => f.id)
  const narrowers = BUILTIN_FAMILY_METADATA.map(f => f.narrower).join(', ')
  const formats = cap.outputFormats.join(', ')
  const codes = cap.warningCodes.map(w => `${w.code} (${w.tier}/${w.severity})`).join(', ')
  const looks = knownStyleDescriptors()
    .filter(descriptor => descriptor.kind === 'look')
    .map(descriptor => `'${descriptor.inputName}'`)
    .join(', ')
  return `# Agentic Mermaid

> Agent-native Mermaid runtime: parse, verify, mutate, and round-trip
> Mermaid diagrams with a typed IR. Deterministic render outputs. No
> browser required. CLI + MCP + library.

Version: ${cap.sdkVersion}

## What it does

A typed editing surface over Mermaid for AI agents. Parse a diagram to a
ValidDiagram, mutate it with typed ops, verify source and renderability,
serialize back to canonical source. Layout is deterministic (verified
cross-process and same-machine cross-runtime on x86_64/ARM64).

## The agent loop

${NEW_DIAGRAM_POLICY}
${EXISTING_DIAGRAM_WORKFLOW}
Run verify at every commit point. Never serialize a diagram whose verify result
you haven't inspected.

## CLI verbs (\`am <verb>\`)

- render --format ${CLI_RENDER_FORMATS.join(', ')} [--security strict] — render a diagram; PNG requires --output and does not support multi-input/watch
- render --style <names|file.json> --seed N — styled graphical/terminal output; comma-separate to stack (--style hand-drawn,dracula)
- styles [--json] — list registered styles (default + full looks + palette-only themes)
- parse — diagram → ValidDiagram JSON
- serialize — ValidDiagram JSON on stdin → canonical source (the inverse of parse)
- verify — structural validation (exit 3 if invalid, 4 if only INTERNAL_ERROR)
- mutate --op '<json>' / --ops '<json array|file>' — apply typed mutation(s), verify, then emit source
- preview [--output file.html] [--open] — standalone strict-mode HTML preview for user inspection
- format — normalize / canonicalize source
- describe [--format text|json|facts] — natural-language, AX-tree, or semantic facts summary
- capabilities --json — machine-readable capability envelope incl. editPolicy + mutationOps
- batch --jsonl — bulk render/verify/parse/serialize/mutate ops, one JSON envelope per line
- render-markdown <file.md> [--ascii] — render fenced mermaid blocks, skip invalid ones
- llms-txt — this document
- init-agent [--dir .] [--force] — write AGENTS.md section, root skills/ bundle, and .mcp.json sample

Exit codes: 0 ok, 2 arg error, 3 verify-failed, 4 internal (including a verify whose errors are all INTERNAL_ERROR), 124 exceeded --timeout (default 120 s; RENDER_TIMEOUT).

## MCP tools

Local MCP exposes ${LOCAL_MCP_TOOL_NAMES.length} tools: ${inlineToolList(LOCAL_MCP_TOOL_NAMES)}.
Hosted MCP exposes ${HOSTED_MCP_TOOL_NAMES.length} tools: ${inlineToolList(HOSTED_MCP_TOOL_NAMES)}.
\`render_png\` is offline on the local server. Hosted successful deterministic
results may be reused by a private server-side compute cache for up to 24 hours;
the HTTP response is always \`cache-control: no-store\` and reports compute reuse
through \`x-agentic-mermaid-compute-cache\`.

## Output formats

Agentic Mermaid outputs SVG, PNG, ASCII, Unicode, and JSON layout. Full capability list: ${formats}. SVG strict mode (security: 'strict') emits zero external-fetch
references — safe for untrusted/agent-generated diagrams. See SECURITY.md.

## Diagram families

All families parse, verify, render, round-trip: ${families}.
Structured mutation (${cap.families.find(f => f.hasMutate)?.editPolicy}): ${structured.join(', ')}.
Narrowers: ${narrowers}.
${FAMILY_NARROWING_NOTE}
State diagrams own a dedicated body (BUILD-19): narrow with asState; state-shaped ops apply (asFlowchart returns null on them).
Source-level-only: ${
    cap.families
      .filter(f => !f.hasMutate)
      .map(f => f.id)
      .join(', ') || 'none — every renderable family ships structured mutation'
  }.
Opaque-fallback bodies (unmodeled syntax) round-trip losslessly via preserved source (never silently dropped) and stay source-level only.

## Warning codes

${codes}

## Library

\`import { parseRegisteredMermaid, mutate, verifyMermaid, analyzeMermaid,
analyzeMermaidSource, serializeMermaid, renderMermaidASCII,
renderMermaidPNG, renderMermaidSVG, renderMermaidASCIIWithMeta,
describeMermaid, asciiToMermaid, verifyNoExternalRefs,
registerStyle, knownStyles, validateStyleSpec } from 'agentic-mermaid/agent'\`

## Styles

Every render call accepts style: a registered look name (${looks}), any palette
name, an inline JSON spec, or a stack
merged left → right ({ style: ['hand-drawn', 'dracula'] }). seed re-rolls
ink wobble, never layout — (source, style, seed) reproduces an image
exactly. Custom styles are data: validateStyleSpec(json) checks untrusted
records, registerStyle({ name, … }) makes them addressable by name.
Authoring guide + quality rubric: docs/style-authoring.md.

## Docs

- docs/README.md — documentation index and structure
- Instructions_for_agents.md — canonical agent-use guide
- AGENT_NATIVE.md — architecture/spec rationale
- docs/features.md — current capability inventory
- docs/api.md — library/CLI/MCP API reference, including SVG/PNG/ASCII output
- docs/diagram-families.md — family examples and edit policy
- docs/theming.md — themes, CSS variables, and Shiki compatibility
- docs/style-authoring.md — styles: the composable Look + Palette system (stack names/specs; author custom styles as data records with the quality rubric)
- docs/quality.md — determinism + "good looking" rubric
- TODO.md — only active backlog
- SECURITY.md — threat model + strict-mode guarantee
- docs/agent-mutation-policy.md — structured-vs-source-level policy
- docs/agent-api-cookbook.md — copy-pasteable library/CLI/MCP recipes
- docs/mcp-code-mode-rationale.md — MCP surface rationale
- docs/agent-workflow-examples.md — runnable MCP/CLI + agent-improvement examples
- skills/ — agent-agnostic SKILL.md bundles for diagram workflow and live-editor development
- skill-evals/ — skill-eval-harness manifest, fixtures, and benchmark instructions
`
}

function cmdLlmsTxt(): number {
  process.stdout.write(buildLlmsTxt())
  return EXIT_OK
}

function cmdInitAgent(args: ParsedArgs, json: boolean): number {
  const dirFlag = flagValue(args, 'dir')
  const dir = dirFlag === undefined ? process.cwd() : resolve(dirFlag)
  const force = flagEnabled(args, 'force')
  const result = initAgentFiles({ dir, force })
  if (json) {
    process.stdout.write(JSON.stringify({ ok: true, ...result }) + '\n')
    return EXIT_OK
  }
  const rel = (p: string) => (p.startsWith(dir) ? '.' + p.slice(dir.length) : p)
  for (const p of result.written) process.stdout.write(`  created  ${rel(p)}\n`)
  for (const p of result.appended) process.stdout.write(`  updated  ${rel(p)}\n`)
  for (const p of result.skipped) process.stdout.write(`  skipped  ${rel(p)} (exists; use --force if applicable)\n`)
  process.stdout.write('\nNext: read AGENTS.md, connect the MCP server in .mcp.json, or run `am --agent-instructions`.\n')
  return EXIT_OK
}

// ---- Loop 12 M5 (#543): render-markdown — convert fenced blocks ------------

export interface MarkdownBlockResult {
  index: number
  /** 1-based Markdown line of the block's opening fence. */
  line: number
  ok: boolean
  format?: string
  output?: string
  error?: RenderErrorDiagnostic | { code: string; message: string }
}

/**
 * Extract Mermaid fenced code blocks (CommonMark fences whose info string
 * starts with `mermaid`) from markdown and render each. A bad diagram yields an
 * { ok:false } entry and does NOT abort the rest (#543: "skip invalid diagrams
 * instead of failing the whole conversion").
 */
export function renderMarkdownBlocks(md: string, format: 'svg' | 'ascii' = 'svg'): MarkdownBlockResult[] {
  const blocks = extractMermaidFences(md)
  return collectBatched(
    blocks,
    ({ source: src, line }, i): MarkdownBlockResult => {
      try {
        const output = format === 'ascii' ? renderMermaidASCII(src, { useAscii: true }) : renderMermaidSVG(src)
        return { index: i, line, ok: true, format, output }
      } catch (e) {
        return { index: i, line, ok: false, error: cliStructuredRenderFailure(e, src).error }
      }
    },
    'MARKDOWN_BLOCK_ERROR',
  ).map((r, i) => (r.ok ? r.value : { index: i, line: blocks[i]!.line, ok: false, error: r.error }))
}

/** Verify each block with the existing source/renderability contract. A line
 * without a precise source diagnostic is explicitly marked as the block start. */
export function verifyMarkdownBlocks(markdown: string, options?: Parameters<typeof verifyMermaid>[1]) {
  return extractMermaidFences(markdown).map(fence => ({ source: fence.source, startLine: fence.line + 1 })).map((block, index) => {
    const verified = verifyMermaid(block.source, options)
    const warnings = verified.warnings.map(warning => {
      const line = 'line' in warning && typeof warning.line === 'number' && Number.isSafeInteger(warning.line) && warning.line > 0 ? warning.line : undefined
      return { ...warning, line: block.startLine + (line ?? 1) - 1, ...(line === undefined ? { lineIsBlockStart: true } : {}) }
    })
    return { index, startLine: block.startLine, ok: verified.ok, warnings }
  })
}

function cmdRenderMarkdown(args: ParsedArgs): number {
  const md = readSourceArg(args.positional[0])
  const format = flagEnabled(args, 'ascii') ? ('ascii' as const) : ('svg' as const)
  const results = renderMarkdownBlocks(md, format)
  process.stdout.write(JSON.stringify({ ok: true, blocks: results }) + '\n')
  // Per-block failures don't fail the command (#543) — exit OK.
  return EXIT_OK
}

// ---- Loop 7 / A3.2: batch -------------------------------------------------

interface BatchLine {
  op: 'render' | 'verify' | 'parse' | 'serialize' | 'mutate'
  source: string
  options?: Record<string, unknown>
  mutation?: AnyMutationOp
  mutations?: AnyMutationOp[]
  preserveSource?: boolean
}

export interface BatchRenderOptions extends Record<string, unknown> {
  format?: CliRenderFormat
  certificates?: boolean
  targetWidth?: number
}

interface BatchOutput {
  ok: boolean
  op?: string
  /** mutate lines: the MCP mutate envelope's family and failing op index. */
  family?: string | null
  opIndex?: number
  data?: unknown
  verify?: unknown
  error?: { code: string; message: string; details?: unknown }
}

/**
 * Execute a single batch line. Exported for tests; the CLI just shuttles
 * lines into and out of this function.
 */
export function runBatchLine(rawLine: string, lineIndex = 0): BatchOutput {
  let parsed: BatchLine
  try {
    parsed = JSON.parse(rawLine) as BatchLine
  } catch (e) {
    return { ok: false, error: { code: 'INVALID_JSON', message: (e as Error).message } }
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.op !== 'string') {
    return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'missing op string' } }
  }
  const op = parsed.op
  if (['render', 'verify', 'parse', 'serialize', 'mutate'].includes(op) && typeof parsed.source !== 'string') {
    return { ok: false, op, error: { code: 'INVALID_PAYLOAD', message: 'missing source string' } }
  }
  try {
    switch (op) {
      case 'render': {
        const options = parsed.options === undefined ? {} : parsed.options
        if (typeof options !== 'object' || options === null || Array.isArray(options)) {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: 'batch render options must be a plain JSON object' } }
        }
        const { format: requestedFormat, certificates, targetWidth, ...sharedCandidate } = options as BatchRenderOptions
        if (requestedFormat !== undefined && typeof requestedFormat !== 'string') {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: 'batch render option "format" must be a string' } }
        }
        const format = requestedFormat ?? DEFAULT_CLI_RENDER_FORMAT
        if (!isCliRenderFormat(format) || renderOutputForCliFormat(format)?.id === 'png') {
          const supported = CLI_RENDER_FORMATS.filter(candidate => renderOutputForCliFormat(candidate)?.id !== 'png')
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: `batch render format must be one of ${supported.join(', ')}` } }
        }
        const output = renderOutputForCliFormat(format)!
        if (certificates !== undefined && typeof certificates !== 'boolean') {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: 'batch render option "certificates" must be a boolean' } }
        }
        if (targetWidth !== undefined && (!Number.isInteger(targetWidth) || targetWidth <= 0)) {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: 'batch render option "targetWidth" must be a positive integer' } }
        }
        if (targetWidth !== undefined && output.id !== 'ascii' && output.id !== 'unicode') {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: 'batch render option "targetWidth" is valid only with format "ascii" or "unicode"' } }
        }
        const problems = validateSerializableRenderOptions(sharedCandidate)
        if (problems.length > 0) {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: problems.join('; ') } }
        }
        const sharedOptions = sharedCandidate as RenderOptions
        // Classify source admission errors before entering renderer internals;
        // malformed batch input is a documented PARSE_FAILED response, never
        // an INTERNAL failure that can poison an otherwise healthy JSONL run.
        preflightCliRenderableSource(parsed.source)
        // #7540: auto-namespace SVG ids per batch line so the rendered
        // diagrams can coexist on one HTML page without def-id collisions,
        // while retaining a caller-provided suffix.
        const rendered = renderSourceToFormatWithReceipt(parsed.source, format, {
          ...sharedOptions,
          ...(output.id === 'svg' ? { idPrefix: `d${lineIndex}-${sharedOptions.idPrefix ?? ''}` } : {}),
          ...(certificates === undefined ? {} : { certificates }),
          ...(targetWidth === undefined ? {} : { targetWidth }),
        })
        return { ok: true, op, data: { [format]: rendered.output, receipt: rendered.receipt } }
      }
      case 'verify': {
        const options = parsed.options === undefined ? {} : parsed.options
        if (typeof options !== 'object' || options === null || Array.isArray(options)) {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: 'batch verify options must be a plain JSON object' } }
        }
        const unknown = Object.keys(options).filter(key => key !== 'suppress' && key !== 'labelCharCap')
        if (unknown.length > 0) {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: `unknown batch verify option: ${unknown.join(', ')}` } }
        }
        const problem = verifyOptionsProblem(options)
        if (problem) {
          return { ok: false, op, error: { code: 'INVALID_OPTIONS', message: problem.field === 'labelCharCap' ? 'batch verify option "labelCharCap" must be a positive safe integer' : 'batch verify option "suppress" must be an array of known warning-code strings' } }
        }
        const r = verifyMermaid(parsed.source, options as { suppress?: WarningCode[]; labelCharCap?: number })
        if (!r.ok) {
          const verify = JSON.parse(JSON.stringify(r, replacer))
          return {
            ok: false,
            op,
            error: {
              code: 'VERIFY_FAILED',
              message: 'diagram failed verify',
              details: verify.warnings,
            },
            verify,
          }
        }
        return { ok: true, op, data: JSON.parse(JSON.stringify(r, replacer)) }
      }
      case 'parse': {
        // Batch is the streaming form of `am parse`; keep both on the open
        // registered-family envelope while preserving built-in result shapes.
        const r = parseRegisteredMermaid(parsed.source)
        if (!r.ok) {
          const env = parseErrorEnvelope(r.error)
          return { ok: false, op, error: env.error }
        }
        return { ok: true, op, data: JSON.parse(JSON.stringify(toJsonSafe(r.value), replacer)) }
      }
      case 'serialize': {
        // For batch, the line's `source` field is a JSON-stringified ValidDiagram
        // (same shape as `am parse` emits). We re-hydrate it via synthesizeFromGraph.
        let payload: unknown
        try {
          payload = JSON.parse(parsed.source)
        } catch (e) {
          return { ok: false, op, error: { code: 'INVALID_JSON', message: (e as Error).message } }
        }
        const r = synthesizeFromGraph(payload as Parameters<typeof synthesizeFromGraph>[0])
        if (!r.ok) return { ok: false, op, error: { code: 'SYNTHESIZE_FAILED', message: JSON.stringify(r.error) } }
        return { ok: true, op, data: { source: serializeMermaid(r.value) } }
      }
      case 'mutate': {
        const hasMutation = Object.hasOwn(parsed, 'mutation')
        const hasMutations = Object.hasOwn(parsed, 'mutations')
        if (hasMutation === hasMutations) {
          return { ok: false, op, error: { code: 'INVALID_OP', message: 'mutate batch line requires exactly one of mutation or mutations[]' } }
        }
        if (hasMutations && !Array.isArray(parsed.mutations)) {
          return { ok: false, op, error: { code: 'INVALID_OP', message: 'mutate batch line mutations must be a non-empty array' } }
        }
        const ops = (hasMutations ? parsed.mutations : [parsed.mutation]) as Parameters<typeof mutateSource>[1]
        if (ops.length === 0) return { ok: false, op, error: { code: 'INVALID_OP', message: 'mutate batch line mutations must be a non-empty array' } }
        if (parsed.preserveSource !== undefined && typeof parsed.preserveSource !== 'boolean') return { ok: false, op, error: { code: 'INVALID_OP', message: 'preserveSource must be boolean' } }
        // Source-preserving by default, like `am mutate`; `preserveSource: false` rewrites canonically.
        const r = mutateSource(parsed.source, ops, parsed.preserveSource !== false)
        if (!r.ok)
          return {
            ok: false,
            op,
            family: r.family,
            ...(r.opIndex !== undefined ? { opIndex: r.opIndex } : {}),
            error: {
              code: r.error.code,
              message: r.error.message,
              ...('details' in r.error && r.error.details !== undefined ? { details: r.error.details } : {}),
            },
            ...(r.verify ? { verify: JSON.parse(JSON.stringify(r.verify, replacer)) } : {}),
          }
        return { ok: true, op, data: { family: r.family, source: r.source, verify: JSON.parse(JSON.stringify(r.verify, replacer)), ...(r.mode ? { mode: r.mode } : {}), ...(r.preservation ? { preservation: r.preservation } : {}) } }
      }
      default:
        return { ok: false, op, error: { code: 'UNKNOWN_OP', message: `unknown op: ${op}` } }
    }
  } catch (e) {
    // Project documented render diagnostics (family-detection UNKNOWN_HEADER/
    // UNSUPPORTED_FAMILY, ASCII_TARGET_WIDTH_IMPOSSIBLE) the same way every other CLI render
    // transport does (cmdRender/preview/render-markdown), instead of collapsing them to a
    // generic internal error. cliStructuredRenderFailure first honours an already-structured
    // throw; any remaining render-path exception is still a bounded RENDER_FAILED response.
    return { ok: false, op, error: cliStructuredRenderFailure(e).error }
  }
}

async function cmdBatch(): Promise<number> {
  if (process.stdin.isTTY) throw new CliArgumentError('needs a file argument or piped stdin')
  const { streamJsonlBatch } = await import('./jsonl.ts')
  await streamJsonlBatch(process.stdin, process.stdout, runBatchLine)
  // Per-line failures don't abort; input/output transport failures do.
  return EXIT_OK
}

function toJsonSafe(d: ParsedDiagram): unknown {
  if (d.body.kind === 'flowchart') {
    const g = d.body.graph
    return {
      kind: d.kind,
      meta: d.meta,
      body: {
        kind: 'flowchart',
        graph: {
          direction: g.direction,
          nodes: Object.fromEntries(g.nodes),
          edges: g.edges,
          subgraphs: g.subgraphs,
          // Preserve styling so `am parse | am serialize` is lossless.
          classDefs: Object.fromEntries(g.classDefs),
          classAssignments: Object.fromEntries(g.classAssignments),
          nodeStyles: Object.fromEntries(g.nodeStyles),
          linkStyles: Object.fromEntries([...g.linkStyles].map(([k, v]) => [String(k), v])),
        },
      },
      canonicalSource: d.canonicalSource,
    }
  }
  return { kind: d.kind, meta: d.meta, body: d.body, canonicalSource: d.canonicalSource }
}
