import { existsSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import type { AsciiRenderOptions, RenderedAscii } from '../ascii/index.ts'
import { renderConfigWarningsForMermaid } from '../agent/config-warnings.ts'
import type { LayoutRenderOptions, RenderedLayoutArtifact } from '../agent/core.ts'
import { parseRegisteredMermaid } from '../agent/parse.ts'
import type { PngOptions, PngRasterWarning, RenderedPng } from '../agent/png.ts'
import { logToolInvocation } from '../agent/trace-log.ts'
import type { LayoutWarning, ParsedDiagram, ParseError } from '../agent/types.ts'
import { familyDetectionDiagnosticFromPreservedBody, MermaidFamilyDetectionError } from '../family-detection.ts'
import { PNG_DEFAULT_SCALE } from '../output-policy-versions.ts'
import type { RenderRequestReceipt } from '../render-contract.ts'
import { CLI_RENDER_FORMATS, DEFAULT_CLI_RENDER_FORMAT, isCliRenderFormat, renderOutputForCliFormat, validateSerializableRenderOptions } from '../render-contract.ts'
import { parseFailedDiagnostic, projectRenderErrorDiagnostic, type ParseFailedDiagnostic } from '../render-error-diagnostic.ts'
import { resolveStyleStack, validateStyleSpec, type StyleInput, type StyleSpec } from '../scene/style-registry.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { receiptWithoutCertification } from '../shared/receipt-certification.ts'
import { renderMermaidSVGWithReceipt } from '../svg-api.ts'
import type { RenderOptions } from '../types.ts'
import { flagEnabled, flagValue, PNG_RENDER_FLAGS, type ParsedArgs, type ValueFlagName } from './args.ts'
import { EXIT_ARG_ERROR, EXIT_INTERNAL, EXIT_OK } from './exit-codes.ts'
import { CliArgumentError, reportArgumentError, type PreparedCli } from './preflight.ts'

// `am render`, and the reading and error reporting the other commands share.
// Nothing here may import agent/families.ts: a run that draws SVG loads this
// module with the families' parsers and SVG code only (render-svg.ts), while
// index.ts adds editing, verification and the other formats' renderers.

/** The renderers besides SVG, installed by index.ts. */
export interface CliRenderers {
  ascii(source: string, options: AsciiRenderOptions): RenderedAscii
  layout(source: string, options: LayoutRenderOptions): RenderedLayoutArtifact
  png(source: string, options: PngOptions): RenderedPng
}

let installedRenderers: CliRenderers | undefined

export function installCliRenderers(renderers: CliRenderers): void { installedRenderers = renderers }

function otherRenderers(): CliRenderers {
  if (!installedRenderers) throw new Error('This render loaded only the SVG renderer')
  return installedRenderers
}

/** The render command with its invocation log and failure report. */
export function runRenderCommand({ args, json }: PreparedCli): number {
  logToolInvocation(args.command)
  try {
    return cmdRender(args, json)
  } catch (error) {
    return reportCliFailure(args, json, error)
  }
}

/**
 * Loop 12 M1: build a structured CLI error envelope. Keeps `message` a short
 * human string (the first error's message) and carries the full structured
 * ParseError[] in `details` — so an agent reads `error.details` instead of
 * re-parsing a JSON string buried in `error.message`.
 */
export function parseErrorEnvelope(errors: ParseError[]): { ok: false; error: ParseFailedDiagnostic } {
  return { ok: false, error: parseFailedDiagnostic(errors) }
}

type CliStructuredFailure = {
  ok: false
  error: { code: string; message: string; details?: unknown }
}

function isCliStructuredFailure(value: unknown): value is CliStructuredFailure {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { ok?: unknown; error?: unknown }
  if (candidate.ok !== false || typeof candidate.error !== 'object' || candidate.error === null) return false
  const error = candidate.error as { code?: unknown; message?: unknown }
  return typeof error.code === 'string' && typeof error.message === 'string'
}

export function cliStructuredRenderFailure(error: unknown, source?: string): CliStructuredFailure {
  if (isCliStructuredFailure(error)) return error
  return { ok: false, error: projectRenderErrorDiagnostic(error, { source }) }
}

/** A render failure is the caller's input (exit 2: the source, its
 * configuration, or an option) unless the engine is at fault (exit 4). */
export function renderFailureExitCode(failure: CliStructuredFailure): number {
  return failure.error.code === 'INTERNAL_ERROR' ? EXIT_INTERNAL : EXIT_ARG_ERROR
}

/** CLI render accepts installed extensions but cannot execute a source-only
 * preserved envelope. Keep that distinction structured instead of converting
 * unknown/future families into either a parse failure or an internal error. */
export function preflightCliRenderableSource(source: string): ParsedDiagram {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw parseErrorEnvelope(parsed.error)
  if (parsed.value.body.kind === 'preserved') {
    throw new MermaidFamilyDetectionError(familyDetectionDiagnosticFromPreservedBody(parsed.value.body))
  }
  return parsed.value
}

export function readSourceArg(arg: string | undefined): string {
  if (!arg || arg === '-') {
    // Loop 9 M5: TTY-stdin guard. When stdin is an interactive TTY (no
    // pipe), the read blocks forever waiting for the user to paste + Ctrl-D
    // — confusing UX. Fail fast with a clear hint.
    if (process.stdin.isTTY) throw new CliArgumentError('needs a file argument or piped stdin')
    try {
      return readFileSync(0).toString('utf8')
    } catch {
      return ''
    }
  }
  if (!existsSync(arg)) throw new CliArgumentError(`File not found: ${arg}`)
  return readFileSync(arg, 'utf8')
}

export function reportCliFailure(args: ParsedArgs, json: boolean, e: unknown): number {
  // Argument and file-shape failures (missing file, TTY stdin, a bad flag)
  // are not renderer failures even when they occur under the render command.
  if (e instanceof CliArgumentError) return reportArgumentError(e.message, json)
  const msg = e instanceof Error ? e.message : String(e)
  const structured = args.command === 'render' || args.command === 'preview' || isCliStructuredFailure(e) ? cliStructuredRenderFailure(e) : undefined
  if (structured) {
    if (json) process.stdout.write(JSON.stringify(structured) + '\n')
    else process.stderr.write(`Error: ${structured.error.code}: ${structured.error.message}\n`)
    return renderFailureExitCode(structured)
  }
  if (json) process.stdout.write(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: msg } }) + '\n')
  else process.stderr.write(`Error: ${msg}\n`)
  return EXIT_INTERNAL
}
function cmdRender(args: ParsedArgs, json: boolean): number {
  const numeric = (name: ValueFlagName): number | undefined => {
    const value = flagValue(args, name)
    return value === undefined ? undefined : Number(value)
  }
  const format = flagValue(args, 'format') ?? DEFAULT_CLI_RENDER_FORMAT
  const securityFlag = flagValue(args, 'security')
  const security = securityFlag === 'strict' ? ('strict' as const) : undefined
  // Explicit gantt clock (rendering never reads wall-clock time).
  const ganttToday = flagValue(args, 'gantt-today')
  const targetWidth = numeric('target-width')
  if (!isCliRenderFormat(format)) {
    throw new CliArgumentError(`am render: unsupported --format ${format}; expected ${CLI_RENDER_FORMATS.join(', ')}`)
  }
  const output = renderOutputForCliFormat(format)!
  if (securityFlag !== undefined && securityFlag !== 'strict') {
    throw new CliArgumentError('am render --security accepts only strict')
  }
  let advancedOptions: RenderOptions = {}
  const optionsFlag = flagValue(args, 'options')
  if (optionsFlag !== undefined) {
    try {
      advancedOptions = parseRenderOptionsFlag(optionsFlag)
    } catch (error) {
      throw new CliArgumentError(`am render --options: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (targetWidth !== undefined && (!Number.isInteger(targetWidth) || targetWidth <= 0)) {
    throw new CliArgumentError('am render --target-width expects a positive integer number of terminal cells')
  }
  if (targetWidth !== undefined && output.id !== 'ascii' && output.id !== 'unicode') {
    throw new CliArgumentError('am render --target-width is valid only with --format ascii or unicode')
  }
  const pngOnly = PNG_RENDER_FLAGS.filter(name => args.flags[name] !== undefined)
  if (output.id !== 'png' && pngOnly.length > 0) {
    throw new CliArgumentError(`am render: ${pngOnly.map(name => `--${name}`).join(', ')} ${pngOnly.length > 1 ? 'are' : 'is'} valid only with --format png`)
  }
  const certificates = flagEnabled(args, 'certificates')
  const watch = flagEnabled(args, 'watch')
  if (watch && args.positional.length > 1) {
    throw new CliArgumentError('am render --watch accepts exactly one input file')
  }

  // --style: a stack of names and/or .json spec files; fail fast (exit 2) on
  // unknown names or invalid specs instead of surfacing an internal error.
  let style: StyleInput[] | undefined
  const styleFlag = flagValue(args, 'style')
  if (styleFlag !== undefined) {
    try {
      style = parseStyleFlag(styleFlag)
      resolveStyleStack(style)
    } catch (e) {
      throw new CliArgumentError(`am render --style: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const seed = numeric('seed')
  if (seed !== undefined && !Number.isFinite(seed)) {
    throw new CliArgumentError('am render --seed expects a finite number')
  }
  const formatOptions: RenderFormatOptions = {
    ...advancedOptions,
    ...(security === undefined ? {} : { security }),
    ...(style === undefined ? {} : { style }),
    ...(seed === undefined ? {} : { seed }),
    ...(ganttToday === undefined ? {} : { ganttToday }),
    certificates,
    targetWidth,
  }

  if (args.positional.length > 1 && output.id === 'png') {
    throw new CliArgumentError('am render --format png accepts exactly one input; run once per file with a distinct --output path')
  }

  // #959: multi-input — when more than one positional file is given, render
  // each and emit a JSON array of results, skipping bad files (like #543).
  // Single-input keeps the existing single-output behavior. PNG is excluded
  // because it writes bytes to a single --output path.
  if (args.positional.length > 1) {
    const results = args.positional.map((file, index) => {
      try {
        const src = readSourceArg(file)
        const warnings = renderConfigWarningsForMermaid(src, formatOptions)
        emitConfigWarnings(warnings, `am render ${file}`)
        const rendered = renderSourceToFormatWithReceipt(src, format, reportingConfigDiagnosticsOnce(formatOptions, warnings))
        return { index, file, ok: true, output: rendered.output, receipt: rendered.receipt, warnings }
      } catch (e) {
        return {
          index,
          file,
          ok: false,
          error: e instanceof CliArgumentError ? { code: 'ARG', message: e.message } : cliStructuredRenderFailure(e).error,
        }
      }
    })
    process.stdout.write(JSON.stringify({ ok: true, files: results }) + '\n')
    return EXIT_OK
  }

  // #930: watch mode — re-render on file change.
  if (watch && output.id === 'png') {
    throw new CliArgumentError('am render --format png does not support --watch; run non-watch PNG renders with --output <file.png>')
  }
  if (watch && typeof args.positional[0] === 'string' && args.positional[0] !== '-') {
    return cmdRenderWatch(args.positional[0], format, args, json, formatOptions)
  }

  const source = readSourceArg(args.positional[0])
  // The render surface is open to installed descriptors while future/unknown
  // source-only envelopes retain their exact capability classification.
  try {
    preflightCliRenderableSource(source)
  } catch (error) {
    const structured = cliStructuredRenderFailure(error)
    process.stdout.write(JSON.stringify(structured) + '\n')
    return renderFailureExitCode(structured)
  }

  const configWarnings = renderConfigWarningsForMermaid(source, formatOptions)

  const outFile = flagValue(args, 'o') ?? flagValue(args, 'output') ?? ''
  if (output.id === 'png') {
    if (!outFile) {
      throw new CliArgumentError('am render --format png requires --output <file.png> (PNG bytes corrupt terminals if piped to stdout)')
    }
    const scale = numeric('scale') ?? PNG_DEFAULT_SCALE
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new CliArgumentError('am render --scale expects a positive finite number')
    }
    const background = flagValue(args, 'bg')
    const fitWidth = numeric('fit-width')
    const fitHeight = numeric('fit-height')
    if (fitWidth !== undefined && fitHeight !== undefined) {
      throw new CliArgumentError('am render PNG fitting accepts --fit-width or --fit-height, not both')
    }
    if ((fitWidth !== undefined && (!Number.isSafeInteger(fitWidth) || fitWidth <= 0)) || (fitHeight !== undefined && (!Number.isSafeInteger(fitHeight) || fitHeight <= 0))) {
      throw new CliArgumentError('am render --fit-width/--fit-height expects a positive integer pixel value')
    }
    const fitTo = fitWidth !== undefined ? { width: fitWidth } : fitHeight !== undefined ? { height: fitHeight } : undefined
    const minLabelPx = numeric('min-label-px')
    if (minLabelPx !== undefined && (!Number.isFinite(minLabelPx) || minLabelPx < 0)) {
      throw new CliArgumentError('am render --min-label-px expects a non-negative finite number')
    }
    const fontDirs = flagValue(args, 'font-dirs')
      ?.split(',')
      .map(s => s.trim())
      .filter(Boolean)
    if (flagEnabled(args, 'system-fonts') && flagEnabled(args, 'no-system-fonts')) {
      throw new CliArgumentError('am render accepts --system-fonts or --no-system-fonts, not both')
    }
    // Omitted means the library default: system fonts draw only glyphs no
    // bundled or --font-dirs face covers.
    const loadSystemFonts = flagEnabled(args, 'no-system-fonts') ? false : flagEnabled(args, 'system-fonts') ? true : undefined
    // PNG render is native-sync via resvg; keep bytes off stdout and write the
    // raster artifact explicitly to the requested output path.
    const { certificates: asked, targetWidth: _targetWidth, ...sharedOptions } = reportingConfigDiagnosticsOnce(formatOptions, configWarnings)
    return renderPngSync(source, { ...sharedOptions, scale, background, fitTo, minLabelPx, fontDirs, loadSystemFonts }, outFile, json, configWarnings, asked === true)
  }
  // Loop 9 M3/M4, #7645: layout = layout shape; unicode is the default text
  // renderer; `--security strict` enforces the shared SVG output-security policy.
  emitConfigWarnings(configWarnings, 'am render')
  const rendered = renderPreflightedSourceToFormatWithReceipt(source, format, reportingConfigDiagnosticsOnce(formatOptions, configWarnings))
  const out = rendered.output
  const layoutWarnings = configWarnings.length > 0 ? { warnings: configWarnings } : {}
  // The artifact is what plain stdout carries. --output writes it for every
  // single-shot format, matching the documented
  // `am render --format svg --output diagram.svg`; --json never changes the
  // file's bytes, it reports the write on stdout as the PNG path does.
  const artifact = typeof out === 'string' ? (out.endsWith('\n') ? out : out + '\n') : JSON.stringify({ ...out, receipt: rendered.receipt, ...layoutWarnings }) + '\n'
  if (outFile) {
    writeFileSync(outFile, artifact)
    if (json) process.stdout.write(JSON.stringify({ ok: true, path: outFile, bytes: Buffer.byteLength(artifact), receipt: rendered.receipt, warnings: configWarnings }) + '\n')
    return EXIT_OK
  }
  if (!json) {
    process.stdout.write(artifact)
    return EXIT_OK
  }
  const envelope = typeof out === 'string' ? { ok: true, [format]: out, receipt: rendered.receipt, warnings: configWarnings } : { ok: true, ...out, receipt: rendered.receipt, ...layoutWarnings }
  process.stdout.write(JSON.stringify(envelope) + '\n')
  return EXIT_OK
}

export interface RenderFormatOptions extends RenderOptions {
  /** Ask for certification (plan decision 45): the render computes its paint
   * certificate, may refuse a saturated failure as verify does, and its
   * receipt carries `layoutCertification`; with --format layout it also adds
   * the route/family certificates. Without it the receipt has no certificate
   * and none is computed. */
  certificates?: boolean
  targetWidth?: number
}

/** The ONE format dispatch behind every render path — single-input,
 *  multi-input, and watch differ only in I/O and error envelopes, so they
 *  share this core instead of re-enumerating formats (the style/seed
 *  threading previously had to touch three copies). JSON parse failures
 *  throw the structured envelope; callers decide how to surface it. */
export interface RenderFormatResult {
  output: string | object
  receipt: RenderRequestReceipt
}

export function renderSourceToFormatWithReceipt(source: string, format: string, opts: RenderFormatOptions = {}): RenderFormatResult {
  preflightCliRenderableSource(source)
  return renderPreflightedSourceToFormatWithReceipt(source, format, opts)
}

/** The render runs asking for certification when `asked`. */
function askedIf<T>(asked: boolean, run: () => T): T { return asked ? withCertificationAsked('refuse', run) : run() }

/** The receipt a CLI caller receives: with its certificate only when asked;
 * otherwise copied without reading the field, so nothing is certified. */
function cliReceipt(receipt: RenderRequestReceipt, asked: boolean): RenderRequestReceipt {
  return asked ? receipt : receiptWithoutCertification(receipt)
}

function renderPreflightedSourceToFormatWithReceipt(source: string, format: string, opts: RenderFormatOptions = {}): RenderFormatResult {
  const asked = opts.certificates === true
  const rendered = askedIf(asked, () => renderPreflightedSourceToFormat(source, format, opts))
  return { output: rendered.output, receipt: cliReceipt(rendered.receipt, asked) }
}

function renderPreflightedSourceToFormat(source: string, format: string, opts: RenderFormatOptions): RenderFormatResult {
  const { certificates, targetWidth, ...sharedOptions } = opts
  const descriptor = renderOutputForCliFormat(format)
  if (!descriptor) throw new Error(`unsupported render format: ${format}`)
  if (descriptor.id === 'ascii' || descriptor.id === 'unicode') {
    const rendered = otherRenderers().ascii(source, { ...sharedOptions, useAscii: descriptor.id === 'ascii', targetWidth })
    return { output: rendered.text, receipt: rendered.receipt }
  }
  if (descriptor.id === 'layout') {
    // Delegate the original request after the shared preflight so the CLI and library
    // resolve the same source/configuration receipt. Passing the parsed value
    // here re-serialized some families (notably timeline) before hashing.
    const rendered = otherRenderers().layout(source, {
      ...sharedOptions,
      ...(certificates === true ? { debug: true } : {}),
    })
    return { output: rendered.layout, receipt: rendered.receipt }
  }
  if (descriptor.id === 'svg') {
    const rendered = renderMermaidSVGWithReceipt(source, sharedOptions)
    return { output: rendered.svg, receipt: rendered.receipt }
  }
  throw new Error(`unsupported render format: ${format}`)
}

export function renderSourceToFormat(source: string, format: string, opts: RenderFormatOptions = {}): string | object {
  return renderSourceToFormatWithReceipt(source, format, opts).output
}

/**
 * #930: one `--watch` frame for the file's current contents — the rendered
 * output (absent after a failed render) and the stderr lines the watcher
 * prints, in order. The watch loop and its tests share it, so it is testable
 * without fs.watch timing.
 */
export function renderWatchFrame(file: string, format: string, opts: RenderFormatOptions, json: boolean): { output?: string; stderr: string[] } {
  const stderr: string[] = []
  const write = (line: string) => { stderr.push(line) }
  try {
    const src = readFileSync(file, 'utf8')
    const warnings = renderConfigWarningsForMermaid(src, opts)
    emitConfigWarnings(warnings, 'am render --watch', write)
    const out = renderSourceToFormat(src, format, reportingConfigDiagnosticsOnce(opts, warnings, write))
    return { output: typeof out === 'string' ? out : JSON.stringify(out), stderr }
  } catch (e) {
    const structured = cliStructuredRenderFailure(e)
    if (json && structured) write(`${JSON.stringify(structured)}\n`)
    else {
      const error = structured?.error
      const message = error?.message ?? (e instanceof Error ? e.message : String(e))
      write(`render error: ${error ? `${error.code}: ` : ''}${message}\n`)
    }
    return { stderr }
  }
}

export interface PathWatchHandle {
  close(): void
}

/** Watch the containing directory so rename-over atomic saves keep following
 * the input pathname rather than a stale inode. A metadata poll closes the
 * documented fs.watch event-loss gap; both signals share one coalescer. */
export function watchPathForChanges(file: string, onChange: () => void, debounceMs = 25, watchDirectory: typeof watch = watch): PathWatchHandle {
  const absolute = resolve(file)
  const watchedName = basename(absolute)
  const fingerprint = (): string => {
    try {
      const stat = statSync(absolute, { bigint: true })
      return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
    } catch {
      return 'missing'
    }
  }
  let lastFingerprint = fingerprint()
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const detectChange = () => {
    if (closed) return
    const next = fingerprint()
    if (next === lastFingerprint) return
    lastFingerprint = next
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      if (!closed) onChange()
    }, debounceMs)
  }
  const watcher = watchDirectory(dirname(absolute), { persistent: true }, (_event, filename) => {
    const changed = filename === null ? undefined : basename(String(filename))
    if (changed === undefined || changed === watchedName) detectChange()
  })
  // fs.watch is explicitly allowed to omit events and filenames. Poll only
  // metadata (not file bytes) as a bounded fallback, retaining pathname and
  // rename identity through dev/inode plus nanosecond timestamps.
  const poll = setInterval(detectChange, Math.max(25, Math.min(250, debounceMs * 4)))
  return Object.freeze({
    close(): void {
      closed = true
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      clearInterval(poll)
      watcher.close()
    },
  })
}

