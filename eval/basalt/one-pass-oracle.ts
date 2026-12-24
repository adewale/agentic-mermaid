// One-pass writer oracle (Basalt plan decision 30). Temporary: it goes with
// the internal selector once one writer is left.
//
// Every input is drawn twice in one process, by today's writer and by the
// one-pass writer (selectBasaltGraphWriter), and the two must agree on:
//   svg      the bytes returned, or the error thrown
//   receipt  the whole receipt, work counts included
//   checker  what the paint checker was given: its header, every primitive,
//            the read record behind each (outline, bounds, paint, stroke,
//            markers, marker regions, path segments), the label boxes, the
//            emitted viewport, the gaps and the paid work
//   bound    the upper bounds on the Scene validator's charges
// Inputs: the real diagrams under the option matrix (option-matrix.ts) and
// the constructed set below. A counter shows which writer drew each input;
// an input the one-pass writer left to today's is listed, not compared.
//
//   bun eval/basalt/one-pass-oracle.ts [--quick] [--ids a,b] [--set real|constructed|limits] [--list-uncovered] [--errors] [--verbose]
//   bun eval/basalt/one-pass-oracle.ts --digest    the G1 corpus digest under each selection (output cache off)
// Exits 1 when any covered input differs.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
import type { RenderOptions } from '../../src/types.ts'

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(name)
const value = (name: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined }

await import('../../src/basalt/graph-kit.ts')
const { renderMermaidSVGWithReceipt } = await import('../../src/index.ts')
const snapshot = await import('../../src/render-options-snapshot.ts')
const certification = await import('../../src/scene/paint-certification.ts')
const limits = await import('../../src/basalt/graph/drawn-limits.ts')
const graphDocument = await import('../../src/basalt/svg/graph-document.ts')
const { paintPrimitiveReadSource, scenePrimitiveMatrix, scenePrimitiveUntransformed, scenePrimitiveTurnedOutline, unmeasuredPaintText } = await import('../../src/scene/inspection.ts')
const { directEmissionWorkOf, hasDirectEmissionOccurrence } = await import('../../src/scene/direct-paint-emission.ts')
const { realDiagrams } = await import('../quality/real-diagrams.ts')
const { OPTION_CELLS, matrixInputs } = await import('./option-matrix.ts')
const { spyOn } = await import('bun:test')

// --digest: the G1 corpus digest (ci/digest.ts) under each selection.
if (flag('--digest')) {
  const { renderMermaidSVG } = await import('../../src/index.ts')
  for (const writer of ['recorded', 'one-pass'] as const) {
    snapshot.selectBasaltGraphWriter(writer)
    const before = snapshot.basaltGraphWriterRuns['one-pass']
    let hash = 0n, renders = 0, errors = 0
    for (const pass of ['cold', 'warm']) for (const diagram of await realDiagrams()) {
      let out: string
      try { out = renderMermaidSVG(diagram.source) } catch (error) { out = `ERR ${String((error as Error).message)}`; errors++ }
      hash = BigInt.asUintN(64, hash * 1000003n ^ BigInt(Bun.hash(`${pass}|${diagram.id}|${out}`)))
      renders++
    }
    console.log(`${writer}: renders ${renders} errors ${errors} digest ${hash.toString(16)} (one-pass writer drew ${snapshot.basaltGraphWriterRuns['one-pass'] - before})`)
  }
  process.exit(0)
}

/** Keys sorted and `undefined` dropped, so two records agree when their data does. */
const canonical = (input: unknown): string => JSON.stringify(input, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item as object).filter(([, each]) => each !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item)

