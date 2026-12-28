import { describe, expect, test } from 'bun:test'
import { explicitFamilyConfigDiagnostics } from '../shared/family-config-diagnostics.ts'
import { verifyMermaid } from '../agent/index.ts'
import { renderMermaidASCII, renderMermaidSVG, type ConfigDiagnostic, type RenderOptions } from '../index.ts'
import { renderErrorOrigin } from '../agent/error-origin.ts'

const tuple = (diagnostic: { code: string; field?: string; message?: string }) =>
  [diagnostic.code, diagnostic.field, diagnostic.message]

describe('family config diagnostics have one schema-owned contract', () => {
  // Sizes past what a Scene can hold (R49-2, R51): an option is refused as
  // config; a family config value is named and ignored, as any out-of-range
  // value of each path is, and both renders draw. None runs out of memory,
  // aborts, or blames the engine.
  const huge = 1e308
  const lanes = 'swimlane-beta LR\n  subgraph L[Lane]\n    a[A]\n  end\n  subgraph M[Other]\n    b[B]\n  end\n  a --> b'
  test.each([
    ['Flowchart', 'flowchart LR\n  A --> B\n  A --> C', { nodeSpacing: huge }],
    ['Class', 'classDiagram\n  A <|-- B', { layerSpacing: huge }],
    ['Swimlane', lanes, { padding: huge }],
  ] as const)('a size option past the Scene extent is a config refusal: %s', (_, source, renderOptions) => {
    const failures = verifyMermaid(source, { renderOptions }).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR' || warning.code === 'INEFFECTIVE_CONFIG')
    expect(failures).toEqual([expect.objectContaining({ code: 'RENDER_FAILED', origin: 'config' })])
    let thrown: unknown
    try { renderMermaidSVG(source, renderOptions) } catch (error) { thrown = error }
    expect(renderErrorOrigin(thrown)).toBe('config')
  })

  const configured = (section: string, key: string, value: number, body: string) => `---\nconfig:\n  ${section}:\n    ${key}: ${value}\n---\n${body}`
  const state = 'stateDiagram-v2\n  [*] --> A\n  state F <<fork>>\n  A --> F\n  F --> B\n  state C {\n    x --> y\n    --\n    z --> w\n  }\n  B --> C\n  note right of A: a note'
  const requirement = 'requirementDiagram\n  requirement r1 {\n    id: 1\n  }\n  element e1 {\n    type: sim\n  }\n  e1 - satisfies -> r1'
  const bodies: Record<string, string> = {
    class: 'classDiagram\n  A <|-- B',
    state,
    requirement,
    mindmap: 'mindmap\n  root((Product))\n    Research\n    Delivery',
    kanban: 'kanban\n  todo[To do]\n    parser[Build parser]',
    ishikawa: 'ishikawa\n  Slow release\n  Process\n    Manual checks',
    journey: 'journey\n  title T\n  section S\n    Task: 5: Me',
    sequence: 'sequenceDiagram\n  A->>B: hi',
    gantt: 'gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Implement :a1, 2026-01-05, 5d',
    quadrantChart: 'quadrantChart\n  title P\n  x-axis Low --> High\n  y-axis Low --> High\n  Quick win: [0.2, 0.8]',
    xyChart: 'xychart-beta\n  x-axis [Q1, Q2]\n  bar [45, 62]',
    eventmodeling: 'eventmodeling\ntf 01 ui CartUI\ntf 02 cmd AddItem',
    architecture: 'architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R --> L:b',
    packet: 'packet-beta\n0-15: "Source"',
    block: 'block\n  columns 2\n  A["API"] B["Database"]\n  A --> B',
    treeView: 'treeView-beta\n  "src/"\n    "index.ts"\n    "parser.ts"',
  }
  // Values a reader clamps, with the in-range value each is drawn as.
  const clamped: [string, number, number][] = [
    ['block.padding', 500, 200],
    ['architecture.iconSize', 100, 40], ['architecture.fontSize', 100, 24], ['architecture.fontSize', 4, 10],
    ['architecture.nodeSeparation', 1000, 512], ['architecture.idealEdgeLengthMultiplier', 100, 512 * 1.5 / 56],
    ['requirement.rect_padding', 2500, 2000], ['requirement.fontSize', 2500, 2000],
    ['xyChart.plotReservedSpacePercent', 5, 10],
  ]
  const rows: [string, number][] = [
    ['class.rankSpacing', huge], ['state.rankSpacing', huge], ['requirement.nodeSpacing', huge],
    ...['padding', 'dividerMargin', 'forkWidth', 'forkHeight', 'compositTitleSize', 'fontSize'].flatMap(key => [[`state.${key}`, 1e20], [`state.${key}`, huge]] as [string, number][]),
    ['mindmap.padding', huge], ['kanban.padding', huge], ['ishikawa.diagramPadding', huge],
    ['journey.diagramMarginX', huge], ['journey.diagramMarginY', huge], ['journey.taskFontSize', huge],
    ['sequence.diagramMarginX', huge], ['sequence.diagramMarginY', huge], ['sequence.width', huge],
    ['gantt.barHeight', huge],
    ['quadrantChart.chartWidth', huge], ['quadrantChart.chartHeight', huge], ['quadrantChart.quadrantPadding', huge], ['quadrantChart.titlePadding', huge], ['quadrantChart.pointRadius', 1e9],
    ['xyChart.width', huge], ['xyChart.height', huge],
    ['eventmodeling.rowHeight', huge], ['eventmodeling.padding', 2e6], ['architecture.padding', 2e6],
    ['packet.bitWidth', 2e6],
    // Ignored outside the range the reader draws.
    ['treeView.paddingY', 5000], ['treeView.rowIndent', 5000],
    // Clamped: reported, and drawn as the nearer end of the range.
    ...clamped.map(([field, value]) => [field, value] as [string, number]),
  ]
  test.each([
    ['Swimlane init directive', `%%{init: {"flowchart": {"nodeSpacing": ${huge}}}}%%\n${lanes}`, 'flowchart.nodeSpacing'],
    ['AgentFlow frontmatter', configured('flowchart', 'rankSpacing', 2e6, 'agentflow-beta\n  flow r[R]\n    a[A] --> b[B]\n  end'), 'flowchart.rankSpacing'],
    ...rows.map(([field, value]) => {
      const [section, key] = field.split('.') as [string, string]
      return [`${field}: ${value}`, configured(section, key, value, bodies[section]!), field] as const
    }),
  ])('a family size past its bound is named, ignored and drawn: %s', (_, source, field) => {
    const failures = verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR' || warning.code === 'INEFFECTIVE_CONFIG')
    expect(failures).toEqual([expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field })])
    expect(renderMermaidSVG(source)).toContain('<svg')
    expect(renderMermaidASCII(source).length).toBeGreaterThan(0)
  })

  test.each(clamped)('a clamped family value is drawn as the end of its range: %s %d', (field, value, drawnAs) => {
    const [section, key] = field.split('.') as [string, string]
    const source = configured(section, key, value, bodies[section]!)
    expect(verifyMermaid(source).warnings.find(warning => warning.code === 'INEFFECTIVE_CONFIG')?.message).toContain('clamped')
    expect(renderMermaidSVG(source)).toBe(renderMermaidSVG(configured(section, key, drawnAs, bodies[section]!)))
  })

  // A value reported as having no effect draws as if absent (R56-2), and a
  // drawable value never fails the render.
  const node60: RenderOptions = { style: { roles: { node: { paddingX: 60 } } } }
  test.each([
    ['requirement.rect_padding', '-1', node60],
    ['requirement.rect_padding', '"abc"', node60],
    ['requirement.rect_border_size', '-3', {}],
    ['requirement.rect_border_size', '"thick"', {}],
    ['treeView.showIcons', '"yes"', {}],
  ] as const)('an ignored family value is named and leaves the drawing as without it: %s %s', (field, value, renderOptions) => {
    const [section, key] = field.split('.') as [string, string]
    const source = `---\nconfig:\n  ${section}:\n    ${key}: ${value}\n---\n${bodies[section]}`
    const failures = verifyMermaid(source, { renderOptions }).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR' || warning.code === 'INEFFECTIVE_CONFIG')
    expect(failures).toEqual([expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field })])
    expect(renderMermaidSVG(source, renderOptions)).toBe(renderMermaidSVG(bodies[section]!, renderOptions))
  })

  // An old reader's CSS size: "30." was 30 (R56-5).
  test.each(['"30."', '"30.px"'])('a CSS size with a trailing dot is its number: taskFontSize %s', value => {
    const source = `---\nconfig:\n  journey:\n    taskFontSize: ${value}\n---\n${bodies.journey}`
    expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG')).toEqual([])
    expect(renderMermaidSVG(source)).toBe(renderMermaidSVG(configured('journey', 'taskFontSize', 30, bodies.journey!)))
  })

  // The chart reads its section's value, else the top level's (R56-4, R58-4).
  test.each([
    ['', ['useWidth']],
    ['\n  xyChart:\n    useWidth: -5', ['useWidth', 'xyChart.useWidth']],
  ] as const)('a top-level XYChart width the chart cannot use is named, and the chart keeps its own: %j', (section, fields) => {
    const source = `---\nconfig:\n  useWidth: 2000000${section}\n---\n${bodies.xyChart}`
    const failures = verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR' || warning.code === 'INEFFECTIVE_CONFIG')
    expect(failures).toEqual(fields.map(field => expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field })))
    expect(renderMermaidSVG(source)).toBe(renderMermaidSVG(bodies.xyChart!))
  })

  // In-bound values that leave the drawing no room (R56-3): refused as the
  // field that fixed the room, never as an engine failure.
  const revenue = 'xychart-beta\n  title "Revenue"\n  x-axis [Q1, Q2, Q3]\n  y-axis "USD" 0 --> 100\n  bar [45, 62, 80]'
  test.each([
    ['er.rankSpacing', 20, 'erDiagram\n  A ||--o{ B : has'],
    ['quadrantChart.pointRadius', 150, bodies.quadrantChart!],
    ['xyChart.width', 12, revenue],
    ['xyChart.height', 12, revenue],
  ] as const)('a value that leaves its content no room is refused as that field: %s %d', (field, value, body) => {
    const [section, key] = field.split('.') as [string, string]
    const source = configured(section, key, value, body)
    const failures = verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR' || warning.code === 'INEFFECTIVE_CONFIG')
    expect(failures).toEqual([expect.objectContaining({ code: 'RENDER_FAILED', origin: 'config', reason: expect.stringContaining(field) })])
    let thrown: unknown
    try { renderMermaidSVG(source) } catch (error) { thrown = error }
    expect(renderErrorOrigin(thrown)).toBe('config')
    expect((thrown as Error).message).toContain(field)
  })

  // A set field is blamed only when its default draws (R58-1): these refuse
  // at default settings too, and report what they report without the key.
  const refusals = (source: string) => verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR').map(warning => [warning.code, 'origin' in warning ? warning.origin : undefined])
  const cornerPoint = 'quadrantChart\n  title P\n  x-axis Low --> High\n  y-axis Low --> High\n  P: [1, 1] radius: 30'
  const longAxisTitle = `xychart-beta\n  title "Revenue"\n  x-axis "${'A long x-axis title '.repeat(5).trim()}" [Q1, Q2, Q3]\n  y-axis "USD" 0 --> 100\n  bar [45, 62, 80]`
  const reciprocal = 'erDiagram\n  PERSON ||--|| CAR : "is"\n  CAR }o--|| PERSON : "of"\n  DRIVER |o--o| PERSON : "to"'
  test.each([
    ['quadrantChart.chartWidth', 2000, cornerPoint],
    ['quadrantChart.pointRadius', 5, cornerPoint],
    ['xyChart.height', 1000, longAxisTitle],
    ['xyChart.width', 700, longAxisTitle],
    ['er.rankSpacing', 89, reciprocal],
  ] as const)('a refusal its default shares is not blamed on the field: %s %d', (field, value, body) => {
    const [section, key] = field.split('.') as [string, string]
    expect(refusals(configured(section, key, value, body))).toEqual(refusals(body))
  })

  test('a State font size that grows the pseudo-states draws (R56-3)', () => {
    const source = configured('state', 'fontSize', 100, 'stateDiagram-v2\n  [*] --> A\n  A --> B\n  B --> [*]')
    expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR')).toEqual([])
    expect(renderMermaidSVG(source)).toContain('<svg')
  })

  test('source wrappers and explicit config use the same fully qualified Journey diagnostic', () => {
    const source = `---\nconfig:\n  journey:\n    boxMargin: 10\n---\njourney\n  Task: 3: Me`
    const sourceDiagnostics = verifyMermaid(source).warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG').map(tuple)
    const explicit = explicitFamilyConfigDiagnostics('journey', { journey: { boxMargin: 10 } }).map(tuple)
    expect(sourceDiagnostics).toEqual(explicit)
    expect(sourceDiagnostics[0]?.[1]).toBe('journey.boxMargin')
  })

  test('duplicate wrapper diagnostics are deduplicated and deterministically ordered', () => {
    const source = `---\nconfig:\n  journey:\n    rightAngles: true\n    boxMargin: 10\n---\n%%{init: {"journey":{"boxMargin":10,"rightAngles":true}}}%%\njourney\n  Task: 3: Me`
    const fields = verifyMermaid(source).warnings
      .filter(warning => warning.code === 'INEFFECTIVE_CONFIG')
      .map(warning => warning.field)
    expect(fields).toEqual(['journey.boxMargin', 'journey.rightAngles'])
  })

  test('explicit diagnostics use code-point order for Unicode keys regardless of insertion order', () => {
    const first = explicitFamilyConfigDiagnostics('journey', { journey: { ä: 1, z: 1, boxMargin: 10 } })
    const second = explicitFamilyConfigDiagnostics('journey', { journey: { z: 1, boxMargin: 10, ä: 1 } })
    expect(first).toEqual(second)
    expect(first.map(item => item.field)).toEqual(['journey.boxMargin', 'journey.z', 'journey.ä'])
  })

  // `theme` is shared by every family; a misspelling silently left the
  // default colors, with no warning on verify or render.
  test.each(['flowchart LR\n  A --> B', 'pie\n  "A": 1', 'gitGraph\n  commit'])('an invalid Mermaid theme is named on verify and render: %j', body => {
    const themeWarnings = (source: string) => verifyMermaid(source).warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG' && warning.field === 'theme')
    const renderDiagnostics = (theme: unknown) => {
      const seen: ConfigDiagnostic[] = []
      // Config is untyped JSON at the boundary; a number reaches it too.
      renderMermaidSVG(body, { mermaidConfig: { theme: theme as string }, onConfigDiagnostic: diagnostic => seen.push(diagnostic) })
      return seen.filter(diagnostic => diagnostic.field === 'theme')
    }
    const misspelled = expect.objectContaining({ field: 'theme', message: expect.stringMatching(/"darkk".*Did you mean "dark"\?.*Valid themes: .*\bdefault\b/) })
    for (const source of [`%%{init: {"theme":"darkk"}}%%\n${body}`, `---\nconfig:\n  theme: darkk\n---\n${body}`]) {
      expect(themeWarnings(source)).toEqual([misspelled])
    }
    expect(renderDiagnostics('darkk')).toEqual([misspelled])
    expect(renderDiagnostics(5)).toEqual([expect.objectContaining({ field: 'theme', message: expect.stringContaining('5') })])
    for (const theme of ['default', 'base', 'dark', 'Forest', 'neutral', 'null']) {
      expect(themeWarnings(`%%{init: {"theme":"${theme}"}}%%\n${body}`)).toEqual([])
      expect(renderDiagnostics(theme)).toEqual([])
    }
  })

  // Mermaid's hand-drawn look is config here and a style option in this
  // renderer; the config was accepted with no output change and no warning.
  test.each(['flowchart LR\n  A --> B', 'pie\n  "A": 1', 'sequenceDiagram\n  A->>B: hi'])('Mermaid look and handDrawnSeed are named on verify and render: %j', body => {
    const lookFields = new Set(['look', 'handDrawnSeed'])
    const verified = (source: string) => verifyMermaid(source).warnings
      .filter(warning => warning.code === 'INEFFECTIVE_CONFIG' && lookFields.has(warning.field ?? '')).map(tuple)
    const rendered = (config: NonNullable<RenderOptions['mermaidConfig']>) => {
      const seen: ConfigDiagnostic[] = []
      renderMermaidSVG(body, { mermaidConfig: config, onConfigDiagnostic: diagnostic => seen.push(diagnostic) })
      return seen.filter(diagnostic => lookFields.has(diagnostic.field)).map(tuple)
    }
    const handDrawn = ['INEFFECTIVE_CONFIG', 'look', expect.stringContaining("style 'hand-drawn'")]
    const seed = ['INEFFECTIVE_CONFIG', 'handDrawnSeed', expect.stringContaining('seed')]
    for (const source of [`---\nconfig:\n  look: handDrawn\n  handDrawnSeed: 7\n---\n${body}`, `%%{init: {"look":"handDrawn","handDrawnSeed":7}}%%\n${body}`]) {
      expect(verified(source)).toEqual([seed, handDrawn])
    }
    expect(rendered({ look: 'handDrawn', handDrawnSeed: 7 })).toEqual([seed, handDrawn])
    expect(rendered({ look: 'neo' })).toEqual([['INEFFECTIVE_CONFIG', 'look', expect.stringContaining('"neo"')]])
    expect(verified(`---\nconfig:\n  look: classic\n---\n${body}`)).toEqual([])
    expect(rendered({ look: 'classic' })).toEqual([])
  })
})
