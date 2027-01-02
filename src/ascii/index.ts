// ============================================================================
// Agentic Mermaid — ASCII renderer public API (published as agentic-mermaid)
//
// Renders Mermaid diagrams to ASCII or Unicode box-drawing art.
// No external dependencies — pure TypeScript.
//
// Supported families are owned by the FamilyDescriptor registry and surfaced
// through capabilities. Keeping a second roster here would drift.
//
// Usage:
//   import { renderMermaidASCII } from 'agentic-mermaid'
//   const ascii = renderMermaidASCII('graph LR\n  A --> B')
// ============================================================================

import { detectColorMode, DEFAULT_ASCII_THEME, diagramColorsToAsciiTheme } from './ansi.ts'
import type { AsciiConfig, AsciiTheme, ColorMode } from './types.ts'
import { frontmatterTitle, type NormalizedMermaidSource } from '../mermaid-source.ts'
import type { ParsedDiagram } from '../agent/types.ts'
import { prepareRenderInput, type PreparedRenderInput } from '../agent/render-input.ts'
import { isBuiltinFamilyId, type AsciiContext } from '../agent/families.ts'
import { requireRegisteredMermaidFamily } from '../family-detection.ts'
import type { RenderOptions } from '../types.ts'
import { withGraphLayoutDecisionObserver } from '../layout/backend.ts'
import {
  renderContractDigest,
  receiptOf,
  resolveRenderRequestForExecution,
  resolvedFamilyRenderContextOf,
  resolvedRenderExecutionPlanOf,
  type RenderRequestReceipt,
} from '../render-contract.ts'
import { sharedRenderOptionsOf } from '../shared-render-options.ts'
import { deferredDependency } from '../layout/certification-error.ts'
import { projectTerminalStyle, withTerminalConnectorScene, type ResolvedTerminalStyle, type TerminalProjectionDiagnostic } from '../terminal-style.ts'
import { emitResolvedConfigDiagnostics } from '../render-config-diagnostics.ts'
import { visualWidth } from './width.ts'
import { resolveRenderStyle } from '../styles.ts'
import { resolveInlineColorAttribute } from '../theme.ts'
import { lineArrowheadPaint } from '../shared/edge-ink.ts'
import { graphemes } from '../shared/graphemes.ts'
import { wrapText } from './wrap.ts'
import { withTerminalCellBudget } from './terminal-limits.ts'
import { displayText } from '../multiline-utils.ts'
import { positionResolvedFamily, retainRequestGraphLayoutDecision } from '../positioning.ts'
import type { SceneDoc } from '../scene/ir.ts'
import { admitFamilyScene } from '../scene/admission.ts'
import type { DiagramColors } from '../theme.ts'
import { safeCssPaint } from '../shared/css-color.ts'
import { safeCssFontFamily } from '../shared/css-font.ts'
import {
  resolveTerminalOutputPolicy,
  type ResolvedTerminalOutputPolicy,
  type TerminalOutputPolicyInput,
} from '../terminal-contract.ts'
import {
  admitExternalTerminalOutput,
  sanitizeTerminalText,
  secureTerminalHtmlOutput,
  terminalOutputLineWidth,
} from '../terminal-security.ts'
import { AsciiWidthError } from './width-error.ts'
import { parsePieChart } from '../pie/parser.ts'
import { pieFamilyLines } from '../pie/source-title.ts'
import { safePieTerminalText } from './pie.ts'
import { retainTerminalDocument, TerminalDocument } from './terminal-document.ts'
import { certifyTerminalLayout } from './terminal-certification.ts'
import { certificationAsked } from '../shared/certification-ask.ts'
import { withLazyReceiptCertification } from '../shared/receipt-certification.ts'
import { directTerminalArtifact } from './terminal-artifact.ts'
import { terminalInputModel, type TerminalInputModel } from './terminal-model.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { admitEntryRenderOptions } from '../render-options-snapshot.ts'

