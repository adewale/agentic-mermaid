import type { CellTextBlock, CellTextOptions } from '../../ascii/prepared-text.ts'
import type { SceneRole } from '../../scene/roles.ts'
import type { DisplayTextInput } from '../../shared/display-text.ts'
import type { PixelTextBlock, PixelTextOptions } from '../../shared/prepared-text.ts'

/** UTF-16 offsets in the one admitted source, start inclusive/end exclusive.
 * Missing means unavailable, never a fabricated empty source span.
 */
export interface SourceRange { readonly start: number; readonly end: number }

export interface IdentityEntry {
  readonly id: string
  readonly role: SceneRole
  readonly classNames?: readonly string[]
  /** Dense table indices, not generated names or inferred id-prefix parents. */
  readonly parent?: number
  readonly from?: number
  readonly to?: number
  readonly source?: SourceRange
}

/** Identity is the pair (id, role), as with SceneOwner. The caller resolves
 * generated-id collisions before interning, using the current identity rules.
 * A repeated identity must agree on metadata; conflicting ownership is an
 * error, not a last-writer overwrite. Entries are retained immutable values.
 */
export interface IdentityTable {
  readonly source: string
  readonly entries: readonly IdentityEntry[]
  find(id: string, role: SceneRole): number | undefined
  intern(entry: IdentityEntry): number
}

export type TextUnit = 'px' | 'cell'
export type MeasuredText<Unit extends TextUnit> = Unit extends 'px' ? PixelTextBlock : CellTextBlock
export type MeasurementOptions<Unit extends TextUnit> = Unit extends 'px' ? PixelTextOptions : CellTextOptions

/** One table per admitted request and measurement execution/profile. Equal
 * display interpretation plus ALL measurement options reuse one entry; caller
 * mutation cannot change a retained key or block. Pixel metrics keep their
 * exact fractional values, runs, breaks and advances from preparePixelText;
 * they are not integer geometry. Cell metrics use prepareCellText separately.
 * DisplayTextInput preserves authored interpretation rather than reparsing
 * an already prepared label. The table's numeric index identifies measurement,
 * not a particular owner or placed occurrence of that text.
 */
export interface MeasuredTextTable<Unit extends TextUnit> {
  readonly unit: Unit
  readonly entries: readonly MeasuredText<Unit>[]
  measure(input: DisplayTextInput, options: MeasurementOptions<Unit>): number
}
