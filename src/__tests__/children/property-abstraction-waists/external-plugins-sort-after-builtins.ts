import '../../fc-seed.preload.ts'
import fc from 'fast-check'
import { fcParameters } from '../../helpers/fc-parameters.ts'
import { BUILTIN_FAMILY_METADATA, getFamily, knownFamilies, type FamilyDescriptor } from '../../../agent/families.ts'
import { registerFamily } from '../../../agent/family-registration.ts'

const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('')
const builtin: string[] = BUILTIN_FAMILY_METADATA.map(f => f.id)
if (knownFamilies().some(id => !builtin.includes(id))) throw new Error('unexpected preinstalled extension')
for (const { id } of BUILTIN_FAMILY_METADATA) {
  const family = getFamily(id)
  for (const hook of ['parse', 'serialize', 'mutate', 'layout', 'projectPositioned', 'lowerScene', 'renderAscii'] as const) {
    if (typeof family?.[hook] !== 'function') throw new Error(id + ' exposed partial hook state: ' + hook)
  }
}
const seen = new Set<string>()
const idArb = fc.uniqueArray(
  fc.array(fc.constantFrom(...chars), { minLength: 1, maxLength: 6 }).map(xs => xs.join('')),
  { minLength: 1, maxLength: 6 },
)

fc.assert(fc.property(idArb, ids => {
  for (const id of ids) {
    const familyId = `family:test/${id}` as const
    if (seen.has(familyId)) continue
    seen.add(familyId)
    // Registration admits a plugin that omits semanticChannels.
    const descriptor: Omit<FamilyDescriptor, 'semanticChannels'> = {
      contractVersion: 2,
      identity: { id: familyId, kind: 'family', version: '1.0.0', compatibility: { core: '^0.6.0' }, provenance: { owner: 'property-test', source: 'test' } },
      id: familyId,
      label: familyId,
      example: 'test-' + id + '\n  example payload',
      headers: ['test-' + id],
      aliases: [],
      maturity: 'experimental',
      collisionPriority: 0,
      detect: line => line === 'test-' + id,
      semanticRoles: [],
      scenePrimitiveEvidence: [],
      capabilityEvidence: [
        { capability: 'detection', state: 'native', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'source-preservation', state: 'source-preserved', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'parse', state: 'source-preserved', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'serialize', state: 'source-preserved', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'mutation', state: 'diagnosed', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'verify', state: 'diagnosed', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'layout', state: 'absent', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'scene', state: 'absent', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'svg', state: 'absent', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
        { capability: 'terminal', state: 'absent', evidence: ['src/__tests__/property-abstraction-waists.test.ts'] },
      ],
    }
    registerFamily(descriptor as FamilyDescriptor)
  }
  const got = knownFamilies()
  const head = got.slice(0, builtin.length)
  const tail = got.slice(builtin.length)
  const expectedTail = Array.from(seen).sort()
  if (JSON.stringify(head) !== JSON.stringify(builtin)) {
    throw new Error('built-in order drifted: ' + JSON.stringify(head))
  }
  if (JSON.stringify(tail) !== JSON.stringify(expectedTail)) {
    throw new Error('external order drifted: ' + JSON.stringify({ tail, expectedTail }))
  }
}), fcParameters({ numRuns: 25 }))