function cmdRenderWatch(file: string, format: string, args: ParsedArgs, json: boolean, opts: RenderFormatOptions = {}): number {
  const outFile = flagValue(args, 'output') ?? ''
  if (outFile && resolve(outFile) === resolve(file)) {
    throw new CliArgumentError('am render --watch output must differ from the input file')
  }
  const emit = () => {
    const frame = renderWatchFrame(file, format, opts, json)
    for (const line of frame.stderr) process.stderr.write(line)
    if (frame.output === undefined) return
    const text = frame.output
    try {
      if (outFile) {
        writeFileSync(outFile, text)
        process.stderr.write(`rendered → ${outFile}\n`)
      } else process.stdout.write(text + (text.endsWith('\n') ? '' : '\n'))
    } catch (e) {
      process.stderr.write(`render error: ${e instanceof Error ? e.message : String(e)}\n`)
    }
  }
  // Capture the baseline before reading the first frame. Otherwise an edit
  // during rendering or at the readiness message can become the baseline.
  const handle = watchPathForChanges(file, emit)
  try {
    emit()
    process.stderr.write(`watching ${file} (Ctrl-C to stop)…\n`)
  } catch (error) {
    handle.close()
    throw error
  }
  return EXIT_OK
}

/** The render's own config diagnostics, minus those already reported as
 * `warnings` (emitConfigWarnings writes those to stderr), so each reaches the
 * terminal once; any other, such as a declined layout fallback, still does. */
