import { pageRectFor } from './backend.ts'
import type { StyleSpec } from './style-registry.ts'
import { drawingHeaderFields, type DrawingDocument, type DrawingFactory, type DrawingProducer } from './drawing.ts'
import type { PositionedDiagram, RenderContext } from '../types.ts'
import type { SceneDoc, SceneNode } from './ir.ts'
import * as marks from './marks.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { indentLines } from './serialization.ts'
import { transformMatrix } from './transforms.ts'
import { createOwnedDirectPaintRecorder, directPaintGroupContext, directPaintAncestors, sceneGroupOpacity, type DirectPaintEntry, type PaintInspectionHeader, type ScenePaintGeometryInspection } from './inspection.ts'
import { createDirectSceneValidator, sceneAdmissionError, SCENE_VALIDATION_LIMITS, assertFinalSvgByteBudget } from './scene-validation-core.ts'
import { withDeferredTerminalProjections } from './deferred-terminal-projection.ts'
import { createDirectPaintEmission, MAX_OCCLUSION_OPERATIONS } from './direct-paint-emission.ts'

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
type Fragment = (FragmentData & { readonly kind: 'leaf'; readonly svg: string; readonly node: LeafNode; readonly conditional: boolean }) | GroupFragment
export interface DirectDrawing {
  readonly svg: string
  readonly paint: ScenePaintGeometryInspection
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
function inspectPaint(header: PaintInspectionHeader, parts: readonly Fragment[], observe: (node: LeafNode, svg: string) => boolean): ScenePaintGeometryInspection {
  const recorder = createOwnedDirectPaintRecorder(header)
  const groups: GroupFragment[] = []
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
        const bound = !fragment.conditional && observe(fragment.node, fragment.svg)
        recorder.leaf(fragment.node, key, occurrence.parentMatrix, occurrence.ancestors, occurrence.conditional || !bound, occurrence.groupOpacity, fragment.node.owner ?? occurrence.owner)
      } else {
        const bound = !fragment.conditional && observe(fragment.node, fragment.svg)
        recorder.leaf(fragment.node, key, undefined, undefined, !bound)
      }
    }
  }
  visit(parts, 'scene')
  return recorder.finish()
}

/** Emit leaves immediately and retain group handles until inspection.
 *
 * The output contract of the shared direct writer (owner decision 17). A
 * drawing written here for an enrolled family's original producer is safe and
 * well formed as written; Scene validation and the output-security walk are
 * kept only for drawings this code did not write (extensions, borrowed or
 * replaced producers, external backends and passed-through markup).
 * - Well-formed markup: every element and attribute name is a literal of the
 *   mark constructors (marks.ts) and SvgWriter (svg-writer.ts); a group's
 *   opening is checked inert by assertInertGroup when the mark is built.
 * - Escaping: SvgWriter escapes every attribute value (escapeAttr) and text is
 *   written through escapeXml; class tokens and data-* keys are checked
 *   against the writer's grammar when the mark is built.
 * - XML-legal characters: finishBackendGraphicalDrawing makes trusted
 *   producers' text carriable (xmlCarriableText) before anything reads it.
 * - No script, event handler or fetched URL: the writer has no element or
 *   attribute that can carry one; paint, fonts and options are admitted as
 *   inert CSS before drawing. The one reference it may write is the font
 *   @import in its own stylesheet, which the finish still reports.
 * - Identity and Scene shape: ids come from the family's admitted model,
 *   resources are de-duplicated by their serializers, and Scene facts come
 *   from the typed constructors that consumers read them from.
 * - Work limits and accessibility metadata stay checked: node, point, text
 *   and serialization budgets, and the control-character refusal for
 *   accTitle and accDescr, which real hostile input still reaches.
 * Evidence that would disprove it: hostile authored text in any family on
 * this writer that leaves the public output failing the full security walk,
 * the document envelope or an XML parser (renderer-security.test.ts), or any
 * output or refusal that differs from full validation on the real corpus. */
export function drawDirect(
  producer: DrawingProducer,
  context: RenderContext<PositionedDiagram>,
  family: string,
  style?: StyleSpec,
  owned = false,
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
  // its work limits are kept. A borrowed producer is still validated in full.
  const validator = createDirectSceneValidator(header, { trusted: privateGroups })
  const ownedFragments = new WeakSet<object>()
  // A fragment goes back to the producer that drew it. Built-in producers are
  // trusted; an extension or borrowed producer gets a frozen fragment so it
  // cannot change bytes or children after they were validated and inspected.
  const ownFragment = <T extends Fragment>(fragment: T): T => { if (emission.retainFragment()) ownedFragments.add(fragment); return privateGroups ? fragment : Object.freeze(fragment) }
  const leaf = (node: LeafNode): Fragment => {
    const captured = emission.leaf(node)
    const svg = validator.node(captured.node)
    return ownFragment({ kind: 'leaf', node: captured.node, svg, conditional: captured.conditional, nodeCount: 1, depth: 0,
      prepared: node.kind === 'document' ? !/<\s*text/i.test(svg)
        : node.kind !== 'text' || node.measurement === 'prepared' && node.block !== undefined })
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
        ? groupSvg(shell, children, indents, characters) : undefined
      if (!svg) {
        const fragments = [shell.open]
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
  const backdrop = pageRectFor(document, { seed: 0, ...(style ? { style } : {}) })
  const svg = hasChunks ? composeSvg(parts, backdrop)
    : parts.map((part, index) => index === 0 && backdrop ? `${part.svg}\n${backdrop}` : part.svg).join('\n')
  assertFinalSvgByteBudget(svg, 'direct drawing output')
  // The document shell was already emitted. Late aliases cannot rewrite the
  // palette or viewport used by inspection and by later public certification.
  const capturedHeader = emittedHeader ?? { ...header, colors: { bg: 'none', fg: 'none' } }
  const finalHeader = emission.snapshot({ family: document.family, width: document.width, height: document.height, colors: document.colors, transparent: document.transparent })
  const paintHeader = { ...capturedHeader, family: finalHeader?.family ?? family }
  if (!finalHeader || !emission.same({ ...finalHeader, width: Number(formatSvgNumber(finalHeader.width)), height: Number(formatSvgNumber(finalHeader.height)) }, paintHeader)) emission.uncertain()
  const paint = inspectPaint(paintHeader, parts, emission.observe)
  emission.finish(paint, paintHeader)
  return { svg, header: paintHeader, preparedText, paint, written: privateGroups }
}