type Any = any
function geometry(read: Any): unknown {
  const common = { kind: read.kind, outline: read.outline(), bounds: read.bounds() }
  switch (read.kind) {
    case 'rect': return { ...common, values: [read.x(), read.y(), read.width(), read.height(), read.rx(), read.ry()] }
    case 'circle': return { ...common, values: [read.cx(), read.cy(), read.r()] }
    case 'ellipse': return { ...common, values: [read.cx(), read.cy(), read.rx(), read.ry()] }
    case 'line': return { ...common, values: [read.x1(), read.y1(), read.x2(), read.y2()] }
    case 'polygon': case 'polyline': return { ...common, points: read.points() }
    case 'compound': return { ...common, children: read.children.map(geometry) }
    case 'path': {
      const path = read.path(), segments: unknown[] = [], subpaths: unknown[] = []
      if (path.kind !== 'owned') return { ...common, path }
      let work = 0
      const complete = path.segments((segment: unknown) => { segments.push(segment); return true }, () => { work++; return true })
      const split = path.subpaths((start: unknown, joined: boolean, ring: Any) => {
        const own: unknown[] = []
        ring((segment: unknown) => { own.push(segment); return true }, () => true)
        subpaths.push({ start, joined, own }); return true
      }, () => true)
      return { ...common, signature: path.signature, moveCount: path.moveCount, pathBounds: path.bounds(), segments, complete, work, subpaths, split }
    }
  }
}
function reads(read: Any): unknown {
  if (!read) return null
  if (read.kind === 'shape') return { kind: 'shape', paint: read.paint, childPaints: read.childPaints, pieceEnvelopes: read.pieceEnvelopes, transform: read.transform, overlapGroup: read.overlapGroup, geometry: geometry(read.geometry) }
  if (read.kind === 'connector') return { kind: 'connector', lineStyle: read.lineStyle, endpoints: read.endpoints, stroke: read.stroke, markers: read.markers, transform: read.transform,
    closed: read.route.closed, geometry: geometry(read.route.geometry), hasJoins: read.hasJoins(), markerRegions: read.markerRegions() }
  return { ...read }
}
function checkerInput([header, inspection, visitLabels, options]: Any[]): string {
  const labels: unknown[] = []
  visitLabels?.((id: string, bounds: unknown, container: unknown) => { labels.push([id, bounds, container]) })
  const work = directEmissionWorkOf(inspection)
  const emitted = options?.emittedViewport, viewport = emitted && { expanded: emitted.expanded, x: emitted.viewport.x, y: emitted.viewport.y, width: emitted.viewport.width, height: emitted.viewport.height }
  return canonical({ header, labels, options: { ...options, emittedViewport: viewport }, inspection: { ...inspection, primitives: undefined },
    work: work && { operations: work.operations, exhausted: work.exhausted, uncertain: work.uncertain, workModel: work.workModel, sameHeader: work.header === header, header: work.header },
    unmeasured: unmeasuredPaintText(inspection),
    primitives: inspection.primitives.map((primitive: Any) => ({ primitive, emitted: hasDirectEmissionOccurrence(primitive), matrix: scenePrimitiveMatrix(primitive),
      untransformed: scenePrimitiveUntransformed(primitive), turned: scenePrimitiveTurnedOutline(primitive), reads: reads(paintPrimitiveReadSource(primitive)) })) })
}

let checker: string | undefined, bound: string | undefined
// Every graph-kit family is drawn: Swimlane and Agentflow use the same writer.
snapshot.selectBasaltGraphKit('kit')
const certify = certification.certifyPaintReads, withPaint = graphDocument.withWrittenGraphSvgPaint
spyOn(certification, 'certifyPaintReads').mockImplementation((...args: Any[]) => { checker = checkerInput(args); return (certify as Any)(...args) })
spyOn(graphDocument, 'withWrittenGraphSvgPaint').mockImplementation((output: Any, ...rest: Any[]) => { bound = canonical('onePass' in output ? output.bound : limits.boundDrawnGraph(output)); return (withPaint as Any)(output, ...rest) })

const FACETS = ['svg', 'receipt', 'checker', 'bound'] as const
type Facets = Record<typeof FACETS[number], string>
function draw(writer: 'recorded' | 'one-pass', source: string, options: RenderOptions): { facets: Facets; ran: boolean; recorded: boolean } {
  snapshot.selectBasaltGraphWriter(writer)
  const before = snapshot.basaltGraphWriterRuns['one-pass'], other = snapshot.basaltGraphWriterRuns.recorded
  checker = bound = undefined
  let svg: string, receipt: string
  try { const result = renderMermaidSVGWithReceipt(source, options); svg = result.svg; receipt = JSON.stringify(result.receipt) }
  catch (error) { svg = receipt = `error: ${(error as Error)?.name}: ${String((error as Error)?.message ?? error)}` }
  finally { snapshot.selectBasaltGraphWriter('recorded') }
  const ran = snapshot.basaltGraphWriterRuns['one-pass'] > before
  if (writer === 'recorded' && ran) throw new Error("the 'recorded' arm ran the one-pass writer")
  if (writer === 'one-pass' && ran && snapshot.basaltGraphWriterRuns.recorded > other) throw new Error('one arm ran both writers to completion')
  return { facets: { svg, receipt, checker: checker ?? 'none', bound: bound ?? 'none' }, ran, recorded: snapshot.basaltGraphWriterRuns.recorded > other }
}

