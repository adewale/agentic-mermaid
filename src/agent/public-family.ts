import { isOwnedFamily } from '../experimental/owned-family.ts'
import { markHandedOut } from '../shared/handed-out.ts'
import { freezePreparedText } from '../shared/prepared-text.ts'
import type { FamilyId } from './types.ts'
import { getFamily as installedFamily, type FamilyDescriptor } from './families.ts'

// One public descriptor for each installed one, so asking twice gives the same.
const published = new WeakMap<FamilyDescriptor, FamilyDescriptor>()

/** The registered descriptor of a family; for a built-in one, a published copy
 * whose layout and Scene hooks are not the installed functions. A host may
 * call those hooks, or wrap them in a family of its own. Their results carry
 * prepared text that our own stages share unfrozen, so here, where they leave
 * our code, that text is frozen, and a layout is marked as a host's to edit. */
export function getFamily(kind: FamilyId | string): FamilyDescriptor | undefined {
  const installed = installedFamily(kind)
  if (!installed || !isOwnedFamily(installed)) return installed
  let family = published.get(installed)
  if (!family) {
    const { layout, lowerScene } = installed
    family = Object.freeze({
      ...installed,
      ...(layout ? { layout: ctx => { const result = freezePreparedText(layout(ctx)); markHandedOut('positioned' in result ? result.positioned : result); return result } } : {}),
      ...(lowerScene ? { lowerScene: ctx => freezePreparedText(lowerScene(ctx)) } : {}),
    } satisfies FamilyDescriptor)
    published.set(installed, family)
  }
  return family
}