// Re-export types for external use
export type { AsciiTheme, ColorMode }
export type { TerminalLayoutCertification } from './terminal-certification.ts'
export { DEFAULT_ASCII_THEME, detectColorMode, diagramColorsToAsciiTheme }
export { AsciiWidthError } from './width-error.ts'
export type { AsciiWidthErrorReason } from './width-error.ts'

/** Scene lowering supplies typed connector semantics to terminal output, but
 * its prelude is graphical. Give that non-emitted prelude inert values while
 * retaining the original appearance in the terminal projection so unsafe
 * inputs receive stable diagnostics instead of being hidden or executed. */
function connectorSceneColors(colors: Readonly<DiagramColors>): DiagramColors {
  const optionalPaint = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : safeCssPaint(value)
  return {
    ...colors,
    bg: safeCssPaint(colors.bg) ?? '#ffffff',
    fg: safeCssPaint(colors.fg) ?? '#27272a',
    line: optionalPaint(colors.line),
    accent: optionalPaint(colors.accent),
    muted: optionalPaint(colors.muted),
    surface: optionalPaint(colors.surface),
    border: optionalPaint(colors.border),
    font: safeCssFontFamily(colors.font) ?? 'Inter',
  }
}

export interface AsciiRenderOptions extends RenderOptions, TerminalOutputPolicyInput {
  /** true = ASCII chars (+,-,|,>), false = Unicode box-drawing (┌,─,│,►). Default: false */
  useAscii?: boolean
  /** Horizontal spacing between nodes. Default: 5 */
  paddingX?: number
  /** Vertical spacing between nodes. Default: 5 */
  paddingY?: number
  /** Padding inside node boxes. Default: 1 */
  boxBorderPadding?: number
  /**
   * Color mode for output.
   * - 'none': No colors (plain text)
   * - 'auto': Auto-detect (terminal ANSI capabilities, or HTML in browsers)
   * - 'ansi16': 16-color ANSI
   * - 'ansi256': 256-color xterm
   * - 'truecolor': 24-bit RGB
   * - 'html': HTML <span> tags with inline color styles (for browser rendering)
   * Default: 'auto'
   */
  colorMode?: ColorMode | 'auto'
  /** Theme colors for ASCII output. Uses default theme if not provided. */
  theme?: Partial<AsciiTheme>
  /**
   * Loop 9 M13: cap output width in characters. When set, node labels wrap
   * at word boundaries to fit within `maxWidth / 3` per node. Single words
   * longer than `maxWidth / 2` render anyway (with a console.warn). The
   * overall canvas may still exceed `maxWidth` if the diagram has many
   * parallel columns; this is best-effort wrapping, not hard truncation.
   */
  maxWidth?: number
  /** Hard maximum output width in terminal display cells. A diagram that
   * cannot fit throws `AsciiWidthError`, whose `requiredWidth` is a width the
   * same request renders at (verified by rendering it), not necessarily the
   * narrowest. */
  targetWidth?: number
  /** Receives explicit graphical-to-terminal projection losses. */
  onProjectionDiagnostic?: (diagnostic: TerminalProjectionDiagnostic) => void
}

/**
 * Render Mermaid diagram text to an ASCII/Unicode string.
 *
 * Synchronous — no async layout engine needed (unlike the SVG renderer).
 * Auto-detects diagram type from the header line and dispatches to
 * the appropriate renderer.
 *
 * @param text - Mermaid source text (any supported diagram type)
 * @param options - Rendering options
 * @returns Multi-line ASCII/Unicode string
 *
 * @example
 * ```ts
 * const result = renderMermaidASCII(`
 *   graph LR
 *     A --> B --> C
 * `, { useAscii: true })
 *
 * // Output:
 * // +---+     +---+     +---+
 * // |   |     |   |     |   |
 * // | A |---->| B |---->| C |
 * // |   |     |   |     |   |
 * // +---+     +---+     +---+
 * ```
 */
export function renderMermaidASCII(
  text: ParsedDiagram | string,
  options: AsciiRenderOptions = {},
): string {
  return renderMermaidASCIIWithReceipt(text, options).text
}

