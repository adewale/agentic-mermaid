import { assertFinalSvgByteLength, SCENE_VALIDATION_LIMITS } from '../../scene/scene-validation-core.ts'
import { boundedUtf8ByteLength } from '../../shared/utf8.ts'
import { createBoundedUtf8ByteCounter } from '../../shared/utf8-counter.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { isSvgCssValueAttribute } from '../../svg-structure.ts'

export interface GraphPhaseHeader {
  readonly stage: string
  readonly characters: number
  readonly bytes: number
  readonly body: 'backend' | 'color' | 'namespace'
}

/** Earlier finishing phases differ only at actual emitted operands. Retain
 * signed lengths, never another body, and count the common body once during
 * the final document's existing join. Whole attribute delimiters make these
 * deltas additive even when ordinary body chunks split a surrogate pair. */
export function createGraphPhaseBytes(resolveColor: (value: string) => string) {
  const limit = SCENE_VALIDATION_LIMITS.maxFinalSvgBytes
  const length = (value: string): number => boundedUtf8ByteLength(value, Number.MAX_SAFE_INTEGER)
  const deltas = { backend: { characters: 0, bytes: 0 }, color: { characters: 0, bytes: 0 }, namespace: { characters: 0, bytes: 0 } }
  let headers: readonly GraphPhaseHeader[] = [], finalHeader: readonly string[] = []
  let counter: ReturnType<typeof createBoundedUtf8ByteCounter> | undefined
  const change = (raw: string, color: string, namespace: string, final: string): void => {
    if (raw === final && color === final && namespace === final) return
    const finalBytes = length(final)
    for (const [kind, value] of [['backend', raw], ['color', color], ['namespace', namespace]] as const) {
      if (value === final) continue
      deltas[kind].characters += value.length - final.length
      deltas[kind].bytes += length(value) - finalBytes
    }
  }
  return {
    change,
    /** Values are the actual encoded operands. Every delta includes the real
     * quote boundaries; no high/low surrogate can pair outside an operand. */
    attribute(name: string, raw: string, final: string, namespaced = raw, resolvedColor?: string): void {
      const color = resolvedColor ?? (isSvgCssValueAttribute(name) ? resolveColor(raw) : xmlCarriableText(raw))
      change(` ${name}="${raw}"`, ` ${name}="${color}"`, ` ${name}="${namespaced === raw ? color : namespaced}"`, ` ${name}="${final}"`)
    },
    headers(value: readonly GraphPhaseHeader[]): void { headers = value },
    start(characters: number, root: string, accessibility: string, style: string): ((part: string) => void) | undefined {
      finalHeader = [root, accessibility, '\n', style]
      const bodyCharacters = characters - finalHeader.reduce((sum, part) => sum + part.length, 0)
      // Prove every earlier phase, not merely the shorter formatted output.
      if (characters * 3 <= limit && headers.every(header => (bodyCharacters + deltas[header.body].characters + header.characters) * 3 <= limit)) return undefined
      // Deltas may be negative, so truncating this common count at the limit
      // could hide an earlier/later phase that is actually within its budget.
      counter = createBoundedUtf8ByteCounter(Number.MAX_SAFE_INTEGER)
      return counter.append
    },
    assert(): void {
      if (!counter) return
      const total = counter.finish(), body = total - finalHeader.reduce((sum, part) => sum + length(part), 0)
      for (const header of headers) {
        assertFinalSvgByteLength(body + deltas[header.body].bytes + header.bytes, header.stage)
      }
      assertFinalSvgByteLength(total, 'style-scoped SVG output')
    },
  }
}

export type GraphPhaseBytes = ReturnType<typeof createGraphPhaseBytes>
