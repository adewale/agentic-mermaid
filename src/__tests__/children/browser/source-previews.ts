// stdin: JSON array of { source, options } examples. stdout: base64 of the V8
// serialization of each strict preview's SVG, receipt and verification.
import type { RenderOptions } from '../../../types.ts'

const { serialize } = await import('node:v8')
await import('../../../index.ts')
const { renderAndVerifyMermaid } = await import('../../../agent/verify.ts')
const examples = JSON.parse(await Bun.stdin.text()) as Array<{ source: string; options: RenderOptions }>
const results = examples.map(({ source, options }) => {
  const result = renderAndVerifyMermaid(source, { ...options, security: 'strict', embedFontImport: false })
  return { svg: result.svg, receipt: result.receipt, verification: {
    ok: result.verification.ok, warnings: result.verification.warnings, checks: result.verification.checks,
  } }
})
process.stdout.write(serialize(results).toString('base64'))