/** A terminal render and its receipt. Each part has one producer:
 * - `text`: the cell document the family adapter drew, encoded and secured here.
 * - `outputPolicy`: the resolved terminal output policy.
 * - `receipt`: request facts (`receiptOf`); `diagnostics` adds config, terminal
 *   appearance and drawing diagnostics; `layoutCertification` checks the
 *   retained cell document against the exact encoded text, in cells only.
 * - `terminalStyle`: the terminal appearance projection.
 * A built-in family's result computes no pixel layout or Scene: its
 * `terminalStyle.connectorProjection` is `not-evaluated`. Only an extension
 * family receives the Scene connector projection, computed on first access to
 * `receipt` or `terminalStyle`. Cell certification stays distinct from pixel
 * certification, and text-only output from a consumed receipt. */
export interface RenderedAscii {
  text: string
  receipt: RenderRequestReceipt
  terminalStyle: ResolvedTerminalStyle
  outputPolicy: ResolvedTerminalOutputPolicy
}

export function renderMermaidASCIIWithReceipt(
  input: ParsedDiagram | string,
  options: AsciiRenderOptions = {},
): RenderedAscii {
  return executeTerminalRender(prepareRenderInput(input), options).rendered
}

/** Internal execution shared with metadata. The authored model stays local to
 * this execution rather than being retained by the public rendered result.
 *
 * A width failure reports a width the same request renders at: every
 * `AsciiWidthError`, whether this boundary or a family raised it, is checked
 * here before it reaches the caller (`verifiedWidthError`). */
export function executeTerminalRender(
  preparedInput: PreparedRenderInput,
  callerOptions: AsciiRenderOptions,
): { rendered: RenderedAscii; model: TerminalInputModel } {
  // The terminal reads its own options before the render contract does, so
  // the caller's are admitted here, once, by the render's rule.
  const options = admitEntryRenderOptions(callerOptions, TERMINAL_EXECUTABLE_OPTIONS)
  return withRequestLocalCaches(() => withTerminalCellBudget(() => {
    try {
      return renderWithinWidth(preparedInput, options, true)
    } catch (error) {
      if (!(error instanceof AsciiWidthError)) throw error
      throw verifiedWidthError(preparedInput, options, error)
    }
  }))
}

const TERMINAL_EXECUTABLE_OPTIONS: readonly string[] = ['onProjectionDiagnostic']

/** Re-renders a width error may spend finding a width that fits. On the real
 * diagrams at 40, 60 and 80 cells the most any needs is 34 (mermaid#6519). */
const MAX_WIDTH_VERIFICATIONS = 64

/** The width error to report for a failed request. The width a failed render
 * measures (a family's minimum geometry, or the drawing's width at the
 * requested bound) need not fit when requested in turn: a wider bound lays
 * the diagram out again, and that layout can need more. So the same request
 * is rendered again at the measured width and, while that fails, at what
 * that render measures (at least one cell wider), until a render fits; that
 * width is reported. It is a width the request renders at, not necessarily
 * the narrowest. If MAX_WIDTH_VERIFICATIONS renders do not find one, or a
 * render fails for another reason, the last measurement is reported unverified. Verification renders are quiet:
 * neither config nor projection diagnostics are reported again. */
function verifiedWidthError(preparedInput: PreparedRenderInput, options: AsciiRenderOptions, error: AsciiWidthError): AsciiWidthError {
  const bound = options.targetWidth !== undefined ? 'targetWidth' : options.maxWidth !== undefined ? 'maxWidth' : undefined
  if (!bound) return error
  const { onProjectionDiagnostic: _quiet, ...quiet } = options
  let width = Math.max(error.requiredWidth, error.requestedWidth + 1)
  for (let attempt = 0; attempt < MAX_WIDTH_VERIFICATIONS; attempt++) {
    try {
      renderWithinWidth(preparedInput, { ...quiet, [bound]: width }, false)
    } catch (retry) {
      // Only a width error says the width does not fit. Anything else (the
      // request's cell budget spent) ends the search at the width measured.
      if (!(retry instanceof AsciiWidthError)) break
      width = Math.max(width + 1, retry.requiredWidth)
      continue
    }
    return width === error.requiredWidth ? error : new AsciiWidthError(error.requestedWidth, width, error.family, error.reason)
  }
  return new AsciiWidthError(error.requestedWidth, width, error.family, error.reason)
}

