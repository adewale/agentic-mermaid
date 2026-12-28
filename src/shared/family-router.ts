// Runtime-neutral family detection seam.
//
// The complete built-in registry installs its resolver when `families.ts` is
// evaluated. Browser-lazy rendering supplies an already-loaded descriptor to
// the render contract instead, so source normalization and the common SVG core
// do not need to import every family hook merely to identify a header.

import { detectsFlowchartFamily, detectsStateFamily, detectsStateFamilyLoose } from './builtin-family-detection.ts'
export { detectsFlowchartFamily, detectsStateFamily, detectsStateFamilyLoose } from './builtin-family-detection.ts'
import type { FamilyDescriptor } from '../agent/families.ts'
import type { FamilyId } from '../agent/types.ts'
import { familyDirectiveEnds } from './accessibility-colon.ts'
import { compareCodePointStrings } from './deterministic-order.ts'
import { normalizeFamilyDetectionLine } from '../mermaid-source-wrapper.ts'
export { normalizeFamilyDetectionLine } from '../mermaid-source-wrapper.ts'

export type RegisteredFamilyResolver = (
  firstLine: string,
  mode?: 'strict' | 'loose',
) => FamilyDescriptor | null
export type RegisteredFamilyByIdResolver = (id: FamilyId | string) => FamilyDescriptor | undefined

let registeredFamilyResolver: RegisteredFamilyResolver | undefined
let registeredFamilyByIdResolver: RegisteredFamilyByIdResolver | undefined
const loadedFamilyDescriptors = new Map<FamilyId, FamilyDescriptor>()
let routingRevision = 0
/** Changes whenever family routing can change: an installed resolver, a loaded
 * descriptor, or the registry behind them. Registry-dependent results (source
 * normalization) are reusable only within one revision. */
export function familyRoutingRevision(): number { return routingRevision }
export function noteFamilyRoutingChange(): void { routingRevision++ }

export type CompatibilityGraphFamilyId = 'flowchart' | 'state'

export function detectCompatibilityGraphFamilyFromFirstLine(
  firstLine: string,
  mode: 'strict' | 'loose' = 'strict',
): CompatibilityGraphFamilyId | null {
  if (detectsFlowchartFamily(firstLine)) return 'flowchart'
  if (mode === 'loose' ? detectsStateFamilyLoose(firstLine) : detectsStateFamily(firstLine)) return 'state'
  return null
}

export function installRegisteredFamilyResolver(resolver: RegisteredFamilyResolver): void {
  registeredFamilyResolver = resolver
  routingRevision++
}

export function installRegisteredFamilyByIdResolver(resolver: RegisteredFamilyByIdResolver): void {
  registeredFamilyByIdResolver = resolver
  routingRevision++
}

/** Add one descriptor without importing the complete registry. This is
 * additive so concurrent async renders of different families cannot replace
 * one another's parser routing state. */
export function installLoadedFamilyDescriptor(descriptor: FamilyDescriptor): void {
  loadedFamilyDescriptors.set(descriptor.id, descriptor)
  routingRevision++
}

export function getInstalledFamilyDescriptor(id: FamilyId | string): FamilyDescriptor | undefined {
  return registeredFamilyByIdResolver?.(id) ?? loadedFamilyDescriptors.get(id as FamilyId)
}

export function detectInstalledFamilyDescriptorFromFirstLine(
  firstLine: string,
  mode: 'strict' | 'loose' = 'strict',
): FamilyDescriptor | null {
  const registered = registeredFamilyResolver?.(firstLine, mode)
  if (registered) return registered

  const line = normalizeFamilyDetectionLine(firstLine)
  const candidates = [...loadedFamilyDescriptors.values()].sort((a, b) =>
    b.collisionPriority - a.collisionPriority || compareCodePointStrings(a.id, b.id))
  return candidates.find(descriptor =>
    mode === 'loose'
      ? (descriptor.detectLoose ?? descriptor.detect)(line)
      : descriptor.detect(line)) ?? null
}

/** For each of `lines`, the last line of the statement that starts there, by
 * the rule of the installed family `firstLine` names (familyDirectiveEnds), when
 * the lines hold an accessibility directive a statement's text could hide. */
export function installedFamilyStatementEnds(firstLine: string, lines: readonly string[], capturedFamily?: FamilyDescriptor | null): readonly number[] | undefined {
  if (!lines.some(line => /acc(?:Title|Descr)/i.test(line))) return undefined
  const family = capturedFamily === undefined ? detectInstalledFamilyDescriptorFromFirstLine(firstLine, 'loose') : capturedFamily
  return familyDirectiveEnds(family, lines)
}

export function detectInstalledFamilyFromFirstLine(
  firstLine: string,
  mode: 'strict' | 'loose' = 'strict',
): FamilyId | null {
  return detectInstalledFamilyDescriptorFromFirstLine(firstLine, mode)?.id ?? null
}
