// ============================================================================
// compare:references — draw a real diagram with ours and the pinned reference
// renderers side by side, for a judgement call about a placement gap.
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
// The other renderers are examples, not a spec: see "Judgement calls" in
// docs/contributing/diagram-quality.md. The report is a generated artifact
// (reports/ is gitignored); nothing gates on it.
//
//   bun run compare:references <file.mmd>... [--out dir] [--width cells]
//   (MERMAID_REFERENCE_DIR, PELE_DIR, ZOMBIE_MERMAID_DIR, BEAUTIFUL_MERMAID_DIR
//   and CHROMIUM_EXECUTABLE override where each is found)
// ============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { renderMermaidASCII, renderMermaidSVG } from '../../src/index.ts'
import { headCommit, MERMAID_PIN, mermaidReferenceDirectory, REFERENCES, referenceDirectory, ROOT } from './references.ts'

const args = process.argv.slice(2)
const option = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args.splice(i, 2)[1] : undefined }
const out = resolve(option('--out') ?? join(ROOT, 'reports', 'compare-references'))
const width = option('--width')
const files = args.map(file => resolve(file))
if (!files.length || files.some(file => !file.endsWith('.mmd') || !existsSync(file))) {
  console.error('usage: compare:references <file.mmd>... [--out dir] [--width cells]')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const nameOf = (file: string) => basename(file, '.mmd')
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
for (const file of files) {
  const source = readFileSync(file, 'utf8')
  try { writeFileSync(join(out, `${nameOf(file)}.ours.svg`), renderMermaidSVG(source, { embedFontImport: false })) }
  catch (error) { writeFileSync(join(out, `${nameOf(file)}.ours.svg.err.txt`), message(error)) }
  try { writeFileSync(join(out, `${nameOf(file)}.ours.txt`), renderMermaidASCII(source, { colorMode: 'none', ...width ? { targetWidth: Number(width) } : {} })) }
  catch (error) { writeFileSync(join(out, `${nameOf(file)}.ours.terminal.err.txt`), message(error)) }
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
  for (const file of files) {
    const result = await page.evaluate(async ({ source, id }) => {
      try { return { svg: (await (globalThis as unknown as { mermaid: { render(id: string, source: string): Promise<{ svg: string }> } }).mermaid.render(id, source)).svg } }
      catch (error) { return { error: String((error as Error)?.message ?? error) } }
    }, { source: readFileSync(file, 'utf8'), id: `m${nameOf(file).replace(/\W/g, '')}` })
    if (result.svg) writeFileSync(join(out, `${nameOf(file)}.mermaid.svg`), result.svg)
    else writeFileSync(join(out, `${nameOf(file)}.mermaid.svg.err.txt`), result.error ?? 'no SVG')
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

// An SVG drawn as an image needs a size: set it from the viewBox.
const sized = (svg: string) => svg.replace(/<svg\b[^>]*>/, tag => {
  const box = tag.match(/viewBox="([^"]+)"/)?.[1]?.trim().split(/[\s,]+/).map(Number)
  if (!box || box.length !== 4 || !box.every(Number.isFinite)) return tag
  // Keep the root style (some renderers declare their palette there) and
  // override only its sizing.
  const size = `max-width:none;width:${box[2]}px;height:${box[3]}px`
  const unsized = tag.replace(/\s(width|height)="[^"]*"/g, '').replace(/^<svg/, `<svg width="${box[2]}" height="${box[3]}"`)
  return /\sstyle="/.test(unsized) ? unsized.replace(/\sstyle="([^"]*)"/, (_, style: string) => ` style="${style.replace(/;?\s*$/, ';')}${size}"`) : unsized.replace(/^<svg/, `<svg style="${size}"`)
})
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// Wide graphemes take two cells: give each one a 2ch box so columns line up.
const cells = (text: string) => [...text].map(ch => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u.test(ch) ? `<span class="w">${escape(ch)}</span>` : escape(ch)).join('')
const lineWidth = (text: string) => Math.max(0, ...text.split('\n').map(line => [...line.trimEnd()].reduce((n, ch) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1), 0)))

function section(file: string): string {
  const name = nameOf(file)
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
  return `<section id="${escape(name)}"><h2>${escape(basename(file))}</h2><pre class="src">${escape(readFileSync(file, 'utf8'))}</pre>
<div class="row">${columns.map(figure).join('')}</div>
<div class="row">${columns.filter(column => column.terminal).map(terminal).join('')}</div></section>`
}

const CSS = `body{font-family:system-ui,sans-serif;margin:16px;color:#111;background:#fff}h1{font-size:20px}h2{font-size:16px;margin:8px 0}
.note{color:#555;font-size:13px}.skip{color:#a50;font-size:13px}
.src{font:12px/1.3 monospace;background:#f4f4f4;padding:6px;display:inline-block}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start;margin-top:12px}figure{margin:0;border:1px solid #ccc;padding:6px}
figcaption{font-size:13px;font-weight:600;margin-bottom:4px}figure img{display:block;max-width:960px;max-height:900px}
.term{font:13px/1.17 'DejaVu Sans Mono',monospace;margin:0}.term .w{display:inline-block;width:2ch;text-align:center;overflow:hidden;vertical-align:top;height:1.17em}
.err{color:#b00;white-space:pre-wrap;max-width:420px;font-size:12px}section{margin-bottom:32px;border-bottom:2px solid #333;padding-bottom:16px}`
const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${body}</body></html>`
const header = `<h1>Reference comparison</h1><p class="note">The other renderers are examples, not a spec: adopt a rule only if it holds on our real corpus (docs/contributing/diagram-quality.md).</p>${skipped.map(line => `<p class="skip">Skipped: ${escape(line)}</p>`).join('')}`
const sections = files.map(section)
writeFileSync(join(out, 'index.html'), page(header + sections.join('')))
for (const [i, file] of files.entries()) writeFileSync(join(out, `${nameOf(file)}.html`), page(sections[i]!))

if (browser) {
  const shot = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1800, height: 1000 } })
  for (const file of files) {
    await shot.goto(`file://${join(out, `${nameOf(file)}.html`)}`)
    await shot.screenshot({ path: join(out, `${nameOf(file)}.png`), fullPage: true })
  }
  await browser.close()
}
for (const line of skipped) console.log(`skipped: ${line}`)
console.log(`${join(out, 'index.html')}${browser ? ` and ${files.map(file => `${nameOf(file)}.png`).join(', ')}` : ''}`)
