// Usage: bun run shots.ts <out-dir> <label>   (serves ./website/public)
import { chromium, type Page } from 'playwright'
import { join, normalize, extname } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
const [outDir, label] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const SITE = join(process.cwd(), 'website', 'public')
const server = Bun.serve({ port: 4721, fetch(req) {
  const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
  let abs = normalize(join(SITE, rel && !rel.endsWith('/') ? rel : rel + 'index.html'))
  if (!existsSync(abs)) abs = normalize(join(SITE, rel, 'index.html'))
  if (!existsSync(abs)) return new Response('nf', { status: 404 })
  const t: any = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
  return new Response(Bun.file(abs), { headers: { 'content-type': t[extname(abs)] ?? 'application/octet-stream' } })
} })
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
const verified = (p: Page) => p.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#export-svg-btn')!.disabled)
async function blueprintDefault(clock = false) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2, colorScheme: 'light' })
  if (clock) await page.clock.install()
  await page.goto('http://localhost:4721/editor/', { waitUntil: 'networkidle' })
  await page.click('#style-dropdown-btn'); await page.click('.theme-dropdown-item[data-style="blueprint"]')
  await page.click('#theme-dropdown-btn'); await page.click('.theme-dropdown-item[data-theme=""]')
  if (clock) await page.clock.runFor(2000)
  await verified(page)
  await page.click('#settings-btn')
  await page.waitForSelector('#config-view:not([hidden])')
  return page
}
const shot = async (page: Page, name: string, settle = true) => {
  if (settle) await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'))
  await page.screenshot({ path: join(outDir, `${name}-${label}.png`), clip: { x: 350, y: 50, width: 740, height: 480 } })
}
const swatches = (page: Page) => page.evaluate(() => Object.fromEntries(['bg', 'fg', 'surface'].map(k => [k, document.getElementById(`cfg-${k}-label`)!.textContent])))

// A: render error with unchanged settings
{ const page = await blueprintDefault()
  await page.fill('#code-editor', 'flowchart TD\n  A --> B[')
  await page.waitForFunction(() => document.getElementById('status-text')!.textContent === 'Error')
  console.log('A error swatches', await swatches(page))
  await shot(page, 'a-render-error'); await page.close() }

// B: Clear an override, captured before the debounced render runs
{ const page = await blueprintDefault(true)
  await page.click('.color-edit-btn[data-cfg="bg"]')
  await page.click('.color-swatch-btn[data-color="#f44336"], .color-swatch-btn[title="#f44336"]').catch(async () => {
    await page.evaluate(() => (Array.from(document.querySelectorAll<HTMLElement>('.color-swatch-btn')).find(b => /f44336/i.test(b.outerHTML)))!.click())
  })
  await page.clock.runFor(2000); await verified(page)
  await page.clock.runFor(1000)
  await page.click('#color-clear-btn')
  console.log('B pending swatches', await swatches(page), await page.locator('.color-edit-btn[data-cfg="bg"]').getAttribute('title'))
  await shot(page, 'b-clear-pending', false)
  console.log('B still pending after shot', await swatches(page))
  await page.clock.runFor(2000); await verified(page)
  console.log('B settled swatches', await swatches(page))
  await page.close() }

// C: open the picker on a slot with no override
{ const page = await blueprintDefault()
  await page.click('.color-edit-btn[data-cfg="bg"]')
  await page.waitForSelector('#color-popup[aria-hidden="false"]')
  console.log('C native value', await page.inputValue('#color-native-input'))
  await shot(page, 'c-picker-open'); await page.close() }

await browser.close(); server.stop(true)
