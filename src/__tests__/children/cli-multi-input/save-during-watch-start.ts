import { readFileSync, writeFileSync } from 'node:fs'
import { runCli } from '../../../cli/index.ts'

// Save synchronously at the selected stderr write. An external reader might
// let startup finish before it gets scheduled, hiding an unarmed watcher.
const [input, output, checkpoint] = process.argv.slice(2) as [string, string, string]
const write = process.stderr.write.bind(process.stderr)
let saved = false
process.stderr.write = (chunk: string | Uint8Array) => {
  const line = String(chunk)
  const result = write(line)
  if (!saved && line.startsWith(checkpoint)) {
    process.stdout.write(readFileSync(output))
    writeFileSync(input, 'flowchart TD\n  accTitle: Changed\n  A --> B')
    saved = true
  } else if (saved && line.startsWith('rendered →')) {
    process.exit(0)
  }
  return result
}
const code = await runCli(['render', input, '--watch', '--format', 'svg', '--output', output])
if (code !== 0) process.exit(code)
setTimeout(() => process.exit(1), 2_000)
