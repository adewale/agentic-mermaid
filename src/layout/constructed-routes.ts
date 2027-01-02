// The constructed-route records, kept apart from the bundle and lane
// producers that write them: a layout result written from the Basalt slab
// takes its edges' records over, so this stays in the shared browser core
// while the producers load only with the graph families.
import type { BundleRouteGeometry } from './bundle-routes.ts'

export const constructedBundleRoutes = new WeakMap<object, BundleRouteGeometry>()

/** A copy of a constructed route keeps its ownership, so it is audited
 * exactly like the route it was copied from. Ownership stays bound to the
 * copied ink: moving its interior still drops it. */
export function transferConstructedBundleRoute(source: object, copy: object): void {
  const owned = constructedBundleRoutes.get(source)
  if (owned) constructedBundleRoutes.set(copy, owned)
}
