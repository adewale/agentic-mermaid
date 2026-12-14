import type { TerminalInputModel } from './terminal-model.ts'
import type { AsciiContext } from '../agent/families.ts'
import type { TerminalDocument, TerminalSerializeOptions } from './terminal-document.ts'

/** Direct geometry and its encoding policy travel together, before encoding. */
export interface TerminalArtifact {
  readonly document: TerminalDocument
  readonly serialization: Readonly<TerminalSerializeOptions>
}

export function terminalArtifact(document: TerminalDocument, serialization: TerminalSerializeOptions = {}): TerminalArtifact {
  return Object.freeze({ document, serialization: Object.freeze({ ...serialization }) })
}

export function serializeTerminalArtifact(artifact: TerminalArtifact): string {
  return artifact.document.serialize(artifact.serialization)
}

const directDrawing = Symbol('direct terminal renderer')
type DirectRenderer = ((context: AsciiContext) => string) & {
  readonly [directDrawing]?: (context: AsciiContext, model?: TerminalInputModel) => TerminalArtifact
}

/** Preserve the string hook contract for callers and extensions. The common
 * direct path calls the paired drawing function directly and encodes once.
 * A wrapper that returns only a string intentionally has no geometry claim. */
export function directTerminalRenderer(draw: (context: AsciiContext, model?: TerminalInputModel) => TerminalArtifact): (context: AsciiContext) => string {
  const renderer: DirectRenderer = context => serializeTerminalArtifact(draw(context))
  Object.defineProperty(renderer, directDrawing, { value: draw })
  return Object.freeze(renderer)
}

export function directTerminalArtifact(renderer: (context: AsciiContext) => string, context: AsciiContext, model?: TerminalInputModel): TerminalArtifact | undefined {
  return (renderer as DirectRenderer)[directDrawing]?.(context, model)
}
