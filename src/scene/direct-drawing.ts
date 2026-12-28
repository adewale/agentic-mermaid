import { pageRectFor } from './backend.ts'
import type { StyleSpec } from './style-registry.ts'
import { childIndent, type ChildIndent, drawingHeaderFields, type DrawingDocument, type DrawingFactory, type DrawingProducer } from './drawing.ts'
import type { PositionedDiagram, RenderContext } from '../types.ts'
import type { SceneDoc, SceneNode } from './ir.ts'
import * as marks from './marks.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { indentLines } from './serialization.ts'
import { transformMatrix } from './transforms.ts'
import { createOwnedDirectPaintRecorder, directLeafPaintEnvelope, directPaintGroupContext, directPaintAncestors, sceneGroupOpacity, type DirectPaintEntry, type PaintInspectionHeader, type ScenePaintGeometryInspection } from './inspection.ts'
import { createDirectSceneValidator, sceneAdmissionError, SCENE_VALIDATION_LIMITS, assertFinalSvgByteBudget } from './scene-validation-core.ts'
import { withDeferredTerminalProjections } from './deferred-terminal-projection.ts'
import { createDirectPaintEmission, MAX_OCCLUSION_OPERATIONS } from './direct-paint-emission.ts'
import { writeMarkSvg, type PaintColours } from './svg-writer.ts'
import { createCommonColorPhaseResolver, type DiagramColors } from '../theme.ts'
import { projectSvgCss, transformSvgCssValues, type SvgCssProjection } from '../svg-structure.ts'
import { formatSvgNumbers } from '../svg-postprocess.ts'
import { SVG_LONG_DECIMAL } from '../shared/svg-number.ts'
import { conditionalPaint, type PaintExtrema } from './paint-viewport.ts'

interface FragmentData {
  readonly nodeCount: number
  readonly depth: number
  readonly prepared: boolean
}
type LeafNode = Exclude<SceneNode, { kind: 'group' }>
interface GroupFragment extends FragmentData {
  readonly kind: 'group'
  readonly svg: string | GroupSvg
  readonly children: readonly Fragment[]
  readonly matrix: ReturnType<typeof transformMatrix> | undefined
  readonly own: NonNullable<DirectPaintEntry['ancestors']>[number]
  readonly owner: DirectPaintEntry['owner']
  readonly conditional: boolean
  readonly opacity: number
}
/** A document fragment's bytes are final once the drawing's stylesheets are
 * known (drawingColours). */
type Fragment = (FragmentData & { readonly kind: 'leaf'; svg: string; readonly node: LeafNode; readonly conditional: boolean }) | GroupFragment
export interface DirectDrawing {
  readonly svg: string
  /** The certificate records, built as the drawing is written when a
   * certificate is asked of it. */
  readonly paint?: ScenePaintGeometryInspection
  /** The canvas joined with the painted envelope of every leaf outside a
   * conditional group, whether or not the work allowance captured or
   * observed it: the viewport the drawing is written with (review R26-4). */
  readonly extrema: PaintExtrema
  readonly preparedText: boolean
  readonly header: Omit<SceneDoc, 'parts'>
  /** Written by the enrolled family's original producer, which is trusted
   * as written (owner decision 17); a borrowed producer's drawing is not. */
  readonly written: boolean
}

/** Only the original built-in producers treat the factory result as opaque.
 * Reference the same occurrence list as paint inspection. Each parent needs
 * just the length and newline count to account for its own indentation. */
interface GroupSvg {
  readonly open: string
  readonly close: string
  readonly join: string
  readonly children: readonly Fragment[]
  readonly indents: readonly number[]
  readonly length: number
  readonly newlines: number
}

function newlineCount(text: string): number {
  let count = 0
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count++
  return count
}

