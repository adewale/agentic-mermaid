import { describe, expect, test } from 'bun:test'
import { SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'

const names = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
const fan = (n: number, id = ''): string => `flowchart TD\n${names(`a${id}`, n).join(' & ')} --> ${names(`b${id}`, n).join(' & ')}`
// Points grow with the links while every link keeps its own route: a star's
// links never cross, so its drawing costs no more than its size.
const star = (n: number): string => `flowchart TD\na --> ${names('b', n).join(' & ')}`

// Each limit in the Scene's own table, with a source on either side of it, or
// the reason no source reaches it. Every surface accepts `under` and refuses
// `over` as the SVG does, naming the same limit, but for the surfaces
// `otherwise` names: a hand-drawn SVG is larger, so it meets the final SVG
// limit first, and the byte budgets of the default SVG's own drawing are not
// charged to a Scene. `under` leaves PNG out, since drawings this large end at
// its raster budget.
//
// A render at a large limit takes a second or more. Where `divided` is given,
// only the SVG is drawn at true size, which holds the number itself; every
// surface is then asked with that one limit divided by a hundred, on smaller
// sources, where one that kept its own copy of the limit would accept `over`.
// The limits run one at a time, since running them beside each other starves
// the suite's timed tests.
const DIVISOR = 100
const lines = (characters: number, letter = '&'): string => Array.from({ length: Math.ceil(characters / 1000) }, (_, line) => letter.repeat(Math.min(1000, characters - line * 1000))).join('<br/>')
const nested = (depth: number): string => `flowchart LR\n${names('subgraph s', depth).join('\n')}\nA\n${'end\n'.repeat(depth)}`
const captioned = (lines: number, links = 12): string => ['flowchart LR', ...names('n', links).map((id, at) => `${id} -->|"${`${'界'.repeat(500)}<br/>`.repeat(lines)}"| n${at + 1}`)].join('\n')
const labelled = (characters: number, letter?: string): string => `flowchart LR\nA["${lines(characters, letter)}"] --> B`
const linked = (characters: number): string => `flowchart LR\nA -->|"${lines(characters)}"| B`
/** What a refusal's message says of the limit it met. */
const REFUSALS = ['scene points', 'scene text bytes', 'scene serialized bytes', 'oversized SVG serialization', 'final SVG limit', 'must not exceed', 'graph nesting', 'normalized source'] as const
type Answer = 'accepted' | typeof REFUSALS[number]
type Answers = Readonly<Record<string, Answer>>
interface Sources { under: string; over: string }
const AT_LIMIT: Record<keyof typeof SCENE_VALIDATION_LIMITS, Sources & { divided?: Sources; refusal: Answer; otherwise?: { under?: Answers; over?: Answers } } | { unreachable: string }> = {
  maxPoints: { under: star(3845), over: star(3846), divided: { under: star(37), over: star(38) }, refusal: 'scene points' },
  // A caption counts twice: as its own text and as its connector's label.
  maxTextBytes: { under: captioned(52), over: captioned(58), divided: { under: captioned(1, 6), over: captioned(1, 7) }, refusal: 'scene text bytes',
    otherwise: { over: { 'strict safety': 'accepted', sketch: 'accepted' } } },
  // A label is written twice, so its node's group passes the limit on one
  // serialization before any single mark does.
  maxSerializationBytesPerNode: { under: labelled(485_000), over: labelled(500_000), divided: { under: labelled(4850), over: labelled(5000) }, refusal: 'oversized SVG serialization' },
  // At true size the final SVG limit refuses first between these two.
  maxAggregateSerializationBytes: { under: fan(24, 'x'.repeat(2000)), over: fan(24, 'x'.repeat(5000)), divided: { under: fan(4, 'x'.repeat(1000)), over: fan(4, 'x'.repeat(2000)) }, refusal: 'scene serialized bytes',
    otherwise: { over: { 'strict safety': 'accepted', sketch: 'accepted' } } },
  maxFinalSvgBytes: { under: linked(390_000), over: linked(400_000), divided: { under: linked(3700), over: linked(3900) }, refusal: 'final SVG limit',
    otherwise: { under: { sketch: 'final SVG limit' } } },
  maxExtent: { under: `flowchart LR\nA["${'M'.repeat(80_000)}"]`, over: `flowchart LR\nA["${'M'.repeat(90_000)}"]`,
    divided: { under: `flowchart LR\nA["${'M'.repeat(800)}"]`, over: `flowchart LR\nA["${'M'.repeat(900)}"]` }, refusal: 'must not exceed' },
  // Drawn groups nest as deep as the source does, whose own limit is the same.
  maxDepth: { under: nested(64), over: nested(65), refusal: 'graph nesting' },
  // The source limit counts a label's text twice, so it refuses first. Path
  // data has this limit too: basalt-writer.test.ts gives one route 19,995 points.
  maxTextLength: { under: labelled(10_000, 'x'), over: labelled(1_000_001, 'x'), refusal: 'normalized source' },
  maxNodes: { unreachable: 'the source limits of 5,000 nodes and 5,000 edges draw fewer marks, and a State note, which they do not count, costs more points than marks' },
}

const ROOT = `${import.meta.dir}/../..`

/** What each surface answers to a limit's two sources, in a process of its
 * own: the unit run's Scene cross-checks would replace the direct drawing, and a changed limit must not reach other tests. */
async function answers({ under, over }: Sources, svgOnly: boolean, divide?: string, assertions = '0'): Promise<Record<'scene' | 'basalt' | 'under', Record<string, string>>> {
  const child = Bun.spawn([process.execPath, '-e', `
    const { divide, divisor, svgOnly, under, over } = JSON.parse(await Bun.stdin.text())
    if (divide) {
      const { openSceneLimits } = await import('./src/__tests__/helpers/open-scene-limits.ts')
      const limits = await openSceneLimits()
      limits[divide] = limits[divide] / divisor
    }
    const { renderMermaidSVG, renderResolvedScene } = await import('./src/index.ts')
    const { layoutMermaid, parseRegisteredMermaid, renderMermaidPNG, verifyMermaid } = await import('./src/agent/index.ts')
    const { renderAndVerifyMermaid } = await import('./src/agent/verify.ts')
    const { runSourceTool } = await import('./src/mcp/source-tools.ts')
    const { withSceneDrawing } = await import('./src/__tests__/helpers/scene-drawing.ts')
    const surfaces = svgOnly ? { svg: source => renderMermaidSVG(source) } : {
      svg: source => renderMermaidSVG(source),
      layout: source => { const parsed = parseRegisteredMermaid(source); if (!parsed.ok) throw new Error(parsed.error[0].message); layoutMermaid(parsed.value) },
      'strict security': source => renderMermaidSVG(source, { security: 'strict' }),
      'strict safety': source => renderMermaidSVG(source, { layoutSafety: 'strict' }),
      sketch: source => renderMermaidSVG(source, { style: 'hand-drawn' }),
      png: source => renderMermaidPNG(source),
      scene: source => renderResolvedScene(source),
      verify: source => { const { ok, warnings } = verifyMermaid(source), failed = warnings.find(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR'); if (failed || !ok) throw new Error(failed?.reason ?? 'not ok') },
      both: source => renderAndVerifyMermaid(source).svg,
      // An agent's step: what verify keeps answers the call that follows it.
      'verify, svg': source => { verifyMermaid(source); return renderMermaidSVG(source) },
      'verify, layout': source => { verifyMermaid(source); return surfaces.layout(source) },
      preview: source => { const result = runSourceTool('preview', { source }); if (!result.ok) throw new Error(JSON.stringify(result)) },
    }
    const answer = (surface, source) => {
      try { surfaces[surface](source); return 'accepted' } catch (error) {
        // Refused only after the whole drawing passed every limit.
        if (error.code === 'PAINT_LAYOUT_CERTIFICATION_FAILED') return 'accepted'
        // Each writer words the final SVG limit its own way.
        return error.message.includes('final SVG limit') ? 'final SVG limit' : error.message
      }
    }
    const every = source => Object.fromEntries(Object.keys(surfaces).map(surface => [surface, answer(surface, source)]))
    const scene = withSceneDrawing(() => every(over)), basalt = every(over)
    delete surfaces.png
    console.log(JSON.stringify({ scene, basalt, under: every(under) }))
  `], { cwd: ROOT, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: assertions }, stdin: Buffer.from(JSON.stringify({ divide, divisor: DIVISOR, svgOnly, under, over })), stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (await child.exited !== 0) throw new Error(stderr)
  return JSON.parse(stdout)
}

/** Each surface's answer, named by the limit it met. */
const named = (messages: Record<string, string>) => Object.fromEntries(Object.entries(messages).map(([surface, message]) => [surface, REFUSALS.find(refusal => message.includes(refusal)) ?? message]))

describe('every surface gives the expected answer with both drawings at each Scene work limit', () => {
  test.each(Object.keys(SCENE_VALIDATION_LIMITS) as (keyof typeof SCENE_VALIDATION_LIMITS)[])('%s', async limit => {
    const sources = AT_LIMIT[limit]
    if (!sources) throw new Error(`${limit} needs a source on either side of it, or the reason none reaches it`)
    if ('unreachable' in sources) return
    const every = (answer: Answer, otherwise?: Answers) => Object.fromEntries(['svg', 'layout', 'strict security', 'strict safety', 'sketch', 'scene', 'verify', 'both', 'verify, svg', 'verify, layout', 'preview']
      .map(surface => [surface, otherwise?.[surface] ?? answer]))
    const { divided, refusal, otherwise } = sources

    if (divided) {
      const svg = await answers(sources, true)
      expect(svg.basalt).toEqual(svg.scene)
      expect([named(svg.under), named(svg.basalt)]).toEqual([{ svg: 'accepted' }, { svg: refusal }])
    }
    const all = await answers(divided ?? sources, false, divided && limit)
    expect(all.basalt).toEqual(all.scene)
    expect(named(all.basalt)).toEqual({ ...every(refusal, otherwise?.over), png: refusal })
    expect(named(all.under)).toEqual(every('accepted', otherwise?.under))
  }, 120_000)
})

// Under the unit run's assertions switch, verify's drawing is a Scene, which
// the byte budgets Basalt's writer charges the SVG do not charge, so verify
// keeps nothing and the calls after it answer as uncached ones (review R61-2).
test.each(['maxTextBytes', 'maxAggregateSerializationBytes'] as const)('under the assertions switch, the SVG and layout JSON after verify answer as uncached ones at %s', async limit => {
  const { divided, refusal } = AT_LIMIT[limit] as { divided: Sources; refusal: Answer }
  const all = await answers(divided, false, limit, '1')
  for (const drawing of [named(all.scene), named(all.basalt)]) {
    expect({ svg: drawing['verify, svg'], layout: drawing['verify, layout'] }).toEqual({ svg: drawing.svg, layout: drawing.layout })
  }
  // Basalt's writer refuses the source, so a kept answer would differ.
  expect(named(all.basalt).svg).toBe(refusal)
}, 120_000)