// The constructed set (CLAUDE.md, "Shared meaning and output-specific
// geometry"): hostile text, stroke widths at the float limit, a large fan,
// concurrency regions, compound outlines, wide graphemes beside markers,
// authored ids that resemble generated ones, and nested containers with
// reciprocal and parallel edges. Each is drawn under several option sets.
const fan = (count: number) => `flowchart LR\n${Array.from({ length: count }, (_, at) => `  A --> N${at}`).join('\n')}`
const CONSTRUCTED: ReadonlyArray<readonly [string, string]> = [
  ['hostile-text', 'flowchart TD\n  A["&lt;script&gt;alert(1)&lt;/script&gt; & \'s\' ]]&gt; &lt;!-- x --&gt;"] -->|"&lt;/text&gt;&lt;g onload=x&gt;"| B["#amp;lt;#35;x26; \u0007\uFFFE end"]\n  click A "javascript:alert(1)"\n  click B "https://example.com/?a=1&b=2"'],
  ['hostile-class-style', 'flowchart LR\n  A:::a-b_c --> B\n  classDef a-b_c fill:#f9f,stroke:#f00\n  style B fill:red,stroke:rgb(0 0 255 / 50%),stroke-width:2px,stroke-dasharray:5 5'],
  ['stroke-width-largest-admitted', 'flowchart LR\n  A --> B --> C\n  style A stroke-width:1000000px\n  style B stroke-width:999999.999999\n  linkStyle 0 stroke-width:1000000px'],
  ['stroke-width-float-limit', 'flowchart LR\n  A --> B --> C\n  style A stroke-width:1e308px\n  style B stroke-width:1.7976931348623157e308\n  linkStyle 0 stroke-width:1e308px'],
  ['stroke-width-refused', 'flowchart LR\n  A --> B\n  style A stroke-width:calc(1px + 1em)'],
  ['stroke-width-negative', 'flowchart LR\n  A --> B\n  style A stroke-width:-2px'],
  ['link-stroke-width-refused', 'flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:2em,stroke:#f00'],
  ['link-styles', 'flowchart LR\n  A -->|one| B\n  A -.->|two| B\n  A ==> C\n  A ~~~ D\n  B --o C\n  C x--x D\n  D <--> A\n  linkStyle 0 stroke:#f00,stroke-width:3px\n  linkStyle 2 stroke:rebeccapurple\n  linkStyle 4 stroke:#0a0,stroke-width:1.5px'],
  ['fan-500', fan(500)],
  ['fan-60-labelled', `flowchart TD\n${Array.from({ length: 60 }, (_, at) => `  Hub -->|label ${at}| L${at}["Leaf ${at}"]`).join('\n')}`],
  ['concurrency-regions', 'stateDiagram-v2\n  [*] --> Active\n  state Active {\n    [*] --> NumLockOff\n    NumLockOff --> NumLockOn : EvNumLockPressed\n    NumLockOn --> NumLockOff : EvNumLockPressed\n    --\n    [*] --> CapsLockOff\n    CapsLockOff --> CapsLockOn : EvCapsLockPressed\n    --\n    [*] --> ScrollLockOff\n    ScrollLockOff --> ScrollLockOn : EvScrollLockPressed\n  }\n  Active --> [*]'],
  ['state-compounds', 'stateDiagram-v2\n  state fork_state <<fork>>\n  state join_state <<join>>\n  state choice <<choice>>\n  [*] --> fork_state\n  fork_state --> A\n  fork_state --> B\n  A --> join_state\n  B --> join_state\n  join_state --> choice\n  choice --> C : if n < 0\n  choice --> [*] : otherwise\n  state C {\n    [*] --> D\n    D --> [*]\n  }'],
  ['compound-outlines', 'flowchart LR\n  A[(Database)] --> B[[Subroutine]] --> C(((Double))) --> D{{Hexagon}}\n  D --> E[/Lean/] --> F[\\Alt\\] --> G[/Trap\\] --> H[\\Trap/] --> I>Flag] --> J([Stadium]) --> K((Circle))\n  L@{ shape: lin-cyl, label: "Disk" } --> M@{ shape: win-pane, label: "Pane" } --> N@{ shape: div-rect, label: "Div" } --> O@{ shape: cross-circ } --> P@{ shape: st-rect, label: "Stack" } --> Q@{ shape: tag-rect, label: "Tag" } --> R@{ shape: curv-trap, label: "Display" } --> S@{ shape: h-cyl, label: "Queue" } --> T@{ shape: fr-rect, label: "Framed" } --> U@{ shape: dbl-circ, label: "Stop" } --> V@{ shape: f-circ }'],
  ['semantic-paths', 'flowchart LR\n  A@{ shape: doc, label: "Doc" } --> B@{ shape: docs, label: "Docs" } --> C@{ shape: lin-doc, label: "Lined" } --> D@{ shape: tag-doc, label: "Tagged" } --> E@{ shape: flag, label: "Flag" }\n  E --> F@{ shape: bow-rect, label: "Bow" } --> G@{ shape: cloud, label: "Cloud" } --> H@{ shape: brace, label: "Brace" } --> I@{ shape: brace-r, label: "Right" } --> J@{ shape: braces, label: "Both" } --> K@{ shape: delay, label: "Delay" } --o L@{ shape: text, label: "Text" }\n  style B fill:#fee,stroke:#f00,stroke-width:3px,stroke-dasharray:4 2\n  style G fill:none,stroke:none'],
  ['media', 'flowchart TD\n  A@{ icon: "server", form: "square", label: "User", pos: "t", h: 60 } --> B@{ icon: "cloud", form: "circle", label: "Store" }\n  B --> C@{ img: "https://example.com/a.png?x=1&y=2", label: "Image <b>one</b>", pos: "b", w: 80, h: 50, constraint: "on" }\n  C --> D@{ icon: "no:such&icon", label: "Unknown" }\n  D --> E@{ icon: "database", form: "rounded", label: "Data" }\n  style A fill:#fee,stroke:#f00,color:#00f'],
  ['swimlane-stacked-lanes', 'swimlane-beta LR\n  subgraph ops [Operations & "<b>more</b>"]\n    a[Receive] --> b[Plan]\n    b --> a\n  end\n  subgraph legal [界面 Legal]\n    c{Review?}\n  end\n  subgraph last [Last]\n    d[(Store)]\n  end\n  a --> b --> c\n  c -->|"yes & no"| d\n  d --o a\n  c x--x b\n  classDef hot fill:#fff2cc,stroke:#d6a500,color:#111\n  class c hot\n  style legal fill:#eef,stroke:#00f,stroke-width:3px,stroke-dasharray:4 2,color:#006\n  style last fill:none'],
  ['swimlane-columns', 'swimlane-beta\n  subgraph Sales\n    lead[Qualify lead] --> quote[Prepare quote]\n  end\n  subgraph Ops\n    ship[Ship]\n  end\n  subgraph Only\n    bill[Bill]\n  end\n  quote --> ship --> bill\n  bill -.-> lead'],
  ['swimlane-one-lane', 'swimlane-beta LR\n  subgraph solo [Solo]\n    a --> a\n  end'],
  ['agentflow-nested', 'agentflow-beta TB\n  brief["Release <brief>"]@{ shape: input }\n  flow team["Content Team"]\n    flow writer["Drafting Agent"]\n      draft["Draft"]@{ shape: task }\n      lookup["search"]@{ shape: tool }\n      guide["Tone"]@{ shape: refdoc }\n      draft --> lookup\n      lookup --> draft\n      draft -.- guide\n    end\n    flow reviewer["Review"]\n      ok["Accurate?"]@{ shape: decision }\n    end\n    writer --> reviewer\n  end\n  publish["Publish"]@{ shape: action }\n  brief --> team\n  ok --> publish'],
  ['wide-graphemes-beside-markers', 'flowchart LR\n  A["界面"] -->|"👩‍👩‍👧‍👦 家族"| B["🇯🇵 日本語"]\n  B --o C["ｗｉｄｅ"]\n  C x--x D["e\u0301 a\u030a"]\n  D <-->|"مرحبا"| A'],
  ['ids-like-generated', 'flowchart TD\n  defs --> prelude --> svg-close --> diagram-title\n  node-shape --> node-label\n  subgraph group-rect["group S"]\n    group-label --> group-header\n  end\n  subgraph edge-label["nested id"]\n    A --> B\n  end\n  A A@--> B\n  B defs@--> A'],
  ['duplicate-ids-across-groups-and-nodes', 'flowchart TD\n  subgraph A\n    A1 --> A2\n  end\n  A --> B\n  subgraph B\n    B1\n  end\n  A e1@--> B1\n  e1 --> A2'],
  ['nested-reciprocal-parallel', 'flowchart TB\n  subgraph Outer["Outer"]\n    subgraph Inner["Inner"]\n      X --> Y\n      Y --> X\n      X --> Y\n      X -->|again| Y\n    end\n    Inner --> Z\n    Z --> Inner\n    Z --> X\n  end\n  W --> Outer\n  Outer --> W\n  W --> W'],
  ['titled-styled-groups', '---\ntitle: A titled drawing\n---\nflowchart LR\n  subgraph G1["Filled"]\n    A --> B\n  end\n  subgraph G2["Stroked"]\n    C --> D\n  end\n  subgraph G3["Both"]\n    E\n  end\n  style G1 fill:#fee\n  style G2 stroke:#00f,stroke-width:3px,stroke-dasharray:4 2\n  style G3 fill:#efe,stroke:#0a0,color:#060\n  B --> C --> E'],
  ['accessible', 'flowchart TD\n  accTitle: The title\n  accDescr: The description <with> markup & entities\n  A --> B'],
  ['self-loops-and-zero-length', 'flowchart LR\n  A --> A\n  A --> B\n  B --> B\n  B -.-> A'],
  ['invisible-and-animated', 'flowchart LR\n  A ~~~ B\n  B e1@--> C\n  e1@{ animate: true }\n  C e2@==> D\n  e2@{ animation: fast }'],
  ['state-attached-notes', 'stateDiagram-v2\n  [*] --> A\n  A --> B : go\n  note right of A : A note with <b>markup</b> & entities\n  note left of B\n    Two lines\n    of note\n  end note\n  state C {\n    D --> E\n    note right of D : inside\n  }\n  B --> C\n  note right of C : on a composite\n  note "floating" as N1'],
  ['state-floating-note-node', 'stateDiagram-v2\n  [*] --> Still\n  Still --> Moving\n  Moving --> Crash\n  Crash --> [*]\n  state "A long state name" as Long\n  Moving --> Long'],
  ['empty-and-single', 'flowchart TD\n  A'],
  ['long-label-lines', `flowchart TD\n  A["${Array.from({ length: 40 }, (_, at) => `line ${at} of a long label`).join('<br/>')}"] --> B`],
  ['markdown-and-entities', 'flowchart LR\n  A["`**bold** _italic_ text`"] --> B["#35; #quot;quoted#quot; &lt;tag&gt;"]\n  B --> C["fa:fa-ban forbidden"]'],
]
const CONSTRUCTED_OPTIONS: ReadonlyArray<readonly [string, RenderOptions]> = [
  ['default', {}], ['compact', { compact: true }], ['id-prefix', { idPrefix: 'p1-' }], ['strict', { security: 'strict' }], ['layout-strict', { layoutSafety: 'strict' }],
  ['font-arial', { font: 'Arial' }], ['shadow', { shadow: true }], ['transparent', { transparent: true }], ['look-tufte', { style: 'look:tufte' }], ['bad-prefix', { idPrefix: 'a b"<' }],
]

