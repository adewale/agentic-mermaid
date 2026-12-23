// The constructed-route records, kept apart from the bundle and lane
// producers that write them: the position cache copies a record with every
// cached graph, so this stays in the shared browser core while the
// producers load only with the graph families.
import type { BundleRouteGeometry } from './bundle-routes.ts'

export const constructedBundleRoutes = new WeakMap<object, BundleRouteGeometry>()

/** A private snapshot copy of a constructed route keeps its ownership, so a
 * cached layout is audited exactly like the fresh one it was copied from.
 * Ownership stays bound to the copied ink: moving its interior still drops it. */
export function transferConstructedBundleRoute(source: object, copy: object): void {
  const owned = constructedBundleRoutes.get(source)
  if (owned) constructedBundleRoutes.set(copy, owned)
}
