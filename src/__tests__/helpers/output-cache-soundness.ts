// The output-cache soundness property (property-output-cache-soundness.test.ts),
// shared by the test's own process and a process of its own without the Scene
// cross-checks: run as a script, it takes fast-check's parameters as JSON.
import fc from 'fast-check'
import { renderMermaidASCII, renderMermaidSVG } from '../../index.ts'
import { BUILTIN_FAMILY_METADATA } from '../../agent/families.ts'
import { layoutMermaidWithReceipt, verifyMermaid } from '../../agent/core.ts'
import { withPerformanceExperiments } from '../../experimental-performance.ts'
import type { RenderOptions } from '../../types.ts'

const examples = BUILTIN_FAMILY_METADATA.flatMap(family => family.example ? [{ id: family.id, source: family.example }] : [])

const variant = fc.record({
  output: fc.constantFrom('svg', 'ascii', 'layout', 'verify'),
  style: fc.constantFrom(undefined, 'crisp', 'hand-drawn', 'watercolor'),
  padding: fc.constantFrom(undefined, 12, 48),
  nodeSpacing: fc.constantFrom(undefined, 70),
  layerSpacing: fc.constantFrom(undefined, 90),
  wrappingWidth: fc.constantFrom(undefined, 80),
  font: fc.constantFrom(undefined, 'Georgia'),
  quality: fc.constantFrom(undefined, 'balanced' as const),
  frontmatter: fc.constantFrom('', 'theme: dark', 'flowchart:\n    nodeSpacing: 90\n    rankSpacing: 90', 'look: handDrawn'),
})
type Variant = typeof variant extends fc.Arbitrary<infer T> ? T : never
type Axis = keyof Variant
const AXES = ['output', 'style', 'padding', 'nodeSpacing', 'layerSpacing', 'wrappingWidth', 'font', 'quality', 'frontmatter'] as const satisfies readonly Axis[]
const OPTION_AXES = AXES.filter(axis => axis !== 'output')

// A forgotten key term only collides when two requests differ in that term
// alone, and only in the order that lets one fill the entry the other reads.
// Each change therefore alters one axis of the first request and returns to
// it. Verify keeps the SVG and layout JSON it finished for the requests that
// follow it, so the sequence ends with verify of the first request's options
// and an SVG or layout JSON whose options differ from them in one axis.
const requests = fc.tuple(variant, fc.array(fc.tuple(fc.constantFrom(...AXES), variant), { minLength: 1, maxLength: 3 }),
  fc.tuple(fc.constantFrom(...OPTION_AXES), variant, fc.constantFrom('svg' as const, 'layout' as const)))
  .map(([first, changes, [axis, other, output]]) => [first, ...changes.flatMap(([changed, value]) => [{ ...first, [changed]: value[changed] } as Variant, first]),
    { ...first, output: 'verify' } as Variant, { ...first, [axis]: other[axis], output } as Variant])

function request(source: string, value: Variant): { text: string; options: RenderOptions } {
  const options: RenderOptions = {}
  if (value.style) options.style = value.style
  if (value.padding !== undefined) options.padding = value.padding
  if (value.nodeSpacing !== undefined) options.nodeSpacing = value.nodeSpacing
  if (value.layerSpacing !== undefined) options.layerSpacing = value.layerSpacing
  if (value.wrappingWidth !== undefined) options.wrappingWidth = value.wrappingWidth
  if (value.font) options.font = value.font
  if (value.quality) options.graphLayout = { quality: value.quality }
  // Examples carry no frontmatter of their own; a config block is prepended.
  const text = value.frontmatter && !source.startsWith('---') ? `---\nconfig:\n  ${value.frontmatter}\n---\n${source}` : source
  return { text, options }
}

/** Every cached answer in a generated request sequence equals the uncached
 * answer to the same request; throws fast-check's counterexample if not. */
export function assertOutputCacheSoundness(parameters: Pick<fc.Parameters<unknown>, 'seed' | 'numRuns' | 'path' | 'endOnFailure'>): void {
  if (examples.length === 0) throw new Error('no family has an example')
  // Each case's sources carry a line of their own, so no case reads what an
  // earlier one (or an earlier shrink) left in the cache: a counterexample
  // fails on its own and replays.
  let cases = 0
  fc.assert(fc.property(fc.constantFrom(...examples), requests, (example, sequence) => {
    const nonce = `\n%% case ${++cases}`
    for (const value of sequence) {
      const { text: authored, options } = request(example.source, value), text = authored + nonce
      const outcome = (cache: boolean) => {
        try {
          return withPerformanceExperiments(cache ? ['text-spans', 'output-cache'] : ['text-spans'],
            () => value.output === 'ascii' ? renderMermaidASCII(text, options)
              : value.output === 'layout' ? JSON.stringify(layoutMermaidWithReceipt(text, options).layout)
                : value.output === 'verify' ? JSON.stringify(verifyMermaid(text, { renderOptions: options })) : renderMermaidSVG(text, options))
        } catch (error) {
          return `error: ${error instanceof Error ? error.message : String(error)}`
        }
      }
      const uncached = outcome(false), cached = outcome(true)
      if (cached !== uncached) throw new Error(`${example.id} ${JSON.stringify(value)}: the cached answer differs from the uncached one`)
    }
  }), parameters)
}

if (import.meta.main) assertOutputCacheSoundness(JSON.parse(process.argv[2] ?? '{}'))
