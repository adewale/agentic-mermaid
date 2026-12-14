// ============================================================================
// compare:references — draw a real diagram with ours and the pinned reference
// renderers side by side: the standing step for a judgement call about how a
// real diagram should be drawn.
//
// Renders each diagram with this checkout (SVG and terminal), Mermaid at the
// policy pin (docs/project/upstream-mermaid-policy.json, installed by
// `bun run reference:mermaid`), and the renderers in references.json
// (installed by `bun run reference:renderers`): Pele, zombie-mermaid and
// Beautiful Mermaid, with their terminal output where they have one. Writes
// <out>/index.html and, when Chromium is available, one PNG per diagram.
// A reference that is not installed is skipped with a message; one at another
// revision than its pin is drawn and labelled with the revision it is at.
//
// Faithfulness comes first: for each renderer and output the report lists
// the authored node and edge labels (our parse's describeMermaidTree) whose
// words its output does not show, and a checklist the reader fills in for
// what that check cannot see (notes, loops, regions, order, direction,
// merged text).
//
// Input must be real diagrams (eval/quality/real-diagrams.ts): a real-diagram
// id such as `fixture/mermaid-8580.mmd` or `official/flowchart:flowchart.md#92`,
// or a file whose text is one. Anything else is refused unless
// --allow-non-real is given, and is then marked as such in the report.
//
// The other renderers are examples, not a spec: see "Judgement calls" in
// docs/contributing/diagram-quality.md. The report is a generated artifact
// (reports/ is gitignored); nothing gates on it.
//
//   bun run compare:references <id | file.mmd>... [--out dir] [--width cells] [--allow-non-real]
//   (MERMAID_REFERENCE_DIR, PELE_DIR, ZOMBIE_MERMAID_DIR, BEAUTIFUL_MERMAID_DIR
//   and CHROMIUM_EXECUTABLE override where each is found)
// ============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describeMermaidTree, parseRegisteredMermaid } from '../../src/agent/index.ts'
import { renderMermaidASCII, renderMermaidSVG } from '../../src/index.ts'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { headCommit, MERMAID_PIN, mermaidReferenceDirectory, REFERENCES, referenceDirectory, ROOT } from './references.ts'

