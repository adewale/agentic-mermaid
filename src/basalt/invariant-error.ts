/** A Basalt invariant that does not hold: the layout or drawing engine broke
 * a promise it makes to itself (an authored node it placed, an owner its
 * segments agree on, a marker resource it declared). It is an engine defect,
 * never the source's: src/agent/error-origin.ts attributes it to the engine,
 * so verify reports INTERNAL_ERROR rather than RENDER_FAILED (decision 94(6)).
 * A refusal of what the author wrote throws its own source error instead.
 * This module imports nothing, so every entry can carry it. */
export class BasaltInvariantError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'BasaltInvariantError'
  }
}
