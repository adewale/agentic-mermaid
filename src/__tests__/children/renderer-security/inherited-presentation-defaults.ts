// env: AGENTIC_MERMAID_SCENE_ASSERTIONS ('0' | '1') and SVG_DEFAULT_PHASE
// ('control' | 'cold' | 'warm').
const { renderMermaidSVGWithReceipt, applyOutputSecurityPolicy } = await import('../../../index.ts')
const { sceneAssertionsEnabled } = await import('../../../scene/assertions.ts')
const expected = process.env.AGENTIC_MERMAID_SCENE_ASSERTIONS
if (!['0', '1'].includes(expected!) || sceneAssertionsEnabled() !== (expected === '1')) throw new Error('actual child Scene mode differs')
console.log('SVG_DEFAULT_MODE ' + JSON.stringify({ actual: sceneAssertionsEnabled(), expected }))
const source = 'sequenceDiagram\n  A->>B: Hello 🚀 é'
const render = () => renderMermaidSVGWithReceipt(source, { embedFontImport: false })
const phase = process.env.SVG_DEFAULT_PHASE
if (phase === 'warm') render()
const prior = Object.getOwnPropertyDescriptor(Object.prototype, 'fallback')
if (prior) throw new Error('preexisting fallback in isolated child')
let artifact: ReturnType<typeof render> | undefined
try {
  if (phase !== 'control') Object.defineProperty(Object.prototype, 'fallback', { value: 'inherited', configurable: true, writable: true })
  artifact = render()
} finally { delete (Object.prototype as { fallback?: unknown }).fallback }
if (Object.getOwnPropertyDescriptor(Object.prototype, 'fallback')) throw new Error('prototype not restored')
const secured = applyOutputSecurityPolicy(artifact.svg, 'strict')
if (secured.svg !== artifact.svg || secured.diagnostics.length) throw new Error('secured output differs')
// Standard FNV-1a over JSON's UTF-16 code units, independently of the
// production two-lane implementation and including an astral label.
const text = JSON.stringify(artifact.svg)
let hash = 0xcbf29ce484222325n
for (let index = 0; index < text.length; index++) hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n)
if (artifact.receipt.graphicalProjectionDigest !== 'fnv1a64:' + hash.toString(16).padStart(16, '0')) throw new Error('receipt does not bind secured output')
console.log('SVG_DEFAULT_ARTIFACT ' + JSON.stringify(artifact))