function groupSvg(
  { open, close, join }: Pick<GroupSvg, 'open' | 'close' | 'join'>,
  children: readonly Fragment[], indents: readonly number[], characters: number,
): GroupSvg | undefined {
  let length = characters + open.length + close.length + join.length * (children.length + 1)
  if (length * 3 > SCENE_VALIDATION_LIMITS.maxSerializationBytesPerNode) return
  let newlines = newlineCount(open) + newlineCount(close) + newlineCount(join) * (children.length + 1)
  for (let i = 0; i < children.length; i++) {
    const indent = indents[i]!
    if (!Number.isSafeInteger(indent) || indent < 0) return
    const svg = children[i]!.svg
    if (!svg.length) continue
    const breaks = typeof svg === 'string' ? newlineCount(svg) : svg.newlines
    newlines += breaks
    length += indent * (1 + breaks)
  }
  // Use the same three-byte UTF-16 upper bound as validator.serialization.
  // On uncertainty the ordinary join and exact UTF-8 check run here, even
  // for a group the producer will eventually discard.
  if (length * 3 > SCENE_VALIDATION_LIMITS.maxSerializationBytesPerNode) return
  return { open, close, join, children, indents, length, newlines }
}

function indentAfterBreaks(text: string, pad: string): string {
  return pad && text.includes('\n') ? text.replace(/\n/g, '\n' + pad) : text
}

function appendSvg(output: string[], svg: string | GroupSvg, pad: string): void {
  if (typeof svg === 'string') {
    output.push(indentAfterBreaks(svg, pad))
    return
  }
  const join = indentAfterBreaks(svg.join, pad)
  output.push(indentAfterBreaks(svg.open, pad))
  for (let i = 0; i < svg.children.length; i++) {
    output.push(join)
    const child = svg.children[i]!.svg
    if (!child.length) continue
    // The parent's pad already follows each newline, including a trailing
    // one. Only this occurrence's own indentation prefixes its first line.
    const prefix = ' '.repeat(svg.indents[i]!)
    if (prefix) output.push(prefix)
    appendSvg(output, child, pad + prefix)
  }
  output.push(join, indentAfterBreaks(svg.close, pad))
}

