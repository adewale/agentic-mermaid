import type { CellTextBlock, CellTextOptions } from '../../ascii/prepared-text.ts'
import type { SceneRole } from '../../scene/roles.ts'
import type { DisplayTextInput } from '../../shared/display-text.ts'
import type { PixelTextBlock, PixelTextOptions } from '../../shared/prepared-text.ts'

/** UTF-16 offsets in the one admitted source, start inclusive/end exclusive.
 * Missing means unavailable, never a fabricated empty source span.
 */
export interface SourceRange { start: number; end: number }

export interface IdentityEntry {
  id: string
  role: SceneRole
  classNames?: readonly string[]
  /** Dense table indices, not generated names or inferred id-prefix parents. */
  parent?: number
  from?: number
  to?: number
  source?: SourceRange
}

/** Identity is the pair (id, role), as with SceneOwner. The caller resolves
 * generated-id collisions before interning, using the current identity rules.
 * Admission supplies consistent metadata for each pair. Entries are owned
 * mutable values, retained by reference.
 */
export interface IdentityTable {
  source: string
  entries: IdentityEntry[]
  find(id: string, role: SceneRole): number | undefined
  intern(entry: IdentityEntry): number
}

export type TextUnit = 'px' | 'cell'
export type MeasuredText<Unit extends TextUnit> = Unit extends 'px' ? PixelTextBlock : CellTextBlock
export type MeasurementOptions<Unit extends TextUnit> = Unit extends 'px' ? PixelTextOptions : CellTextOptions

/** One table per admitted request and measurement execution/profile. Equal
 * display interpretation plus ALL measurement options reuse one entry; caller
 * data is owned after admission. Pixel metrics keep their
 * exact fractional values, runs, breaks and advances from preparePixelText;
 * they are not integer geometry. Cell metrics use prepareCellText separately.
 * DisplayTextInput preserves authored interpretation rather than reparsing
 * an already prepared label. The table's numeric index identifies measurement,
 * not a particular owner or placed occurrence of that text.
 */
export interface MeasuredTextTable<Unit extends TextUnit> {
  unit: Unit
  entries: MeasuredText<Unit>[]
  measure(input: DisplayTextInput, options: MeasurementOptions<Unit>): number
}
