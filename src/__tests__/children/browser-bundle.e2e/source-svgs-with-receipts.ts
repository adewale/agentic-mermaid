// stdin: JSON array of { source, options } inputs. stdout: base64 of the
// raw-deflated V8 serialization of each render or its error.
import type { RenderOptions } from '../../../types.ts'

const { serialize } = await import('node:v8')
const { deflateRawSync } = await import('node:zlib')
const { renderMermaidSVGWithReceipt } = await import('../../../index.ts')
const inputs = JSON.parse(await Bun.stdin.text()) as Array<{ source: string; options?: Omit<RenderOptions, 'onConfigDiagnostic'> }>
const output = inputs.map(({ source, options }) => {
  try {
    const diagnostics: unknown[] = []
    const rendered = renderMermaidSVGWithReceipt(source, {
      ...options, onConfigDiagnostic: value => diagnostics.push(value),
    })
    return { rendered, diagnostics }
  } catch (error) {
    return { error, errorFields: error instanceof Error ? { ...error, name: error.name } : undefined }
  }
})
process.stdout.write(deflateRawSync(serialize(output)).toString('base64'))
