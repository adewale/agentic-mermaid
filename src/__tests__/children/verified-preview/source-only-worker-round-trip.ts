// argv: the built-in family whose generated source-only worker entry to install.
// Modules load in the order a worker would import them.
import type { ValidDiagramMeta } from '../../../agent/types.ts'

type VerifiedEntry = typeof import('../../../browser-lazy/generated/verified/flowchart.ts')
const { default: install } = await import(`../../../browser-lazy/generated/verified/${process.argv[2]!}.ts`) as VerifiedEntry
const { getFamily } = await import('../../../agent/family-registry.ts')
const { normalizeMermaidSource } = await import('../../../mermaid-source.ts')
const descriptor = install()
// The context supplies only accessibility metadata, without comments or init directives.
const parse = (text: string) => {
  const source = normalizeMermaidSource(text)
  return descriptor.parse!({ source, lines: source.familyLines, envelopeLines: source.familyLines,
    opaqueSource: source.familyBody, canonicalSource: source.familyBody, meta: { accessibility: {} } as ValidDiagramMeta })
}
const parsed = parse(descriptor.example)
if (!parsed.ok) throw new Error('Source worker parse failed')
const serialized = descriptor.serialize!(parsed.value), reparsed = parse(serialized)
if (descriptor.id === 'state' && descriptor.renderSource!(parsed.value) !== 'canonical') {
  throw new Error('State must retain authored paint order')
}
console.log(JSON.stringify({ mutation: descriptor.capabilityEvidence.find(cell => cell.capability === 'mutation')!.state,
  mutable: typeof descriptor.mutate === 'function', registered: getFamily(descriptor.id) === descriptor,
  typed: parsed.value.kind === descriptor.id,
  roundTrip: reparsed.ok && descriptor.serialize!(reparsed.value) === serialized }))