const CUSTOM_PROPERTY = /--[\w-]+\s*:/
/** Colour resolution rewrites only these calls. */
const PAINT_CALL = /var\(|color-mix\(/

/** The colour phase of a drawing this code writes (W5.14). Finishing would
 * resolve every var() and color-mix() against the document's own stylesheets
 * and respell long numbers; this does both once, as the drawing is written.
 * - The stylesheets are those of the document fragments written before the
 *   first mark: a built-in producer writes its header and stylesheets first.
 *   A later fragment that declares a custom property would change colours
 *   already written, and is refused.
 * - Marks resolve each fill and stroke through the phase as they are written
 *   (svg-writer.ts), with the resolver Basalt's writer uses.
 * - Passed-through markup (document fragments, group tags, the backdrop)
 *   keeps the lexical pass, over that fragment only. */
function drawingColours(colors: DiagramColors) {
  const sheets: string[] = [], pending: (() => void)[] = []
  let phase: PaintColours | undefined
  const write = (svg: string, projection: SvgCssProjection | undefined): string => {
    const coloured = projection && PAINT_CALL.test(svg) ? transformSvgCssValues(svg, phase!, projection) : svg
    return SVG_LONG_DECIMAL.test(coloured) ? formatSvgNumbers(coloured) : coloured
  }
  return {
    /** The phase, fixed by the stylesheets written so far. */
    seal(): PaintColours {
      if (phase) return phase
      phase = createCommonColorPhaseResolver(colors, sheets)
      for (const publish of pending) publish()
      return phase
    },
    /** Passed-through markup; `publish` receives its output bytes once the
     * stylesheets are known, which is now after the first mark. */
    markup(svg: string, publish: (written: string) => void): void {
      // Only a stylesheet or a paint call matters: scan the fragment at most once.
      const projection = PAINT_CALL.test(svg) || svg.includes('style') ? projectSvgCss(svg) : undefined
      const contexts = projection ? projection.styleContexts.map(range => svg.slice(range.start, range.end)) : []
      if (!phase) {
        sheets.push(...contexts)
        pending.push(() => publish(write(svg, projection)))
        return
      }
      if (contexts.some(css => CUSTOM_PROPERTY.test(css))) throw new TypeError('A direct drawing declares a custom property after its first mark')
      publish(write(svg, projection))
    },
  }
}

/** Passed-through markup written after the first mark. */
function lateMarkup(colours: ReturnType<typeof drawingColours>, svg: string): string {
  colours.seal()
  let written = svg
  colours.markup(svg, value => { written = value })
  return written
}

function composeSvg(parts: readonly Fragment[], backdrop: string): string {
  const output: string[] = []
  for (let i = 0; i < parts.length; i++) {
    if (i) output.push('\n')
    appendSvg(output, parts[i]!.svg, '')
    if (i === 0 && backdrop) output.push('\n', backdrop)
  }
  return output.join('')
}

/** Feed each emitted occurrence to inspection without copying its descendants
 * every time a group wraps them. Reused fragments keep distinct occurrence keys. */
function inspectPaint(header: PaintInspectionHeader, parts: readonly Fragment[], observe: (node: LeafNode, svg: string) => boolean, drawn: WeakMap<Fragment, string>): { paint: ScenePaintGeometryInspection; extrema: PaintExtrema } {
  const recorder = createOwnedDirectPaintRecorder(header), primitives = recorder.primitives
  const groups: GroupFragment[] = []
  // A leaf the allowance did not capture or observe still paints: the drawn
  // viewport holds it; only the certificate reads the allowance. A leaf's
  // `conditional` says only that its capture failed (the allowance spent, or
  // data it could not copy); it is written all the same. A group's says its
  // paint is conditional or its shell, and so its placement, was not
  // captured. The viewport holds a leaf unless `conditionalPaint` says it
  // paints only in some state (a hover target, a conditional group), as the
  // Scene inspection's viewport does (review R28-1). A failed capture is
  // recorded separately and does not exclude it.
  let x0 = 0, y0 = 0, x1 = header.width, y1 = header.height
  const extend = (from: number): void => {
    for (let i = from; i < primitives.length; i++) {
      const b = primitives[i]!.bounds
      if (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom) }
    }
  }
  type Occurrence = Omit<DirectPaintEntry, 'node' | 'key'>
  function visit(children: readonly Fragment[], prefix: string, occurrence?: Occurrence): void {
    for (let index = 0; index < children.length; index++) {
      const fragment = children[index]!
      const key = `${prefix}.${index}`
      if (fragment.kind === 'group') {
        groups.push(fragment)
        // Reduce once per occurrence, preserving the original bottom-up
        // floating-point association for both matrices and group opacity.
        const { parentMatrix, groupOpacity, conditional } = directPaintGroupContext(groups)
        const ancestors = directPaintAncestors(occurrence?.ancestors, fragment.own)
        const owner = fragment.owner?.id === fragment.own.id && fragment.owner.role === fragment.own.role ? ancestors.at(-1) : fragment.owner
        visit(fragment.children, key, { parentMatrix, ancestors, owner, conditional, groupOpacity })
        groups.pop()
      } else if (occurrence) {
        const bound = !fragment.conditional && observe(fragment.node, drawn.get(fragment) ?? fragment.svg), from = primitives.length
        recorder.leaf(fragment.node, key, occurrence.parentMatrix, occurrence.ancestors, occurrence.conditional, occurrence.groupOpacity, fragment.node.owner ?? occurrence.owner, !bound)
        if (!conditionalPaint(fragment.node, occurrence.conditional === true, occurrence.groupOpacity ?? 1)) extend(from)
      } else {
        const bound = !fragment.conditional && observe(fragment.node, drawn.get(fragment) ?? fragment.svg), from = primitives.length
        recorder.leaf(fragment.node, key, undefined, undefined, false, 1, undefined, !bound)
        if (!conditionalPaint(fragment.node, false, 1)) extend(from)
      }
    }
  }
  visit(parts, 'scene')
  return { paint: recorder.finish(), extrema: { x0, y0, x1, y1 } }
}

/** The canvas joined with the paint envelope of every leaf occurrence, from
 * the bounds its primitives would record (directLeafPaintEnvelope). A leaf
 * the allowance did not capture or observe still paints: the drawn viewport
 * holds it; only the certificate reads the allowance. The viewport holds a
 * leaf unless `conditionalPaint` says it paints only in some state (a hover
 * target, a conditional group), as the Scene inspection's viewport does
 * (review R28-1). */
function paintExtrema(header: PaintInspectionHeader, parts: readonly Fragment[]): PaintExtrema {
  let x0 = 0, y0 = 0, x1 = header.width, y1 = header.height
  const extend = (b: { x: number; y: number; right: number; bottom: number }): void => { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom) }
  const groups: GroupFragment[] = []
  const visit = (children: readonly Fragment[], context: ReturnType<typeof directPaintGroupContext> = { parentMatrix: undefined, groupOpacity: 1, conditional: undefined }): void => {
    for (const fragment of children) {
      if (fragment.kind === 'group') {
        groups.push(fragment)
        visit(fragment.children, directPaintGroupContext(groups))
        groups.pop()
      } else if (!conditionalPaint(fragment.node, context.conditional === true, context.groupOpacity)) {
        directLeafPaintEnvelope(header, fragment.node, context.parentMatrix, context.groupOpacity, extend)
      }
    }
  }
  visit(parts)
  return { x0, y0, x1, y1 }
}

