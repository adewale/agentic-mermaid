// @ts-check
// Copied into the consumer directory, so the bare specifiers resolve to the
// installed package. env: AM_FUZZ_INPUT, a JSON file of { inputs, pngInputs }.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
/** @type {{ inputs: string[], pngInputs: Array<{ source: string, options: import('agentic-mermaid/agent').PngOptions }> }} */
const { inputs, pngInputs } = JSON.parse(readFileSync(String(process.env.AM_FUZZ_INPUT), 'utf8'))
const base = await import('agentic-mermaid')
const agent = await import('agentic-mermaid/agent')
const core = await import('agentic-mermaid/agent/core')
const resolved = {
  baseSvg: typeof base.renderMermaidSVG, baseAscii: typeof base.renderMermaidASCII, baseStyles: typeof base.knownStyleDescriptors,
  agentVerify: typeof agent.verifyMermaid, agentSvg: typeof agent.renderMermaidSVG, agentPng: typeof agent.renderMermaidPNG,
  // The core entry omits PNG; the probe reports what it actually exports.
  coreVerify: typeof core.verifyMermaid, coreSvg: typeof core.renderMermaidSVG, corePng: typeof /** @type {Record<string, unknown>} */ (core).renderMermaidPNG,
}
const { verifyMermaid, renderMermaidSVG, renderMermaidASCII, renderMermaidPNG } = agent
const sha = (/** @type {string | Uint8Array} */ s) => createHash('sha256').update(s).digest('hex')
const tag = (/** @type {() => unknown} */ fn) => { try { return sha(String(fn())) } catch { return 'THREW' } }
const results = inputs.map((src) => {
  const parsed = agent.parseRegisteredMermaid(src)
  const r = {
    kind: parsed.ok ? parsed.value.body.kind : 'THREW',
    layout: tag(() => JSON.stringify(verifyMermaid(src).layout ?? null)),
    svg: tag(() => renderMermaidSVG(src)),
    ascii: tag(() => renderMermaidASCII(src)),
  }
  return r
})
const pngResults = pngInputs.map(({ source, options }) => {
  const png = renderMermaidPNG(source, options)
  const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  return {
    sha256: sha(png), length: png.length, signature: [...png.subarray(0, 8)],
    ihdr: bytes.toString('ascii', 12, 16), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
  }
})
process.stdout.write(JSON.stringify({ resolved, results, pngResults }))
