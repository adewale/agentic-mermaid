import { describe, expect, test } from 'bun:test'
import { SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'

const names = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
const fan = (n: number, id = ''): string => `flowchart TD\n${names(`a${id}`, n).join(' & ')} --> ${names(`b${id}`, n).join(' & ')}`

// Each limit in the Scene's own table, with a source on either side of it, or
// the reason no source reaches it. Every surface accepts `under` and refuses
// `over` as the SVG does, but for the surfaces `otherwise` names: a hand-drawn
// SVG is larger, so it meets the final SVG limit first, and the byte budgets
// of the default SVG's own drawing are not charged to a Scene. `under` leaves
// PNG out, since drawings this large end at its raster budget. The limits run
// one at a time: each render takes a second or more, and running them beside
// each other starves the suite's timed tests.
const lines = (characters: number): string => Array.from({ length: Math.ceil(characters / 1000) }, (_, line) => '&'.repeat(Math.min(1000, characters - line * 1000))).join('<br/>')
const nested = (depth: number): string => `flowchart LR\n${names('subgraph s', depth).join('\n')}\nA\n${'end\n'.repeat(depth)}`
const captioned = (lines: number): string => ['flowchart LR', ...names('n', 12).map((id, at) => `${id} -->|"${`${'界'.repeat(500)}<br/>`.repeat(lines)}"| n${at + 1}`)].join('\n')
type Answer = 'accepted' | 'DIAGRAM_WORK_LIMIT' | 'Scene validation failed' | 'final SVG limit'
type Answers = Readonly<Record<string, Answer>>
const AT_LIMIT: Record<keyof typeof SCENE_VALIDATION_LIMITS, { under: string; over: string; refusal: Answer; otherwise?: { under?: Answers; over?: Answers } } | { unreachable: string }> = {
  maxPoints: { under: fan(57), over: fan(58), refusal: 'DIAGRAM_WORK_LIMIT' },
  // A caption counts twice: as its own text and as its connector's label.
  maxTextBytes: { under: captioned(52), over: captioned(58), refusal: 'DIAGRAM_WORK_LIMIT',
    otherwise: { over: { 'strict safety': 'accepted', sketch: 'accepted', verify: 'accepted', both: 'accepted' } } },
  // A label is written twice, so its node's group passes the limit on one
  // serialization before any single mark does.
  maxSerializationBytesPerNode: { under: `flowchart LR\nA["${lines(485_000)}"] --> B`, over: `flowchart LR\nA["${lines(500_000)}"] --> B`, refusal: 'Scene validation failed' },
  // Between these two sizes the final SVG limit refuses first.
  maxAggregateSerializationBytes: { under: fan(24, 'x'.repeat(2000)), over: fan(24, 'x'.repeat(5000)), refusal: 'DIAGRAM_WORK_LIMIT',
    otherwise: { under: { sketch: 'final SVG limit' }, over: { 'strict safety': 'final SVG limit', sketch: 'final SVG limit', verify: 'final SVG limit', both: 'final SVG limit' } } },
  maxFinalSvgBytes: { under: `flowchart LR\nA -->|"${lines(390_000)}"| B`, over: `flowchart LR\nA -->|"${lines(400_000)}"| B`, refusal: 'final SVG limit',
    otherwise: { under: { sketch: 'final SVG limit' } } },
  maxExtent: { under: `flowchart LR\nA["${'M'.repeat(80_000)}"]`, over: `flowchart LR\nA["${'M'.repeat(90_000)}"]`, refusal: 'Scene validation failed' },
  // Drawn groups nest as deep as the source does, whose own limit is the same.
  maxDepth: { under: nested(64), over: nested(65), refusal: 'DIAGRAM_WORK_LIMIT' },
  // The source limit counts a label's text twice, so it refuses first. Path
  // data has this limit too: basalt-writer.test.ts gives one route 19,995 points.
  maxTextLength: { under: `flowchart LR\nA["${lines(10_000)}"]`, over: `flowchart LR\nA["${lines(1_000_001)}"]`, refusal: 'DIAGRAM_WORK_LIMIT' },
  maxNodes: { unreachable: 'the source limits of 5,000 nodes and 5,000 edges draw fewer marks, and a State note, which they do not count, costs more points than marks' },
}

describe('every surface gives the expected answer on both pipelines at each Scene work limit', () => {
  test.each(Object.keys(SCENE_VALIDATION_LIMITS) as (keyof typeof SCENE_VALIDATION_LIMITS)[])('%s', async limit => {
    const sources = AT_LIMIT[limit]
    if (!sources) throw new Error(`${limit} needs a source on either side of it, or the reason none reaches it`)
    if ('unreachable' in sources) return
    // The unit run's Scene cross-checks replace the current pipeline's direct
    // drawing, so a child process renders without them.
    const child = Bun.spawn([process.execPath, '-e', `
      const { renderMermaidSVG, renderResolvedScene } = await import('./src/index.ts')
      const { layoutMermaid, parseRegisteredMermaid, renderMermaidPNG, verifyMermaid } = await import('./src/agent/index.ts')
      const { renderAndVerifyMermaid } = await import('./src/agent/verify.ts')
      const { selectBasaltGraphKit } = await import('./src/render-options-snapshot.ts')
      const surfaces = {
        svg: source => renderMermaidSVG(source),
        layout: source => { const parsed = parseRegisteredMermaid(source); if (!parsed.ok) throw new Error(parsed.error[0].message); layoutMermaid(parsed.value) },
        'strict security': source => renderMermaidSVG(source, { security: 'strict' }),
        'strict safety': source => renderMermaidSVG(source, { layoutSafety: 'strict' }),
        sketch: source => renderMermaidSVG(source, { style: 'hand-drawn' }),
        png: source => renderMermaidPNG(source),
        scene: source => renderResolvedScene(source),
        verify: source => { const { ok, warnings } = verifyMermaid(source), failed = warnings.find(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR'); if (failed || !ok) throw new Error(failed?.reason ?? 'not ok') },
        both: source => renderAndVerifyMermaid(source).svg,
      }
      const { under, over } = JSON.parse(await Bun.stdin.text())
      const answer = (surface, source) => {
        try { surfaces[surface](source); return 'accepted' } catch (error) {
          // Refused only after the whole drawing passed every limit.
          if (error.code === 'PAINT_LAYOUT_CERTIFICATION_FAILED') return 'accepted'
          // Each writer words the final SVG limit its own way.
          return error.message.includes('final SVG limit') ? 'final SVG limit' : error.message
        }
      }
      const every = source => Object.fromEntries(Object.keys(surfaces).map(surface => [surface, answer(surface, source)]))
      selectBasaltGraphKit('current')
      const current = every(over)
      selectBasaltGraphKit('flowchart-state')
      const basalt = every(over)
      delete surfaces.png
      console.log(JSON.stringify({ current, basalt, under: every(under) }))
    `], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdin: Buffer.from(JSON.stringify({ under: sources.under, over: sources.over })), stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    if (await child.exited !== 0) throw new Error(stderr)
    const answers = JSON.parse(stdout) as Record<'current' | 'basalt' | 'under', Record<string, string>>
    expect(answers.basalt).toEqual(answers.current)
    const code = (message: string) => /^(DIAGRAM_WORK_LIMIT|Scene validation failed): /.exec(message)?.[1] ?? message
    const codes = (messages: Record<string, string>) => Object.fromEntries(Object.entries(messages).map(([surface, message]) => [surface, code(message)]))
    const surfaces = ['svg', 'layout', 'strict security', 'strict safety', 'sketch', 'scene', 'verify', 'both']
    const every = (answer: Answer, otherwise?: Answers) => Object.fromEntries(surfaces.map(surface => [surface, otherwise?.[surface] ?? answer]))
    expect(codes(answers.basalt)).toEqual({ ...every(sources.refusal, sources.otherwise?.over), png: sources.refusal })
    expect(codes(answers.under)).toEqual(every('accepted', sources.otherwise?.under))
  }, 240_000)
})