/** Emit leaves immediately and retain group handles until inspection.
 *
 * The output contract of the shared direct writer (owner decision 17). A
 * drawing written here for an enrolled family's original producer is safe and
 * well formed as written, so most of Scene validation is kept only for
 * drawings this code did not write (extensions, borrowed or replaced
 * producers, external backends and passed-through markup).
 * - Well-formed markup: every element and attribute name is a literal of the
 *   mark constructors (marks.ts) and SvgWriter (svg-writer.ts); a group's
 *   opening is checked inert by assertInertGroup when the mark is built.
 * - Escaping: SvgWriter escapes every attribute value (escapeAttr) and text is
 *   written through escapeXml; class tokens and data-* keys are checked
 *   against the writer's grammar when the mark is built.
 * - XML-legal characters: finishBackendGraphicalDrawing makes trusted
 *   producers' text carriable (xmlCarriableText) before anything reads it.
 * - No script, event handler or fetched URL: the writer has no element or
 *   attribute that can carry one except a paint. Families admit authored
 *   paint, fonts and options as inert CSS before drawing, but one that forgets
 *   to would write a fetching url(): every paint is therefore validated here,
 *   and the finish walks the final bytes for references. The font @import in
 *   its own stylesheet is the one reference it may write.
 * - Identity and Scene shape: ids come from the family's admitted model,
 *   resources are de-duplicated by their serializers, and Scene facts come
 *   from the typed constructors that consumers read them from.
 * - Final colours and numbers: paint is resolved against the document's own
 *   stylesheets as it is written, and long numbers in passed-through markup
 *   are respelled (drawingColours), so finishing skips both passes.
 * - Work limits and accessibility metadata stay checked: node, point, text
 *   and serialization budgets, and the control-character refusal for
 *   accTitle and accDescr, which real hostile input still reaches.
 * Evidence that would disprove it: hostile authored text in any family on
 * this writer that leaves the public output failing the full security walk,
 * the document envelope or an XML parser (renderer-security.test.ts), or any
 * output or refusal that differs from full validation on the real corpus. */