function renderWithinWidth(
  preparedInput: PreparedRenderInput,
  options: AsciiRenderOptions,
  reportConfig: boolean,
): { rendered: RenderedAscii; model: TerminalInputModel } {
  const text = preparedInput.source
  const outputPolicy: ResolvedTerminalOutputPolicy = resolveTerminalOutputPolicy({
    useAscii: options.useAscii,
    paddingX: options.paddingX,
    paddingY: options.paddingY,
    boxBorderPadding: options.boxBorderPadding,
    colorMode: options.colorMode,
    theme: options.theme,
    maxWidth: options.maxWidth,
    targetWidth: options.targetWidth,
  })
  const config: AsciiConfig = {
    useAscii: outputPolicy.useAscii,
    paddingX: outputPolicy.paddingX,
    paddingY: outputPolicy.paddingY,
    boxBorderPadding: outputPolicy.boxBorderPadding,
    graphDirection: 'TD', // default, overridden for flowcharts below
  }
  const colorMode = outputPolicy.colorMode

  // Families wrap prepared display text in cells, retaining source identity.
  const widthBudget = outputPolicy.targetWidth ?? outputPolicy.maxWidth
  const outputKind = colorMode === 'html' ? 'html' : outputPolicy.useAscii ? 'ascii' : 'unicode'
  // The terminal adapter owns its cell-grid controls. Only the canonical
  // RenderOptions projection enters the shared waist; this keeps validation
  // strict without misclassifying terminal-only fields as unknown options.
  const sharedOptions = sharedRenderOptionsOf(options)
  const request = resolveRenderRequestForExecution(text, sharedOptions, outputKind, outputPolicy, preparedInput.resolutionOptions)
  if (reportConfig) emitResolvedConfigDiagnostics(request)
  const executionPlan = resolvedRenderExecutionPlanOf(request)
  const family = executionPlan.family
  // Family parsers retain authored identities and endpoints. Terminal text
  // preparation neutralizes display controls before cell fitting; the final
  // painting/encoding boundary provides the same protection for direct runs.
  const normalizedSource = request.source
  config.title = frontmatterTitle(normalizedSource.frontmatter)
  config.maxWidth = widthBudget
  config.targetWidth = outputPolicy.targetWidth
  // Source admission sees the authored `\\r` / `\\t` bytes, not the control
  // characters created by Pie's grammar. Reflect the family-owned terminal
  // projection in the shared receipt and public diagnostics as well.
  const pieControlsReplaced = family.id === 'pie' && (() => {
    const chart = parsePieChart(pieFamilyLines(normalizedSource))
    const visibleTitle = chart.displayTitle ?? chart.title
    return (visibleTitle !== undefined && safePieTerminalText(visibleTitle) !== visibleTitle)
      || chart.entries.some(entry => {
        const visible = entry.displayLabel ?? entry.label
        return safePieTerminalText(visible) !== visible
      })
  })()
  const familyContext = resolvedFamilyRenderContextOf(request)
  const renderStyle = resolveRenderStyle(familyContext.renderOptions, undefined, familyContext.styleFace)
  config.edgeStroke = { edgeStrokeColor: renderStyle.edgeStrokeColor, lineWidth: renderStyle.lineWidth,
    resolvePaint: paint => resolveInlineColorAttribute(paint, request.appearance.colors) }
  config.lineArrowheadPaint = lineArrowheadPaint(request.appearance.colors)
  const diagramType = family.id
  const appearance = projectTerminalStyle(request, colorMode, outputPolicy.theme, undefined, {
    controlsReplaced: terminalControlsReplaced(normalizedSource) || pieControlsReplaced,
  })
  let projectedStyle: ResolvedTerminalStyle | undefined
  const connectorStyle = (): ResolvedTerminalStyle => {
    if (projectedStyle) return projectedStyle
    // A built-in terminal adapter draws from its own cell layout, and its
    // receipt reports that drawing: it computes no pixel layout or Scene.
    // An extension's renderer may draw from the Scene connector projection,
    // so an extension still receives it, admitted and cross-checked.
    if (isBuiltinFamilyId(family.id)) return projectedStyle = appearance
    let connectorScene: SceneDoc | null = null
    let failed = false
    if (family.lowerScene && family.layout) {
      try {
        const layout = positionResolvedFamily(diagramType, request, normalizedSource)
        connectorScene = admitFamilyScene(family, family.lowerScene({
          positioned: layout.positioned,
          colors: connectorSceneColors(request.appearance.colors),
          resolved: familyContext,
        }), true)
      } catch (error) {
        const deferred = deferredDependency(error)
        if (deferred) throw deferred
        // Optional pixel evidence must not become a terminal layout dependency.
        failed = true
      }
    }
    return projectedStyle = withTerminalConnectorScene(appearance, connectorScene, failed)
  }
  // Preserve callback ordering. An extension's direct output otherwise needs
  // only appearance; its full receipt evaluates the graphical evidence on first
  // access and retains it for subsequent accesses.
  if (options.onProjectionDiagnostic) connectorStyle()
  for (const diagnostic of projectedStyle?.diagnostics ?? []) options.onProjectionDiagnostic?.(diagnostic)
  const theme: AsciiTheme = appearance.theme
  const model = terminalInputModel(text, normalizedSource.familyBody)
  const context: AsciiContext = {
    source: normalizedSource,
    ...familyContext,
    config,
    colorMode,
    theme,
    get connectorProjection() { return connectorStyle().connectorProjection.connectors },
    options: {
      maxWidth: widthBudget,
      targetWidth: outputPolicy.targetWidth,
      ganttToday: familyContext.renderOptions.ganttToday,
    },
  }
  const { artifact, legacyOutput } = withGraphLayoutDecisionObserver(decision => retainRequestGraphLayoutDecision(request, decision, 'primary'), () => {
    const artifact = directTerminalArtifact(family.renderAscii!, context, model)
    return { artifact, legacyOutput: artifact ? undefined : family.renderAscii!(context) }
  })
  let drawing = artifact?.document
  const title = frontmatterTitle(normalizedSource.frontmatter)
  if (drawing && title && !drawing.titleHandled && !drawing.hasOwner('title', 'label')) {
    const titled = new TerminalDocument()
    for (const line of wrapText(displayText(title), widthBudget)) titled.line([{ text: line, owner: { id: 'title', kind: 'label' }, role: 'text', textGroup: 'title' }])
    titled.line()
    titled.overlay(drawing, 0, titled.height)
    drawing = titled
  }
  if (drawing && outputPolicy.useAscii) admitAsciiChrome(drawing)
  const drawingDiagnostics = drawing?.diagnostics ?? []
  for (const diagnostic of drawingDiagnostics) options.onProjectionDiagnostic?.(diagnostic)
  let completedStyle: ResolvedTerminalStyle | undefined
  const terminalStyle = (): ResolvedTerminalStyle => {
    if (completedStyle) return completedStyle
    const style = connectorStyle()
    if (!drawingDiagnostics.length) return completedStyle = style
    const diagnostics = Object.freeze([...style.diagnostics, ...drawingDiagnostics])
    return completedStyle = Object.freeze({ ...style, diagnostics, digest: renderContractDigest({ style: style.digest, diagnostics }) })
  }
  const renderedOutput = drawing
    ? drawing.serialize({ ...artifact!.serialization, colorMode, theme,
      ...((drawing !== artifact!.document || outputPolicy.targetWidth !== undefined) ? { trimEnd: true } : {}),
    })
    : legacyOutput!
  // HTML is an output encoding, not permission for family renderers to emit
  // authored markup. Secure the completed artifact at the common boundary so
  // raw labels are escaped even in renderers that concatenate them beside
  // trusted color spans.
  const output = isBuiltinFamilyId(family.id)
    ? colorMode === 'html'
      ? secureTerminalHtmlOutput(renderedOutput)
      : renderedOutput
    : admitExternalTerminalOutput(renderedOutput, colorMode)
  let receipt: RenderRequestReceipt | undefined
  const resultOf = (text: string): RenderedAscii => {
    let certification: ReturnType<typeof certifyTerminalLayout> | undefined
    const certificate = () => certification ??= certifyTerminalLayout(drawing, text, colorMode)
    if (request.renderOptions.layoutSafety === 'strict' && certificate().status !== 'passed') throw new Error(`Strict terminal layout safety failed: ${certificate().issues.map(issue => issue.message).join('; ')}`)
    // Certification is opt-in (plan decision 45): a render that asks certifies
    // now; otherwise the receipt's field certifies the retained cell document
    // when it is first read.
    if (certificationAsked(request)) certificate()
    const result = {
      text,
      get receipt() { return receipt ??= withLazyReceiptCertification(receiptOf(request, terminalStyle().diagnostics), certificate) },
      get terminalStyle() { return terminalStyle() },
      outputPolicy,
    }
    retainTerminalDocument(result, drawing)
    return result
  }

  const targetWidth = outputPolicy.targetWidth
  if (targetWidth === undefined) {
    return { rendered: resultOf(output), model }
  }
  const boundedOutput = drawing ? output : output.split('\n').map(line => line.trimEnd()).join('\n').trimEnd()
  const requiredWidth = Math.max(
    0,
    ...boundedOutput.split('\n').map(line => terminalOutputLineWidth(line, colorMode)),
  )
  if (requiredWidth > targetWidth) {
    const hasTooWideGrapheme = graphemes(normalizedSource.body).some(cluster => visualWidth(cluster) > targetWidth)
    throw new AsciiWidthError(
      targetWidth,
      requiredWidth,
      diagramType,
      hasTooWideGrapheme ? 'UNBREAKABLE_GRAPHEME' : 'MINIMUM_GEOMETRY',
    )
  }
  return { rendered: resultOf(boundedOutput), model }
}

