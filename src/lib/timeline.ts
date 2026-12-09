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

// --- ranges -----------------------------------------------------------------------------------
//
// Frame boundaries are numbered 0 … n: boundary b is the moment frame b starts (boundary n is the
// end of the last frame). A range `{ first, last }` sits between boundary `first` (its start) and
// boundary `last + 1` (its end), so it always contains at least one frame.

/** Keep a range inside a GIF of `frameCount` frames (and make `first ≤ last`). */
export function clampRange(frameCount: number, range: FrameRange): FrameRange {
  const first = Math.min(Math.max(0, Math.trunc(range.first)), frameCount - 1)
  const last = Math.min(Math.max(first, Math.trunc(range.last)), frameCount - 1)
  return { first, last }
}

export function isFullRange(frameCount: number, range: FrameRange): boolean {
  return range.first === 0 && range.last === frameCount - 1
}

/** The frame boundary (0 … n) closest in time to `ms`; ties go to the earlier boundary. */
export function nearestBoundary(tl: Timeline, ms: number): number {
  const n = tl.delaysMs.length
  if (ms <= 0) return 0
  if (ms >= tl.durationMs) return n
  const i = frameAtTime(tl, ms)
  return ms - tl.starts[i]! <= tl.starts[i + 1]! - ms ? i : i + 1
}

/** Move the start of `range` to the boundary nearest `ms` (it can't pass the last frame). */
export function snapRangeStart(tl: Timeline, ms: number, range: FrameRange): FrameRange {
  return { first: Math.min(nearestBoundary(tl, ms), range.last), last: range.last }
}

/** Move the end of `range` to the boundary nearest `ms` (it can't go before the first frame). */
export function snapRangeEnd(tl: Timeline, ms: number, range: FrameRange): FrameRange {
  return { first: range.first, last: Math.max(nearestBoundary(tl, ms) - 1, range.first) }
}

/** Both ends from typed times; always at least one frame, even if `endMs ≤ startMs`. */
export function rangeFromTimes(tl: Timeline, startMs: number, endMs: number): FrameRange {
  const n = tl.delaysMs.length
  const start = Math.min(nearestBoundary(tl, startMs), n - 1)
  const end = Math.max(nearestBoundary(tl, endMs), start + 1)
  return { first: start, last: end - 1 }
}

/** Keyboard: move the start by `delta` frames. */
export function stepRangeStart(range: FrameRange, delta: number): FrameRange {
  return { first: Math.min(Math.max(0, range.first + delta), range.last), last: range.last }
}

/** Keyboard: move the end by `delta` frames. */
export function stepRangeEnd(frameCount: number, range: FrameRange, delta: number): FrameRange {
  return { first: range.first, last: Math.min(Math.max(range.first, range.last + delta), frameCount - 1) }
}

export interface RangeSummary {
  startMs: number
  endMs: number
  durationMs: number
  frames: number
}

export function summarizeRange(tl: Timeline, range: FrameRange): RangeSummary {
  const startMs = tl.starts[range.first]!
  const endMs = tl.starts[range.last + 1]!
  return { startMs, endMs, durationMs: endMs - startMs, frames: range.last - range.first + 1 }
}

// --- choosing frames to render ------------------------------------------------------------------

export interface PickedFrames {
  /** Source frame indices to render, strictly increasing. */
  indices: number[]
  /** Delay for each picked frame: its own plus those of the frames dropped after it. */
  delaysMs: number[]
}

/**
 * At most `maxFrames` frames out of `range`, spread evenly. Dropped frames' delays are added to the
 * frame before them, so the total duration of the range is unchanged. If the range already fits,
 * every frame is kept as is.
 */
export function pickOutputFrames(delaysMs: number[], range: FrameRange, maxFrames: number): PickedFrames {
  const m = range.last - range.first + 1
  const k = Math.min(m, Math.max(1, Math.floor(maxFrames)))
  const indices: number[] = []
  for (let i = 0; i < k; i++) indices.push(range.first + Math.floor((i * m) / k))
  const delays = indices.map((from, i) => {
    const to = i + 1 < k ? indices[i + 1]! : range.last + 1
    let sum = 0
    for (let f = from; f < to; f++) sum += delaysMs[f]!
    return sum
  })
  return { indices, delaysMs: delays }
}
