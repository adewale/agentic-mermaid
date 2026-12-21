import { escapeAttr } from '../../multiline-utils.ts'
import { pageRectFor, type StyleBackendContext } from '../../scene/backend.ts'
import { indentLines } from '../../scene/serialization.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { writeCommonHeader } from './common-header.ts'
import { isRecordedPacketDocument, type PacketDocument } from './packet-recorder.ts'
import { writeLeaves, type WrittenLeaves } from './leaves.ts'

export interface WrittenPacketDocument {
  readonly svg: string
  readonly leaves: WrittenLeaves
  readonly header: Readonly<{ width: number; height: number; transparent: boolean }>
  readonly pageBackdrop?: Readonly<{ width: number; height: number; fill: 'var(--bg)' }>
  readonly limitations: readonly string[]
}

/** Complete packet BACKEND bytes, before graphical finishing. The shell and
 * field spans are source-owned typed recipes, never opaque SVG/CSS operands.
 * This does not supply public routing, a final SVG security verdict or glyph
 * certification; its separate leaf observations keep their existing limits.
 */
export function writePacketDocument(document: PacketDocument, context: Pick<StyleBackendContext, 'style'> = {}): WrittenPacketDocument {
  if (!isRecordedPacketDocument(document)) throw new TypeError('Packet writer requires a recorded document')
  const leaves = writeLeaves(document.list), recipe = document.header
  const chunks: string[] = [writeCommonHeader(recipe)]
  const backdrop = pageRectFor(recipe, { seed: 0, ...context })
  if (backdrop) chunks.push(backdrop)
  for (const part of document.parts) {
    if (part.kind === 'leaf') { chunks.push(leaves.leaves[part.index]!); continue }
    const group = document.groups[part.index]!, owner = document.list.identities[group.owner]!
    const open = `<g data-id="${escapeAttr(owner.id)}" data-field-id="${escapeAttr(group.fieldId)}" data-start="${group.start}" data-end="${group.end}" data-field-label="${escapeAttr(group.label)}" data-role="node">`
    chunks.push(open + '\n' + leaves.leaves.slice(group.first, group.first + group.count).map(leaf => indentLines(leaf, 2)).join('\n') + '\n</g>')
  }
  chunks.push('</svg>')
  const width = Number(formatSvgNumber(recipe.width)), height = Number(formatSvgNumber(recipe.height))
  return Object.freeze({
    svg: chunks.join('\n'), leaves,
    header: Object.freeze({ width, height, transparent: recipe.transparent }),
    ...(backdrop ? { pageBackdrop: Object.freeze({ width, height, fill: 'var(--bg)' as const }) } : {}),
    limitations: Object.freeze(['Backend boundary only: final color resolution, accessibility injection, resource namespaces, viewport repairs, CSS scoping, compaction and output-security policy are not implemented here.', 'No complete glyph/paint certification: prepared text observations retain actual emitted root/line/fragment attributes, not an independent ink proof.', 'Optional font imports are the existing source-owned theme recipe, not a strict/offline output-security guarantee.']),
  })
}