function reportingConfigDiagnosticsOnce<Options extends RenderOptions>(options: Options, reported: readonly LayoutWarning[], write: (line: string) => void = writeStderr): Options {
  const seen = new Set(reported.map(warning => JSON.stringify(warning)))
  return { ...options, onConfigDiagnostic: diagnostic => { if (!seen.has(JSON.stringify(diagnostic))) write(`${diagnostic.message}\n`) } }
}

function writeStderr(line: string): void {
  process.stderr.write(line)
}

export function emitConfigWarnings(warnings: LayoutWarning[], prefix: string, write: (line: string) => void = writeStderr): void {
  for (const warning of warnings) {
    write(`${prefix}: warning ${warning.code}${'field' in warning ? ` (${warning.field})` : ''}: ${'message' in warning ? warning.message : 'configuration has no effect'}\n`)
  }
}

/** PNG failures surface through the same render envelope and exit codes as
 * every other format (reportCliFailure). */
function renderPngSync(source: string, opts: PngOptions, outFile: string, json: boolean, configWarnings: LayoutWarning[] = [], certificates = false): number {
  // Glyph-coverage and legibility warnings (CJK/emoji without a covering
  // font; text rasterized below the minLabelPx floor) go to stderr — the
  // PNG itself can't show what silently became tofu or unreadable — and
  // ride along in the --json envelope for programmatic callers.
  const rasterWarnings: PngRasterWarning[] = []
  const rendered = askedIf(certificates, () => otherRenderers().png(source, { ...opts, onWarning: w => rasterWarnings.push(w) }))
  const png = rendered.png
  const warnings: Array<PngRasterWarning | LayoutWarning> = [...configWarnings, ...rasterWarnings]
  writeFileSync(outFile, png)
  for (const w of warnings) process.stderr.write(`am render --format png: warning ${w.code}: ${'message' in w ? w.message : 'configuration has no effect'}\n`)
  if (json) process.stdout.write(JSON.stringify({ ok: true, path: outFile, bytes: png.length, receipt: cliReceipt(rendered.receipt, certificates), runtime: rendered.runtime, warnings }) + '\n')
  return EXIT_OK
}

/** Resolve the --style flag: comma-separated style names and/or .json spec
 *  files forming a stack (merged left → right by resolveStyleStack). JSON
 *  specs are validated before use so bad files are arg errors, not throws. */
export function parseStyleFlag(value: string): StyleInput[] {
  return value
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean)
    .map(entry => {
      if (entry.endsWith('.json') || existsSync(entry)) {
        if (!existsSync(entry)) throw new Error(`style spec file not found: ${entry}`)
        const spec = JSON.parse(readFileSync(entry, 'utf8')) as unknown
        const problems = validateStyleSpec(spec)
        if (problems.length > 0) throw new Error(`invalid style spec ${entry}: ${problems.join('; ')}`)
        return spec as StyleSpec
      }
      return entry
    })
}

function parseRenderOptionsFlag(value: string): RenderOptions {
  const raw = existsSync(value) ? readFileSync(value, 'utf8') : value
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`expected JSON object or JSON file: ${error instanceof Error ? error.message : String(error)}`)
  }
  const problems = validateSerializableRenderOptions(parsed)
  if (problems.length > 0) throw new Error(problems.join('; '))
  return parsed as RenderOptions
}