// One source on either side of the Scene's work limits (scene-work-limits.test.ts):
// past a limit the one-pass writer charges its own marks exactly, and must
// refuse the same drawings in the same words. Default options only.
const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, at) => `${prefix}${at}`)
const grid = (count: number, id = '') => `flowchart TD\n${ids(`a${id}`, count).join(' & ')} --> ${ids(`b${id}`, count).join(' & ')}`
const lines = (characters: number) => Array.from({ length: Math.ceil(characters / 1000) }, (_, line) => '&'.repeat(Math.min(1000, characters - line * 1000))).join('<br/>')
const captioned = (count: number) => ['flowchart LR', ...ids('n', 12).map((id, at) => `${id} -->|"${`${'界'.repeat(500)}<br/>`.repeat(count)}"| n${at + 1}`)].join('\n')
const nested = (depth: number) => `flowchart LR\n${ids('subgraph s', depth).join('\n')}\nA\n${'end\n'.repeat(depth)}`
const LIMITS: ReadonlyArray<readonly [string, string]> = [['points-under', grid(57)], ['points-over', grid(58)], ['text-under', captioned(52)], ['text-over', captioned(58)],
  ['group-bytes-under', `flowchart LR\nA["${lines(485_000)}"] --> B`], ['group-bytes-over', `flowchart LR\nA["${lines(500_000)}"] --> B`],
  ['total-bytes-under', grid(24, 'x'.repeat(2000))], ['total-bytes-over', grid(24, 'x'.repeat(5000))], ['extent-over', `flowchart LR\nA["${'M'.repeat(90_000)}"]`],
  ['depth-64', nested(64)], ['depth-65', nested(65)], ['final-bytes-over', `flowchart LR\nA -->|"${lines(400_000)}"| B`]]

