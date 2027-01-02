import type { FamilyId } from '../agent/types.ts'

export type AsciiWidthErrorReason = 'UNBREAKABLE_GRAPHEME' | 'MINIMUM_GEOMETRY' | 'INVALID_WIDTH'

/** A terminal render that cannot fit its width bound. `requiredWidth` is a
 * width at which the same request (same source and options, that bound
 * changed) renders: the renderer checks it by rendering again, up to 64
 * times, before the error reaches the caller. It need not be the narrowest
 * such width. */
export class AsciiWidthError extends Error {
  readonly requestedWidth: number
  readonly requiredWidth: number
  readonly family: FamilyId
  readonly reason: AsciiWidthErrorReason
  readonly code = 'ASCII_TARGET_WIDTH_IMPOSSIBLE'
  constructor(
    requestedWidth: number,
    requiredWidth: number,
    family: FamilyId,
    reason: AsciiWidthErrorReason,
  ) {
    super(
      `Cannot render ${family} within ${requestedWidth} terminal cells; required width is ${requiredWidth} (${reason}).`,
    )
    this.requestedWidth = requestedWidth
    this.requiredWidth = requiredWidth
    this.family = family
    this.reason = reason
    this.name = 'AsciiWidthError'
  }
}