const args = process.argv.slice(2)
const option = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args.splice(i, 2)[1] : undefined }
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? (args.splice(i, 1), true) : false }
const out = resolve(option('--out') ?? join(ROOT, 'reports', 'compare-references'))
const width = option('--width')
const allowNonReal = flag('--allow-non-real')
if (!args.length) {
  console.error('usage: compare:references <real-diagram id | file.mmd>... [--out dir] [--width cells] [--allow-non-real]')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// Each input: a real diagram by id, or a file whose text is one.
interface Input { name: string; title: string; file: string; source: string; real: boolean; url?: string }
const real = await realDiagrams()
const byId = new Map(real.map(diagram => [diagram.id, diagram]))
const bySource = new Map(real.map(diagram => [diagram.source.trim(), diagram]))
const inputs: Input[] = []
for (const arg of args) {
  const named = byId.get(arg)
  const source = named?.source ?? (existsSync(arg) ? readFileSync(arg, 'utf8') : undefined)
  if (source === undefined) { console.error(`compare:references: ${arg} is neither a real-diagram id nor a file`); process.exit(2) }
  const diagram = named ?? bySource.get(source.trim())
  if (!diagram && !allowNonReal) {
    console.error(`compare:references: ${arg} is not a real diagram (eval/quality/real-diagrams.ts). Compare real diagrams only; add a user's diagram with \`bun run quality:add-real\`, or pass --allow-non-real to draw it anyway, marked as not real.`)
    process.exit(2)
  }
  if (!diagram) console.warn(`\n*** WARNING: ${arg} is NOT a real diagram. Its panel decides nothing (diagram-quality.md section 1). ***\n`)
  const title = diagram?.id ?? arg
  const name = title.replace(/^fixture\//, '').replace(/\.mmd$/, '').replace(/[^\w.-]+/g, '_')
  const file = join(out, `${name}.mmd`)
  writeFileSync(file, source)
  inputs.push({ name, title, file, source, real: Boolean(diagram), ...diagram?.url ? { url: diagram.url } : {} })
}
const files = inputs.map(input => input.file)
const message = (error: unknown) => String((error as Error)?.message ?? error)
const read = (file: string) => existsSync(file) ? readFileSync(file, 'utf8') : undefined

// Columns, in order: who drew it, and where its files are.
interface Column { id: string; label: string; terminal: boolean }
const columns: Column[] = []
const skipped: string[] = []

// Ours: this checkout.
const ours = headCommit(ROOT)?.slice(0, 9) ?? 'working tree'
const dirty = Bun.spawnSync(['git', 'status', '--porcelain', '--untracked-files=no'], { cwd: ROOT, stdout: 'pipe' }).stdout.toString().trim()
columns.push({ id: 'ours', label: `Agentic Mermaid ${ours}${dirty ? ' + local changes' : ''}`, terminal: true })
for (const { name, source } of inputs) {
  try { writeFileSync(join(out, `${name}.ours.svg`), renderMermaidSVG(source, { embedFontImport: false })) }
  catch (error) { writeFileSync(join(out, `${name}.ours.svg.err.txt`), message(error)) }
  try { writeFileSync(join(out, `${name}.ours.txt`), renderMermaidASCII(source, { colorMode: 'none', ...width ? { targetWidth: Number(width) } : {} })) }
  catch (error) { writeFileSync(join(out, `${name}.ours.terminal.err.txt`), message(error)) }
}

// Chromium draws Mermaid and the PNGs; without it both are skipped.
// CHROMIUM_EXECUTABLE names a Chromium other than Playwright's own build.
let browser: import('playwright').Browser | undefined
try { browser = await (await import('playwright')).chromium.launch(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) }
catch (error) { skipped.push(`Mermaid and the PNG report: Chromium is not available (${message(error).split('\n')[0]}); install it with \`bunx playwright install chromium\` or set CHROMIUM_EXECUTABLE`) }

// Mermaid at the policy pin.
const mermaidDir = mermaidReferenceDirectory()
const mermaidScript = join(mermaidDir, 'node_modules/mermaid/dist/mermaid.min.js')
const mermaidVersion = (JSON.parse(read(join(mermaidDir, 'node_modules/mermaid/package.json')) ?? '{}') as { version?: string }).version
if (!existsSync(mermaidScript)) skipped.push(`Mermaid ${MERMAID_PIN.version}: not installed at ${mermaidDir}; run \`bun run reference:mermaid\` or set MERMAID_REFERENCE_DIR`)
else if (browser) {
  if (mermaidVersion !== MERMAID_PIN.version) console.warn(`Mermaid at ${mermaidDir} is ${mermaidVersion}, not the pinned ${MERMAID_PIN.version}`)
  columns.push({ id: 'mermaid', label: `Mermaid ${mermaidVersion}${mermaidVersion === MERMAID_PIN.version ? '' : ` (pin ${MERMAID_PIN.version})`}`, terminal: false })
  const page = await browser.newPage()
  await page.setContent('<!doctype html><html><body></body></html>')
  await page.addScriptTag({ path: mermaidScript })
  await page.evaluate(() => (globalThis as unknown as { mermaid: { initialize(config: object): void } }).mermaid.initialize({ startOnLoad: false }))
  for (const { name, source } of inputs) {
    const result = await page.evaluate(async ({ source, id }) => {
      try { return { svg: (await (globalThis as unknown as { mermaid: { render(id: string, source: string): Promise<{ svg: string }> } }).mermaid.render(id, source)).svg } }
      catch (error) { return { error: String((error as Error)?.message ?? error) } }
    }, { source, id: `m${name.replace(/\W/g, '')}` })
    if (result.svg) writeFileSync(join(out, `${name}.mermaid.svg`), result.svg)
    else writeFileSync(join(out, `${name}.mermaid.svg.err.txt`), result.error ?? 'no SVG')
  }
  await page.close()
}

// The pinned reference renderers, each in its own process.
for (const reference of REFERENCES) {
  const directory = referenceDirectory(reference)
  const head = headCommit(directory)
  if (!head || (reference.installed && !existsSync(join(directory, reference.installed)))) {
    skipped.push(`${reference.label} ${reference.version}: not installed at ${directory}; run \`bun run reference:renderers ${reference.id}\` or set ${reference.directoryEnv}`)
    continue
  }
  if (head !== reference.commit) console.warn(`${reference.label} at ${directory} is at ${head.slice(0, 9)}, not the pinned ${reference.commit.slice(0, 9)}`)
  const r = Bun.spawnSync(['bun', join(import.meta.dir, 'render-reference.ts'), reference.id, directory, out, ...files], { cwd: directory, stdout: 'inherit', stderr: 'inherit' })
  if (r.exitCode !== 0) { skipped.push(`${reference.label}: its renderer did not load (exit ${r.exitCode})`); continue }
  columns.push({ id: reference.id, label: `${reference.label} ${reference.version} (${head === reference.commit ? reference.commit.slice(0, 7) : `at ${head.slice(0, 9)}, pin ${reference.commit.slice(0, 7)}`})`, terminal: reference.outputs.includes('terminal') })
}

// An SVG drawn as an image needs a size: set it from the viewBox. It must
// also parse as XML: Mermaid writes HTML void elements (`<br>`) inside its
// labels, which a browser accepts inline but refuses as an image.
const sized = (svg: string) => svg.replace(/<(br|hr|img|wbr)\b([^>]*?)\/?>/g, '<$1$2/>').replace(/<svg\b[^>]*>/, tag => {
  const box = tag.match(/viewBox="([^"]+)"/)?.[1]?.trim().split(/[\s,]+/).map(Number)
  if (!box || box.length !== 4 || !box.every(Number.isFinite)) return tag
  // Keep the root style (some renderers declare their palette there) and
  // override only its sizing.
  const size = `max-width:none;width:${box[2]}px;height:${box[3]}px`
  const unsized = tag.replace(/\s(width|height)="[^"]*"/g, '').replace(/^<svg/, `<svg width="${box[2]}" height="${box[3]}"`)
  return /\sstyle="/.test(unsized) ? unsized.replace(/\sstyle="([^"]*)"/, (_, style: string) => ` style="${style.replace(/;?\s*$/, ';')}${size}"`) : unsized.replace(/^<svg/, `<svg style="${size}"`)
})
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u
// Wide graphemes take two cells: give each one a 2ch box so columns line up.
const cells = (text: string) => [...text].map(ch => WIDE.test(ch) ? `<span class="w">${escape(ch)}</span>` : escape(ch)).join('')
const lineWidth = (text: string) => Math.max(0, ...text.split('\n').map(line => [...line.trimEnd()].reduce((n, ch) => n + (WIDE.test(ch) ? 2 : 1), 0)))

// Faithfulness, the part a machine can check: the authored node and edge
// labels of our parse's accessibility tree, and every `text` field of its
// typed body (State and Class notes, among others), each found when every word
// of it appears in the output's text. It does not see loops, regions, order,
// direction or a dropped duplicate label; the checklist below asks for those.
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const svgText = (svg: string) => svg
  .replace(/<(style|title|desc|metadata|script)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
function authoredLabels(source: string): string[] | undefined {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) return undefined
  const tree = describeMermaidTree(parsed.value)
  const texts: string[] = []
  const visit = (value: unknown, key?: string): void => {
    if (typeof value === 'string') { if (key === 'text') texts.push(value) }
    else if (value instanceof Map) for (const item of value.values()) visit(item)
    else if (Array.isArray(value)) for (const item of value) visit(item, key)
    else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) visit(item, name)
  }
  visit(parsed.value.body)
  return [...new Set([...tree.nodes.map(node => node.label), ...tree.edges.map(edge => edge.label ?? ''), ...texts].map(label => label.trim()).filter(label => words(label).length))]
}
function missingLabels(labels: readonly string[], text: string): string[] {
  const shown = new Set(words(text))
  return labels.filter(label => !words(label).every(word => shown.has(word)))
}
// A word check passes "InspectedData\n(IP change)" drawn with the backslash:
// count the authored line breaks a renderer shows as a literal `\n`.
const literalBreaks = (source: string, text: string) => /\\n/.test(source) ? text.match(/\\n/g)?.length ?? 0 : 0

const CHECKLIST = ['keeps every note, loop, label and region', 'no text merged or garbled', 'authored order kept', 'authored directions kept']

function section(input: Input): string {
  const { name } = input
  const figure = (column: Column) => {
    const svg = read(join(out, `${name}.${column.id}.svg`))
    if (svg !== undefined) writeFileSync(join(out, `${name}.${column.id}.sized.svg`), sized(svg))
    const body = svg !== undefined ? `<img src="${encodeURIComponent(`${name}.${column.id}.sized.svg`)}">` : `<pre class="err">${escape(read(join(out, `${name}.${column.id}.svg.err.txt`)) ?? 'no SVG')}</pre>`
    return `<figure><figcaption>${escape(column.label)}</figcaption>${body}</figure>`
  }
  const terminal = (column: Column) => {
    const text = read(join(out, `${name}.${column.id}.txt`))
    const body = text !== undefined ? `<pre class="term">${cells(text.replace(/\s+$/gm, ''))}</pre>` : `<pre class="err">${escape(read(join(out, `${name}.${column.id}.terminal.err.txt`)) ?? 'no terminal output')}</pre>`
    return `<figure><figcaption>${escape(column.label)} — terminal${text !== undefined ? `, ${lineWidth(text)} cells wide` : ''}${column.id === 'ours' && width ? `, targetWidth ${width}` : ''}</figcaption>${body}</figure>`
  }
  const labels = authoredLabels(input.source)
  const outputs = columns.flatMap(column => [
    { column, output: 'SVG', text: read(join(out, `${name}.${column.id}.svg`)), toText: svgText },
    ...column.terminal ? [{ column, output: 'terminal', text: read(join(out, `${name}.${column.id}.txt`)), toText: (text: string) => text }] : [],
  ])
  const faithfulness = outputs.map(({ column, output, text, toText }) => {
    const missing = text === undefined || !labels ? undefined : missingLabels(labels, toText(text))
    const literal = text === undefined ? 0 : literalBreaks(input.source, toText(text))
    const found = (text === undefined ? 'no output' : !labels ? 'not checked (our parse failed)' : missing!.length ? `${labels.length - missing!.length} of ${labels.length}; missing: ${missing!.map(label => `“${label}”`).join(', ')}` : `all ${labels.length}`)
      + (literal ? `; ${literal} authored line break${literal === 1 ? '' : 's'} shown as a literal \\n` : '')
    console.log(`${input.title}: ${column.label} ${output}: authored labels shown ${found}`)
    return `<tr><td>${escape(column.label)}</td><td>${output}</td><td class="${missing?.length || literal ? 'lost' : ''}">${escape(found)}</td>${CHECKLIST.map(() => '<td contenteditable="true"></td>').join('')}</tr>`
  }).join('')
  return `<section id="${escape(name)}"><h2>${escape(input.title)}${input.url ? ` — <a href="${escape(input.url)}">${escape(input.url)}</a>` : ''}</h2>
${input.real ? '' : '<p class="notreal">NOT A REAL DIAGRAM: this panel decides nothing.</p>'}<pre class="src">${escape(input.source)}</pre>
<h3>Faithfulness, before any placement judgement</h3>
<table><tr><th>renderer</th><th>output</th><th>authored labels shown (checked)</th>${CHECKLIST.map(item => `<th>${escape(item)} (fill in)</th>`).join('')}</tr>${faithfulness}</table>
<div class="row">${columns.map(figure).join('')}</div>
<div class="row">${columns.filter(column => column.terminal).map(terminal).join('')}</div></section>`
}

const CSS = `body{font-family:system-ui,sans-serif;margin:16px;color:#111;background:#fff}h1{font-size:20px}h2{font-size:16px;margin:8px 0}h3{font-size:14px;margin:10px 0 4px}
.note{color:#555;font-size:13px}.skip{color:#a50;font-size:13px}.notreal{color:#fff;background:#b00;padding:6px;font-weight:700}
.src{font:12px/1.3 monospace;background:#f4f4f4;padding:6px;display:inline-block}
table{border-collapse:collapse;font-size:12px}td,th{border:1px solid #ccc;padding:3px 6px;text-align:left;vertical-align:top;max-width:520px}td.lost{color:#b00}td[contenteditable]{min-width:90px;background:#fffbe6}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start;margin-top:12px}figure{margin:0;border:1px solid #ccc;padding:6px}
figcaption{font-size:13px;font-weight:600;margin-bottom:4px}figure img{display:block;max-width:960px;max-height:900px}
.term{font:13px/1.17 'DejaVu Sans Mono',monospace;margin:0}.term .w{display:inline-block;width:2ch;text-align:center;overflow:hidden;vertical-align:top;height:1.17em}
.err{color:#b00;white-space:pre-wrap;max-width:420px;font-size:12px}section{margin-bottom:32px;border-bottom:2px solid #333;padding-bottom:16px}`
const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${body}</body></html>`
const header = `<h1>Reference comparison</h1><p class="note">Check faithfulness first: what each renderer keeps of what the author wrote. The other renderers are examples, not a spec and not exemplars; they are often wrong. Matching one is never a reason for a change: our reading of the real diagram and our real corpus decide (docs/contributing/diagram-quality.md).</p>${skipped.map(line => `<p class="skip">Skipped: ${escape(line)}</p>`).join('')}`
const sections = inputs.map(section)
writeFileSync(join(out, 'index.html'), page(header + sections.join('')))
for (const [i, input] of inputs.entries()) writeFileSync(join(out, `${input.name}.html`), page(sections[i]!))

if (browser) {
  const shot = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1800, height: 1000 } })
  for (const { name } of inputs) {
    await shot.goto(`file://${join(out, `${name}.html`)}`)
    await shot.screenshot({ path: join(out, `${name}.png`), fullPage: true })
  }
  await browser.close()
}
for (const line of skipped) console.log(`skipped: ${line}`)
console.log(`${join(out, 'index.html')}${browser ? ` and ${inputs.map(({ name }) => `${name}.png`).join(', ')}` : ''}`)
