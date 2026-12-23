import type { FamilyDescriptor } from '../agent/family-registry.ts'

// Exact first-party descriptor identities. Replacement and extension hooks
// cannot acquire private cache ownership by copying a built-in lowering hook.
// Both installers construct fresh plain frozen snapshots before enrollment.
const owned = new WeakSet<object>()
export function enrollOwnedFamily(descriptor: object): void { owned.add(descriptor) }
export function isOwnedFamily(descriptor: object): boolean { return owned.has(descriptor) }

// First-party request normalizers that read the diagram itself (its text or
// accessibility fields), not only its configuration. Their result belongs to
// one source, so request resolution never shares it between sources.
type RequestNormalizer = NonNullable<FamilyDescriptor['normalizeRequest']>
const diagramReadingNormalizers = new WeakSet<RequestNormalizer>()
export function normalizerReadsDiagram(normalize: RequestNormalizer): RequestNormalizer {
  diagramReadingNormalizers.add(normalize)
  return normalize
}
export function requestNormalizationReadsDiagram(family: FamilyDescriptor): boolean {
  return family.normalizeRequest !== undefined && diagramReadingNormalizers.has(family.normalizeRequest)
}

// A public layout hook supplies complete geometry. Internal projection and
// drawing can share a smaller artifact when the family supports one.
type Layout = NonNullable<FamilyDescriptor['layout']>
const drawings = new WeakMap<Layout, Layout>()
export function withDrawingLayout(layout: Layout, drawing: Layout): Layout {
  drawings.set(layout, drawing)
  return layout
}
export function drawingLayoutOf(family: FamilyDescriptor): Layout | undefined {
  return isOwnedFamily(family) && family.layout ? drawings.get(family.layout) : undefined
}
