import type { BrowserBuiltinFamilyId } from './generated/catalog.ts'

/** Families whose loader in the lazy entry fetches ELK beside the family
 * module (decision 92(6)). Nearly every State render asks for ELK once
 * placement first needs it, after the family module and render core have
 * arrived: one more round trip. The render still asks, and finds it fetched.
 * The lazy download report reads this set, as the metafile cannot say which
 * loader holds one of the entry's dynamic imports. */
export const ELK_WITH_FAMILY: ReadonlySet<BrowserBuiltinFamilyId> = new Set<BrowserBuiltinFamilyId>(['state'])