/** ASCII output is ASCII wherever the renderer chose the glyph: every stroke,
 * marker and mark of the completed document, whichever family painted it.
 * Text keeps what the author wrote; renderer-added words in text use ASCII
 * by their own construction (terminalKeyword). */
function admitAsciiChrome(drawing: TerminalDocument): void {
  drawing.forEachCell((x, y, cell) => {
    if (cell.kind === 'text' || cell.kind === 'surface' || /^[\x20-\x7e]*$/.test(cell.glyph)) return
    throw new Error(`ASCII terminal output painted the non-ASCII ${cell.kind} glyph ${JSON.stringify(cell.glyph)} at column ${x}, row ${y}`)
  })
}

/** Diagnostics observe authored controls without rewriting grammar input or
 * semantic metadata. Only displayed text is sanitized by terminal adapters. */
function terminalControlsReplaced(source: Readonly<NormalizedMermaidSource>): boolean {
  const containsControls = (value: unknown): boolean => {
    if (typeof value === 'string') return sanitizeTerminalText(value) !== value
    if (Array.isArray(value)) return value.some(containsControls)
    if (value !== null && typeof value === 'object') {
      return Object.entries(value).some(([key, child]) => containsControls(key) || containsControls(child))
    }
    return false
  }
  return source.originalText.split(/\r?\n/).some(containsControls)
    || source.body.split(/\r?\n/).some(containsControls)
    || containsControls(source.config)
    || containsControls(source.frontmatter)
    || containsControls(source.initDirectives)
    || containsControls(source.comments)
    || containsControls(source.accessibility)
}
