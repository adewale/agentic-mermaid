// Renders hostile authored text through each family on the shared direct
// writer, on the production path: the parent sets
// AGENTIC_MERMAID_SCENE_ASSERTIONS=0, since Scene cross-checks route a render
// through the Scene adapter instead. Prints one HOSTILE_RENDERS line; the
// parent judges the bytes.
const { renderMermaidSVG, renderMermaidSVGWithReceipt } = await import('../../../index.ts')
const { sceneAssertionsEnabled } = await import('../../../scene/assertions.ts')
const { withPerformanceObserver } = await import('../../../performance-observations.ts')
if (sceneAssertionsEnabled()) throw new Error('Scene assertions must be off in this child')

const HOSTILE_TEXT: Record<string, string> = {
  script: '<script>alert(1)</script>',
  attribute: '"><svg onload=alert(1)>',
  apostrophe: "' onmouseover='alert(1)",
  entities: '&amp;&lt;&#0;&#x1F;&bogus; alert(1)',
  cdata: ']]><!-- alert(1) -->',
  url: 'javascript:alert(1) url(https://evil.example/x)',
  controls: 'a\u0001b\u0008c\u000bd\u001fe\ufffef\uffff alert(1)',
  surrogates: 'a\ud800b\udfffc alert(1)',
  close: '</text></g></svg><svg onload="alert(1)">',
}
const quoted = (p: string) => p.replace(/"/g, "'")
const oneLine = (p: string) => p.replace(/[\n\r]/g, ' ')
const HOSTILE_SOURCES: Record<string, (p: string) => string> = {
  sequence: p => `sequenceDiagram\n  accTitle: ${oneLine(p)}\n  accDescr: ${oneLine(p)}\n  participant A as ${oneLine(p)}\n  A->>B: ${oneLine(p)}\n  Note over A: ${oneLine(p)}\n`,
  zenuml: p => `zenuml\n  title ${oneLine(p)}\n  A->B: ${oneLine(p)}\n`,
  xychart: p => `xychart\n  title "${quoted(p)}"\n  x-axis ["${quoted(p)}", b]\n  y-axis "${quoted(p)}" 0 --> 10\n  line [1, 2]\n`,
  gantt: p => `gantt\n  title ${oneLine(p)}\n  accTitle: ${oneLine(p)}\n  dateFormat YYYY-MM-DD\n  section ${oneLine(p)}\n  ${oneLine(p).replace(/[:#;]/g, ' ')} :t1, 2026-01-01, 3d\n  click t1 href "${quoted(p)}"\n`,
  pie: p => `pie title ${oneLine(p)}\n  accTitle: ${oneLine(p)}\n  accDescr: ${oneLine(p)}\n  "${quoted(p)}" : 1\n  "b" : 2\n`,
  radar: p => `radar-beta\n  title ${oneLine(p)}\n  axis m["${quoted(p)}"], s["S"], e["E"]\n  curve a["${quoted(p)}"]{1, 2, 3}\n`,
  quadrant: p => `quadrantChart\n  title ${oneLine(p)}\n  x-axis ${oneLine(p)} --> b\n  y-axis c --> d\n  quadrant-1 ${oneLine(p)}\n  ${oneLine(p).replace(/[:\[\]]/g, ' ')}: [0.3, 0.6]\n`,
  sankey: p => `sankey\n"${quoted(p)}",B,10\nB,C,5\n`,
  treemap: p => `treemap-beta\n"${quoted(p)}"\n    "${quoted(p)} x": 10\n    "c": 5\n`,
  packet: p => `packet\ntitle ${oneLine(p)}\n0-15: "${quoted(p)}"\n16-31: "b"\n`,
  mindmap: p => `mindmap\n  accTitle: ${oneLine(p)}\n  root((r))\n    child["${quoted(p)}"]\n`,
  treeview: p => `treeView-beta\n    "${quoted(p)}"\n        "child"\n`,
  ishikawa: p => `ishikawa-beta\n    ${oneLine(p)}\n    Cause\n        ${oneLine(p)}\n`,
  timeline: p => `timeline\n  title ${oneLine(p)}\n  2020 : ${oneLine(p).replace(/:/g, ' ')}\n`,
  kanban: p => `kanban\n  column1[${oneLine(p).replace(/[\[\]]/g, ' ')}]\n    task1[${oneLine(p).replace(/[\[\]]/g, ' ')}]\n`,
  journey: p => `journey\n  title ${oneLine(p)}\n  section ${oneLine(p).replace(/:/g, ' ')}\n    ${oneLine(p).replace(/:/g, ' ')}: 5: Me\n`,
  venn: p => `venn-beta\n  set A["${quoted(p)}"]\n  set B["b"]\n  union A,B["${quoted(p)}"]\n`,
  wardley: p => `wardley-beta\ntitle ${oneLine(p)}\ncomponent "${quoted(p)}" [0.5, 0.5]\n`,
  cynefin: p => `cynefin-beta\n  title ${oneLine(p)}\n  complex\n  complicated\n  clear\n  chaotic\n`,
  railroad: p => `railroad-beta\ntitle ${oneLine(p)}\nrule = terminal("${quoted(p)}") ;\n`,
  gitgraph: p => `gitGraph\n  accTitle: ${oneLine(p)}\n  commit id: "${quoted(p)}"\n  branch b\n  commit tag: "${quoted(p)}"\n`,
  eventmodeling: p => `eventmodeling\n\ntf 01 ui Cart\ntf 02 evt Added { "x": "${quoted(p)}" }\nnote 01 {\n  ${oneLine(p).replace(/[{}]/g, ' ')}\n}\n`,
  requirement: p => `requirementDiagram\n\nrequirement "${quoted(p)}" {\n    id: 1\n    text: "${quoted(p)}"\n    risk: high\n    verifymethod: test\n}\n`,
}

const rows: unknown[] = []
for (const [family, make] of Object.entries(HOSTILE_SOURCES)) {
  for (const [payload, text] of Object.entries(HOSTILE_TEXT)) for (const security of ['default', 'strict'] as const) {
    const drawing: string[] = []
    try {
      const svg = withPerformanceObserver(observation => {
        if (observation.owner !== 'direct-drawing') return
        drawing.push(observation.kind === 'cache' ? observation.outcome : observation.kind)
      }, () => renderMermaidSVG(make(text), { security, idPrefix: 'p-' }))
      rows.push({ family, payload, security, svg, direct: drawing.includes('miss') && !drawing.includes('bypass') && !drawing.includes('fallback') })
    } catch (error) {
      rows.push({ family, payload, security, error: String(error) })
    }
  }
}
console.log('HOSTILE_RENDERS ' + JSON.stringify(rows))

// The one reference the writer itself may emit is the font import in its own
// stylesheet (strict mode does not write it); it is still reported.
const references: unknown[] = []
for (const [family, make] of Object.entries(HOSTILE_SOURCES)) {
  const drawing: string[] = []
  const { receipt } = withPerformanceObserver(observation => {
    if (observation.owner === 'direct-drawing' && observation.kind === 'cache') drawing.push(observation.outcome)
  }, () => renderMermaidSVGWithReceipt(make('plain'), { font: 'Roboto', embedFontImport: true }))
  references.push({ family, diagnostics: receipt.diagnostics, direct: drawing.includes('miss') })
}
console.log('WRITTEN_REFERENCES ' + JSON.stringify(references))

// Authored paint, not text: each family that takes a style, with the values
// that would fetch or that no surface can draw.
const URL = 'url(http://zqx.example/f#a)'
const STYLED: Record<string, (declaration: string) => string> = {
  venn: d => `venn-beta\nset A["Front"]:20\nset B["Back"]:12\nunion A,B["x"]:4\nstyle A ${d.replace(/:(.*)/, ':"$1"')}`,
  'venn union': d => `venn-beta\nset A["Front"]:20\nset B["Back"]:12\nunion A,B["x"]:4\nstyle A,B ${d.replace(/:(.*)/, ':"$1"')}`,
  class: d => `classDiagram\nclass A\nstyle A ${d}`,
  er: d => `erDiagram\nA ||--o{ B : has\nstyle A ${d}`,
  block: d => `block-beta\nA B\nstyle A ${d}`,
  requirement: d => `requirementDiagram\nrequirement r {\nid: 1\ntext: t\n}\nstyle r ${d}`,
  treemap: d => `treemap-beta\n"a"\n  "b": 10:::c\nclassDef c ${d}`,
  usecase: d => `usecase-beta\nactor A\nBrowse("Browse")\nA --> Browse\nstyle Browse ${d}`,
  swimlane: d => `swimlane-beta\nsubgraph L\nA --> B\nend\nstyle A ${d}`,
  flowchart: d => `flowchart TD\nA --> B\nstyle A ${d}`,
  state: d => `stateDiagram-v2\nA --> B\nclassDef c ${d}\nclass A c`,
}
const paints: unknown[] = []
for (const [family, make] of Object.entries(STYLED)) for (const property of ['fill', 'stroke', 'color', 'stroke-width', 'stroke-dasharray', 'fill-opacity', 'opacity', 'font-size', 'font-weight']) {
  for (const value of [URL, `var(--a,${URL})`, 'zqx']) for (const security of ['default', 'strict'] as const) {
    const row = { family, property, value, security }
    try { paints.push({ ...row, svg: renderMermaidSVG(make(`${property}:${value}`), { security }) }) } catch (error) { paints.push({ ...row, code: (error as { code?: string }).code, error: String(error) }) }
  }
}
console.log('HOSTILE_PAINTS ' + JSON.stringify(paints))
