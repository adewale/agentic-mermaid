/** The largest coordinate or size, in user units, a Scene may hold. Padding
 * and spacing are bounded by it at admission: a larger gap cannot fit any
 * drawing it widens, and far larger ones exhaust memory before the Scene's own
 * check runs. This module imports nothing, so every entry can carry it. */
export const SCENE_MAX_EXTENT = 1_000_000
