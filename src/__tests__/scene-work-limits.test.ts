import { describe, expect, test } from 'bun:test'
import { SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'

const names = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
const fan = (n: number, id = ''): string => `flowchart TD\n${names(`a${id}`, n).join(' & ')} --> ${names(`b${id}`, n).join(' & ')}`

// Each limit in the Scene's own table, with a source on either side of it, or
// the reason no source reaches it. Surfaces have only ever disagreed past a
// limit, so every one is compared there. On the near side the SVG is compared
// between the pipelines and the default also lays out; PNG would prove nothing
// there, since drawings this large end at its raster budget.
const lines = (characters: number): string => Array.from({ length: Math.ceil(characters / 1000) }, (_, line) => '&'.repeat(Math.min(1000, characters - line * 1000))).join('<br/>')
const nested = (depth: number): string => `flowchart LR\n${names('subgraph s', depth).join('\n')}\nA\n${'end\n'.repeat(depth)}`
const captioned = (lines: number): string => ['flowchart LR', ...names('n', 12).map((id, at) => `${id} -->|"${`${'界'.repeat(500)}<br/>`.repeat(lines)}"| n${at + 1}`)].join('\n')
const AT_LIMIT: Record<keyof typeof SCENE_VALIDATION_LIMITS, { under: string; over: string } | { unreachable: string }> = {
  maxPoints: { under: fan(57), over: fan(58) },
  // A caption counts twice: as its own text and as its connector's label.
  maxTextBytes: { under: captioned(52), over: captioned(58) },
  // A label is written twice, so its node's group passes the limit on one
  // serialization before any single mark does.
  maxSerializationBytesPerNode: { under: `flowchart LR\nA["${lines(485_000)}"] --> B`, over: `flowchart LR\nA["${lines(500_000)}"] --> B` },
  // Between these two sizes the final SVG limit refuses first.
  maxAggregateSerializationBytes: { under: fan(24, 'x'.repeat(2000)), over: fan(24, 'x'.repeat(5000)) },
  maxFinalSvgBytes: { under: `flowchart LR\nA -->|"${lines(390_000)}"| B`, over: `flowchart LR\nA -->|"${lines(400_000)}"| B` },
  maxExtent: { under: `flowchart LR\nA["${'M'.repeat(80_000)}"]`, over: `flowchart LR\nA["${'M'.repeat(90_000)}"]` },
  // Drawn groups nest as deep as the source does, whose own limit is the same.
  maxDepth: { under: nested(64), over: nested(65) },
  // The source limit counts a label's text twice, so it refuses first. Path
  // data has this limit too: basalt-writer.test.ts gives one route 19,995 points.
  maxTextLength: { under: `flowchart LR\nA["${lines(10_000)}"]`, over: `flowchart LR\nA["${lines(1_000_001)}"]` },
  maxNodes: { unreachable: 'the source limits of 5,000 nodes and 5,000 edges draw fewer marks, and a State note, which they do not count, costs more points than marks' },
}

describe('every surface answers alike on both pipelines at each Scene work limit', () => {
  test.concurrent.each(Object.keys(SCENE_VALIDATION_LIMITS) as (keyof typeof SCENE_VALIDATION_LIMITS)[])('%s', async limit => {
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
        verify: source => { const { ok, warnings } = verifyMermaid(source), failed = warnings.find(warning => warning.code === 'RENDER_FAILED'); if (failed || !ok) throw new Error(failed?.reason ?? 'not ok') },
        both: source => renderAndVerifyMermaid(source).svg,
      }
      const { under, over } = JSON.parse(await Bun.stdin.text())
      const answer = (surface, source) => {
        try { surfaces[surface](source); return 'accepted' } catch (error) {
          // The final SVG limit is an untyped error, worded by each writer.
          return error instanceof RangeError && !error.code ? 'RangeError' : (error.code ?? '') + ' ' + error.message
        }
      }
      const answers = {}
      for (const pipeline of ['current', 'flowchart-state']) {
        selectBasaltGraphKit(pipeline)
        answers[pipeline] = {
          under: answer('svg', under),
          over: Object.fromEntries(Object.keys(surfaces).map(surface => [surface, answer(surface, over)])),
        }
      }
      console.log(JSON.stringify({ ...answers, layout: answer('layout', under) }))
    `], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdin: Buffer.from(JSON.stringify(sources)), stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    if (await child.exited !== 0) throw new Error(stderr)
    const { current, 'flowchart-state': basalt, layout } = JSON.parse(stdout)
    expect(basalt).toEqual(current)
    expect([current.under, layout]).toEqual(['accepted', 'accepted'])
    expect(current.over.svg).not.toBe('accepted')
  }, 240_000)
})
