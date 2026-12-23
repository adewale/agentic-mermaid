// Usage: bun junit-failures.ts <junit.xml> <console.log> <prefix>
// Writes <prefix>.failures (sorted unique failing test names, "file > describe > test")
// and <prefix>.details (name \t type \t first error lines), and prints "pass fail error" counts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const [xmlPath, logPath, prefix] = process.argv.slice(2)
const unescape = (s: string) => s.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const attr = (tag: string, name: string) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? unescape(m[1]!) : '' }

const failures = new Map<string, { type: string; head: string }>()
if (xmlPath && existsSync(xmlPath)) {
  const xml = readFileSync(xmlPath, 'utf8')
  const stack: string[] = []
  const re = /<testsuite\b[^>]*>|<\/testsuite>|<testcase\b[^>]*?\/>|<testcase\b[^>]*>([\s\S]*?)<\/testcase>/g
  for (let m: RegExpExecArray | null; (m = re.exec(xml));) {
    const tag = m[0]
    if (tag.startsWith('</testsuite')) { stack.pop(); continue }
    if (tag.startsWith('<testsuite')) { stack.push(attr(tag, 'name')); continue }
    const open = tag.match(/<testcase\b[^>]*>/)![0]
    const body = m[1] ?? ''
    const f = body.match(/<failure\b([^>]*?)(?:\/>|>([\s\S]*?)<\/failure>)/)
    if (!f) continue
    const name = [...stack, attr(open, 'name')].filter(Boolean).join(' > ')
    const type = attr(f[0], 'type')
    const text = unescape(f[2] ?? attr(f[0], 'message')).split('\n').map(l => l.trim()).filter(Boolean)
    // Child-process assertions arrive as a diff of the child's stderr: surface its error and location.
    const nested = text.filter(l => /^\+\s*(?:\w*Error\b|error:)/.test(l)).slice(0, 2)
    const where = text.find(l => /^\+?\s*at .*\/(?:src|eval|scripts|e2e)\//.test(l) && !/expect|node_modules/.test(l))
    const head = nested.length ? [text[0], ...nested, ...(where ? [where] : [])] : text.slice(0, 4)
    failures.set(name, { type, head: head.join(' | ').replace(/\/tmp\/claude-0\/s\/\d+\/scratchpad\/ci\/[^/]+\//g, '').slice(0, 500) })
  }
}

let pass = '?', fail = '?', errors = '0'
if (logPath && existsSync(logPath)) {
  const log = readFileSync(logPath, 'utf8')
  // Errors outside a test ("# Unhandled error between tests"): attribute to the preceding file header.
  const lines = log.split('\n')
  let file = '?'
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const h = l.match(/^(\S.*\.(?:test|spec)\.[cm]?[jt]sx?):$/)
    if (h) { file = h[1]!; continue }
    if (/^# Unhandled error/.test(l)) {
      const err = lines.slice(i + 1, i + 15).find(x => /^\w*error:|Error:/.test(x.trim())) ?? ''
      failures.set(`${file} > (unhandled error between tests)`, { type: 'UnhandledError', head: err.trim().slice(0, 400) })
    }
  }
  pass = log.match(/^\s*(\d+) pass$/m)?.[1] ?? '?'
  fail = log.match(/^\s*(\d+) fail$/m)?.[1] ?? '?'
  errors = log.match(/^\s*(\d+) errors?$/m)?.[1] ?? '0'
  if (pass === '?' && fail === '?') failures.set('(runner) no bun test summary: crashed or killed', { type: 'Runner', head: lines.filter(Boolean).slice(-3).join(' | ').slice(0, 400) })
}

const names = [...failures.keys()].sort()
writeFileSync(`${prefix}.failures`, names.map(n => `${n}\n`).join(''))
writeFileSync(`${prefix}.details`, names.map(n => `${n}\t${failures.get(n)!.type}\t${failures.get(n)!.head}\n`).join(''))
console.log(`pass=${pass} fail=${fail} errors=${errors} failing-names=${names.length}`)