interface Input { id: string; source: string; options: RenderOptions }
const inputs: Input[] = []
const set = value('--set'), only = value('--ids')?.split(',')
if (set !== 'constructed') {
  const diagrams = await realDiagrams()
  const matrix = await matrixInputs(flag('--quick') ? diagrams.filter((_, at) => at % 8 === 0) : diagrams, OPTION_CELLS)
  for (const input of matrix) inputs.push({ id: input.id, source: input.diagram.source, options: input.options })
}
if (set !== 'real') for (const [name, source] of CONSTRUCTED) for (const [cell, options] of CONSTRUCTED_OPTIONS) inputs.push({ id: `constructed/${name} [${cell}]`, source, options })

if (set === 'limits') { inputs.length = 0; for (const [name, source] of LIMITS) inputs.push({ id: `limits/${name}`, source, options: {} }) }

const totals = { inputs: 0, onePass: 0, leftToRecorded: 0, notBasalt: 0, errors: 0 }
const different: Record<typeof FACETS[number], string[]> = { svg: [], receipt: [], checker: [], bound: [] }
const uncovered: string[] = []
const firstDifference = (a: string, b: string): string => { let at = 0; while (at < a.length && a[at] === b[at]) at++; return `at ${at}\n    recorded  ${JSON.stringify(a.slice(Math.max(0, at - 90), at + 130))}\n    one-pass  ${JSON.stringify(b.slice(Math.max(0, at - 90), at + 130))}` }
for (const input of inputs) {
  if (only && !only.some(id => input.id.includes(id))) continue
  totals.inputs++
  const a = draw('recorded', input.source, input.options), b = draw('one-pass', input.source, input.options)
  if (a.facets.svg.startsWith('error: ')) { totals.errors++; if (flag('--errors')) console.log(`refused: ${input.id}: ${a.facets.svg.slice(0, 160)}`) }
  if (!b.ran) {
    // Drawn by today's writer in both arms (or by neither): nothing to compare
    // but that the selector changed nothing.
    if (a.facets.svg !== b.facets.svg || a.facets.receipt !== b.facets.receipt) different.svg.push(`${input.id} (not drawn by the one-pass writer, yet different)`)
    if (!b.recorded) totals.notBasalt++
    else { totals.leftToRecorded++; if (!input.id.includes(' [') || input.id.endsWith(' [default]')) uncovered.push(input.id) }
    continue
  }
  totals.onePass++
  if (flag('--verbose')) console.log(`one-pass: ${input.id}`)
  for (const facet of FACETS) if (a.facets[facet] !== b.facets[facet]) {
    different[facet].push(input.id)
    if (different[facet].length <= 3) console.log(`DIFFERENT ${facet}: ${input.id} ${firstDifference(a.facets[facet], b.facets[facet])}`)
  }
}
console.log(`inputs ${totals.inputs}: one-pass drew ${totals.onePass}; left to today's writer ${totals.leftToRecorded}; not drawn by a Basalt graph writer ${totals.notBasalt}; refused by both ${totals.errors}`)
for (const facet of FACETS) console.log(`  ${facet.padEnd(8)} identical ${totals.onePass - different[facet].length} of ${totals.onePass}${different[facet].length ? `; different: ${different[facet].slice(0, 12).join(', ')}${different[facet].length > 12 ? ', ...' : ''}` : ''}`)
if (flag('--list-uncovered') || uncovered.length) console.log(`  Flowchart/State drawings left to today's writer (default options): ${uncovered.length}${flag('--list-uncovered') ? `\n    ${uncovered.join('\n    ')}` : ''}`)
const failed = FACETS.some(facet => different[facet].length > 0)
console.log(failed ? 'FAIL one-pass oracle' : 'PASS one-pass oracle')
process.exit(failed ? 1 : 0)