export function drawDirect(producer: DrawingProducer, context: RenderContext<PositionedDiagram>, family: string, style?: StyleSpec, owned?: boolean, certified?: true, crossChecks?: boolean): Required<DirectDrawing>
export function drawDirect(producer: DrawingProducer, context: RenderContext<PositionedDiagram>, family: string, style: StyleSpec | undefined, owned: boolean, certified: boolean, crossChecks?: boolean): DirectDrawing
export function drawDirect(
  producer: DrawingProducer,
  context: RenderContext<PositionedDiagram>,
  family: string,
  style?: StyleSpec,
  owned = false,
  certified = true,
  crossChecks = false,
): DirectDrawing {
  const header = drawingHeaderFields(family, context.positioned.width, context.positioned.height, context.colors, context.resolved.renderOptions.transparent ?? false)
  const emission = createDirectPaintEmission(MAX_OCCLUSION_OPERATIONS, owned)
  const external = family.startsWith('family:')
  if (external) emission.uncertain()
  let emittedHeader = emission.snapshot(header)
  // positioned.ts grants ownership only to the enrolled family's original
  // producer. Borrowed producers may inspect even an unused group's .svg.
  const privateGroups = owned && !external
  // That producer's drawing is trusted as written (owner decision 17): only
  // its paints and work limits are checked. A borrowed producer is still
  // validated in full, and so is any drawing verify asks to cross-check.
  const validator = createDirectSceneValidator(header, { trusted: privateGroups, crossChecks })
  const ownedFragments = new WeakSet<object>()
  // A fragment goes back to the producer that drew it. Built-in producers are
  // trusted; an extension or borrowed producer gets a frozen fragment so it
  // cannot change bytes or children after they were validated and inspected.
  const ownFragment = <T extends Fragment>(fragment: T): T => { if (emission.retainFragment()) ownedFragments.add(fragment); return privateGroups ? fragment : Object.freeze(fragment) }
  // That producer's colours are resolved as it writes. Paint inspection reads
  // a document fragment as the producer wrote it.
  const colours = privateGroups ? drawingColours(context.colors) : undefined
  const drawn = new WeakMap<Fragment, string>()
  const leaf = (node: LeafNode): Fragment => {
    const captured = emission.leaf(node), mark = captured.node
    const svg = validator.node(mark, 0, colours && mark.kind !== 'document' ? writeMarkSvg(mark, colours.seal()) : undefined)
    const fragment = ownFragment({ kind: 'leaf', node: mark, svg, conditional: captured.conditional, nodeCount: 1, depth: 0,
      prepared: node.kind === 'document' ? !/<\s*text/i.test(svg)
        : node.kind !== 'text' || node.measurement === 'prepared' && node.block !== undefined })
    if (colours && mark.kind === 'document') colours.markup(svg, written => {
      if (written === svg) return
      drawn.set(fragment, svg)
      fragment.svg = written
    })
    return fragment
  }
  const factory: DrawingFactory<Fragment> = {
    shape: fields => leaf(marks.shape(marks.writtenShapeFields(fields))),
    text: fields => leaf(marks.text(fields)),
    connector: fields => leaf(marks.connector(marks.writtenConnectorFields(fields))),
    documentOpen: (fields, svg) => {
      const captured = emission.snapshot(fields)
      if (captured) {
        emittedHeader = { family, width: captured.width, height: captured.height, colors: captured.colors, transparent: captured.transparent }
        emittedHeader = emission.header(emittedHeader, svg, captured.maxWidth)
      }
      else emission.uncertain()
      return leaf(marks.documentOpen(fields, svg))
    },
    documentContent: (fields, svg) => leaf(marks.documentContent(fields, svg)),
    documentText: fields => leaf(marks.documentText(fields)),
    definitions: (fields, svg) => leaf(marks.definitions(fields, svg)),
    documentClose: () => leaf(marks.documentClose()),
    group(fields) {
      const submittedChildren = Object.getOwnPropertyDescriptor(fields, 'children')
      if (!submittedChildren || !('value' in submittedChildren)) emission.uncertain()
      const { children: inputChildren, ...shellFields } = fields
      const submitted = emission.parts(inputChildren, SCENE_VALIDATION_LIMITS.maxNodes)
      const indents: number[] = []
      let privateChildren = privateGroups && submitted !== inputChildren
      let nodeCount = 1, characters = 0, depth = 1, prepared = true
      const children: Fragment[] = []
      for (const child of submitted) {
        // Read each caller wrapper only once. The same owned node+indent pair
        // supplies both retained ancestry and actual SVG composition.
        const nodeField = Object.getOwnPropertyDescriptor(child, 'node'), indentField = Object.getOwnPropertyDescriptor(child, 'indent')
        if (!nodeField || !('value' in nodeField) || !indentField || !('value' in indentField)) emission.uncertain()
        const node = child.node
        indents.push(child.indent)
        if (!ownedFragments.has(node)) { emission.uncertain(); privateChildren = false }
        children.push(node)
        nodeCount += node.nodeCount
        characters += node.svg.length
        depth = Math.max(depth, 1 + node.depth)
        prepared = prepared && node.prepared
      }
      if (nodeCount > SCENE_VALIDATION_LIMITS.maxNodes) throw new RangeError('Direct drawing contains too many emitted nodes')
      if (characters > SCENE_VALIDATION_LIMITS.maxSerializationBytesPerNode) throw new RangeError('Direct-drawing group has an oversized SVG serialization')
      const shell = marks.group({ ...shellFields, children: [] })
      validator.node(shell)
      const open = colours ? lateMarkup(colours, shell.open) : shell.open
      validator.depth(depth)
      const capturedShell = emission.snapshot(shell)
      const matrix = capturedShell ? emission.group(capturedShell, shell) : undefined
      const own = capturedShell?.identity ?? { id: shell.id, role: shell.role }
      for (const child of children) {
        if (child.kind === 'leaf' && child.node.kind === 'shape' && !child.node.identity) validator.enclosure(child.node.id, own)
      }
      // A successful shell snapshot follows payment for the submitted child
      // slots, bounding the additional retained indent vectors by that work.
      let svg: string | GroupSvg | undefined = privateChildren && capturedShell && typeof shell.join === 'string'
        ? groupSvg({ open, close: shell.close, join: shell.join }, children, indents, characters) : undefined
      if (!svg) {
        const fragments = [open]
        for (let i = 0; i < children.length; i++) {
          const child = children[i]!
          const value = child.svg
          const text = privateGroups && typeof value !== 'string' ? composeSvg([child], '') : value as string
          fragments.push(indentLines(text, indents[i]!))
        }
        fragments.push(shell.close)
        svg = fragments.join(shell.join)
        validator.serialization(svg)
      }
      return ownFragment({ kind: 'group', svg, children: privateGroups ? children : Object.freeze(children), matrix, own, owner: capturedShell?.owner,
        conditional: !capturedShell || shell.visibility === 'conditional', opacity: sceneGroupOpacity(capturedShell?.paint?.opacity),
        nodeCount, depth, prepared: !/<\s*text/i.test(shell.open + shell.close) && prepared })
    },
    pathArtwork: fields => marks.drawPathArtwork(factory, fields),
  }
  const document: DrawingDocument<Fragment> = withDeferredTerminalProjections(() => producer(factory, context))
  // One actual occurrence roster owns BOTH byte composition and inspection.
  // Late getters cannot substitute a different document after serialization.
  for (const field of ['parts', 'family', 'width', 'height', 'colors', 'transparent'] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(document, field)
    if (!descriptor || !('value' in descriptor)) emission.uncertain()
  }
  const parts = emission.parts(document.parts, SCENE_VALIDATION_LIMITS.maxNodes)
  for (const part of parts) if (!ownedFragments.has(part)) emission.uncertain()
  const result = validator.finish()
  if (!result.valid) throw sceneAdmissionError(result.diagnostics, true)
  let nodeCount = 0, characters = -1, preparedText = true, hasChunks = false
  for (const part of parts) {
    nodeCount += part.nodeCount
    const svg = part.svg
    characters += svg.length + 1
    if (privateGroups && typeof svg !== 'string') hasChunks = true
    preparedText = preparedText && part.prepared
  }
  if (nodeCount > SCENE_VALIDATION_LIMITS.maxNodes) throw new RangeError('Direct drawing contains too many emitted nodes')
  if (characters > SCENE_VALIDATION_LIMITS.maxFinalSvgBytes) throw new RangeError('Direct drawing exceeds the final SVG limit')
  const page = pageRectFor(document, { seed: 0, ...(style ? { style } : {}) })
  const backdrop = colours ? lateMarkup(colours, page) : page
  const svg = hasChunks ? composeSvg(parts, backdrop)
    : parts.map((part, index) => index === 0 && backdrop ? `${part.svg}\n${backdrop}` : part.svg).join('\n')
  assertFinalSvgByteBudget(svg, 'direct drawing output')
  // The document shell was already emitted. Late aliases cannot rewrite the
  // palette or viewport used by inspection and by later public certification.
  const capturedHeader = emittedHeader ?? { ...header, colors: { bg: 'none', fg: 'none' } }
  const finalHeader = emission.snapshot({ family: document.family, width: document.width, height: document.height, colors: document.colors, transparent: document.transparent })
  const paintHeader = { ...capturedHeader, family: finalHeader?.family ?? family }
  if (!finalHeader || !emission.same({ ...finalHeader, width: Number(formatSvgNumber(finalHeader.width)), height: Number(formatSvgNumber(finalHeader.height)) }, paintHeader)) emission.uncertain()
  // A drawing no certificate is asked of folds only its envelopes; one asked
  // builds its records as it draws and folds them.
  if (!certified) return { svg, header: paintHeader, preparedText, extrema: paintExtrema(paintHeader, parts), written: privateGroups }
  const { paint, extrema } = inspectPaint(paintHeader, parts, emission.observe, drawn)
  emission.finish(paint, paintHeader)
  return { svg, header: paintHeader, preparedText, paint, extrema, written: privateGroups }
}

