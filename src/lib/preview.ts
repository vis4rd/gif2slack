/**
 * Preview frames are decoded once and kept in memory as bitmaps. This picks how much to shrink them
 * so even a long GIF fits a fixed memory budget.
 */

/** Longest side of a preview bitmap. The stage shows the GIF at about this size at most. */
export const PREVIEW_MAX_SIDE = 480
/** Total memory for all preview bitmaps (RGBA, 4 bytes per pixel). */
export const PREVIEW_MAX_BYTES = 128 * 1024 * 1024
/** Below this the preview would be unrecognisable; memory use may exceed the budget instead. */
export const PREVIEW_MIN_SCALE = 0.1

/** Scale factor (≤ 1: previews are never enlarged) for `frames` frames of `width × height`. */
export function previewScale(width: number, height: number, frames: number): number {
  const bySide = PREVIEW_MAX_SIDE / Math.max(width, height)
  const byMemory = Math.sqrt(PREVIEW_MAX_BYTES / (4 * width * height * Math.max(1, frames)))
  return Math.max(PREVIEW_MIN_SCALE, Math.min(1, bySide, byMemory))
}
