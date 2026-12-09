/**
 * Frame timing. A GIF has no time resolution below one frame, so all positions here are either a
 * time in ms or a frame index, and a "range" is always a whole number of frames.
 */

export interface Timeline {
  /** Per-frame delay in ms (already browser-normalised, see `normalizeDelayMs`). */
  delaysMs: number[]
  /** `starts[i]` = ms at which frame `i` starts; `starts[n]` = total duration. */
  starts: number[]
  durationMs: number
}

/** Inclusive range of frame indices. */
export interface FrameRange {
  first: number
  last: number
}

export function buildTimeline(delaysMs: number[]): Timeline {
  const starts = [0]
  for (const d of delaysMs) starts.push(starts[starts.length - 1]! + d)
  return { delaysMs, starts, durationMs: starts[starts.length - 1]! }
}

export const fullRange = (frameCount: number): FrameRange => ({ first: 0, last: frameCount - 1 })

/** The frame shown at absolute time `ms` (clamped to the first / last frame). */
export function frameAtTime(tl: Timeline, ms: number): number {
  const n = tl.delaysMs.length
  if (ms <= 0) return 0
  if (ms >= tl.durationMs) return n - 1
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (tl.starts[mid]! <= ms) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Length in ms of the frames `range.first … range.last`. */
export function rangeDurationMs(tl: Timeline, range: FrameRange): number {
  return tl.starts[range.last + 1]! - tl.starts[range.first]!
}

/**
 * Playback position → frame, looping inside `range`. `elapsedMs` counts from the start of the
 * range and may exceed its length (it wraps around) or be negative (it wraps backwards).
 */
export function frameAtElapsed(tl: Timeline, range: FrameRange, elapsedMs: number): number {
  const length = rangeDurationMs(tl, range)
  const t = ((elapsedMs % length) + length) % length
  return Math.min(range.last, frameAtTime(tl, tl.starts[range.first]! + t))
}