/**
 * Owned C4 and Architecture, normal SVG only. These producers emit every
 * mark exactly once in paint order and open every group before its children.
 * Keep the validation and geometry kernels of drawDirect but retain only
 * open shells and SVG chunks. No emitted leaf, ancestry list or fragment
 * graph survives until the end of the document. A request for proof or a
 * cross-check still uses drawDirect's independently accounted occurrences.
 */
export function drawOrdered(
  producer: DrawingProducer,
  context: RenderContext<PositionedDiagram>,
  family: 'architecture' | 'c4',
  style?: StyleSpec,
): DirectDrawing {
  const { width, height } = context.positioned
  const header = drawingHeaderFields(family, width, height, context.colors, context.resolved.renderOptions.transparent ?? false)
  const validator = createDirectSceneValidator(header, { trusted: true })
  const emission = createDirectPaintEmission(MAX_OCCLUSION_OPERATIONS, true)
  const colours = drawingColours(context.colors)
  let painted = header, prepared = true, count = 0, characters = 0
  let x0 = 0, y0 = 0, x1 = width, y1 = height
  const extend = (b: { x: number; y: number; right: number; bottom: number }): void => {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom)
  }
  interface Frame {
    shell: Extract<SceneNode, { kind: 'group' }>
    indent: ChildIndent
    pad: string
    child: number
    first: number
    start: number
    matrix: ReturnType<typeof transformMatrix> | undefined
    conditional: boolean
    opacity: number
    context?: ReturnType<typeof directPaintGroupContext>
  }
  const groups: Frame[] = [], chunks: string[] = []
  const add = (text: string) => {
    chunks.push(text)
    characters += text.length
  }
  const prefix = (nested: boolean): string => {
    const frame = groups.at(-1)
    if (frame) {
      add(frame.shell.join)
      const pad = childIndent(frame.indent, frame.child++, nested) ? frame.pad + '  ' : frame.pad
      if (pad) add(pad)
      return pad
    }
    if (count > 0) add('\n')
    count++
    return ''
  }
  const leaf = (node: LeafNode): void => {
    const svg = validator.node(node, 0, node.kind === 'document' ? undefined : writeMarkSvg(node, colours.seal()))
    if (node.kind === 'document') {
      if (groups.length) throw new Error('Grouped document markup cannot be streamed')
      prepared &&= !/<\s*text/i.test(svg)
      prefix(false)
      const index = chunks.length
      add('')
      colours.markup(svg, value => { chunks[index] = value; characters += value.length })
    } else {
      prepared &&= node.kind !== 'text' || node.measurement === 'prepared' && node.block !== undefined
      add(indentAfterBreaks(svg, prefix(false)))
    }
    const group = groups.at(-1)?.context, opacity = group?.groupOpacity ?? 1
    if (!conditionalPaint(node, group?.conditional === true, opacity)) {
      directLeafPaintEnvelope(painted, node, group?.parentMatrix, opacity, extend)
    }
  }
  // These private records live for a single call to leaf. Run the actual
  // mark constructors' field programs without publishing a reusable Scene
  // node or granting one a serialization identity. A null prototype makes
  // all keys plain data, including fields copied by the text program.
  const factory: DrawingFactory<void> = {
    shape(fields) {
      const shape: Extract<LeafNode, { kind: 'shape' }> & Record<PropertyKey, unknown> = Object.create(null)
      marks.visitShapeMarkFields(marks.writtenShapeFields(fields), (key, value) => { shape[key] = value })
      leaf(shape)
    },
    text(fields) {
      const text: Extract<LeafNode, { kind: 'text' }> & Record<PropertyKey, unknown> = Object.create(null)
      marks.visitTextMarkFields(fields, (key, value) => { text[key] = value })
      leaf(text)
    },
    connector: fields => leaf(marks.connector(marks.writtenConnectorFields(fields))),
    documentOpen(fields, svg) {
      painted = emission.header({ family, width: fields.width, height: fields.height, colors: fields.colors, transparent: fields.transparent }, svg, fields.maxWidth)
      x1 = painted.width; y1 = painted.height
      leaf(marks.documentOpen(fields, svg))
    },
    definitions: (fields, svg) => leaf(marks.definitions(fields, svg)),
    documentContent: (fields, svg) => leaf(marks.documentContent(fields, svg)),
    documentText: fields => leaf(marks.documentText(fields)),
    documentClose: () => leaf(marks.documentClose()),
    group() { throw new Error('Unordered group in ordered paint program') },
    pathArtwork() { throw new Error('Unordered artwork in ordered paint program') },
    orderedGroups: {
      begin(fields, indent) {
        const shell = marks.group({ ...fields, children: [] })
        if (shell.join !== '\n') throw new Error('Ordered groups require newline-separated children')
        const open = lateMarkup(colours, shell.open)
        const pad = prefix(true), start = characters - pad.length
        const frame: Frame = {
          shell, indent, pad, start, first: chunks.length - (pad ? 1 : 0), child: 0,
          matrix: emission.group(shell, shell), conditional: shell.visibility === 'conditional',
          opacity: sceneGroupOpacity(shell.paint?.opacity),
        }
        groups.push(frame)
        frame.context = directPaintGroupContext(groups)
        validator.depth(groups.length)
        prepared &&= !/<\s*text/i.test(shell.open + shell.close)
        add(indentAfterBreaks(open, pad))
      },
      end() {
        const frame = groups.pop()!
        const { shell, pad } = frame
        validator.node(shell)
        add(shell.join)
        if (pad) add(pad)
        add(indentAfterBreaks(shell.close, pad))
        // Exact byte counts are necessary only near the limit. Exclude
        // indentation added by ancestors, as for a normal group fragment.
        if ((characters - frame.start) * 3 > SCENE_VALIDATION_LIMITS.maxSerializationBytesPerNode) {
          const body = chunks.slice(frame.first).join('')
          validator.serialization(pad ? body.slice(pad.length).replaceAll('\n' + pad, '\n') : body)
        }
      },
    },
  }
  const document = withDeferredTerminalProjections(() => producer(factory, context))
  if (groups.length || count !== document.parts.length) throw new Error('Incomplete ordered drawing')
  const result = validator.finish()
  if (!result.valid) throw sceneAdmissionError(result.diagnostics, true)
  const backdrop = lateMarkup(colours, pageRectFor(document, { seed: 0, ...(style ? { style } : {}) }))
  if (backdrop) chunks[0] += '\n' + backdrop
  const svg = chunks.join('')
  assertFinalSvgByteBudget(svg, 'direct drawing output')
  return { svg, header: painted, extrema: { x0, y0, x1, y1 }, preparedText: prepared, written: true }
}
