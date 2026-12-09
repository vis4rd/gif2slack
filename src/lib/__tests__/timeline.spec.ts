import { describe, expect, it } from 'vitest'
import { MAX_OUTPUT_FRAMES } from '../limits'
import {
  buildTimeline,
  clampRange,
  frameAtElapsed,
  frameAtTime,
  fullRange,
  isFullRange,
  nearestBoundary,
  pickOutputFrames,
  rangeDurationMs,
  rangeFromTimes,
  snapRangeEnd,
  snapRangeStart,
  stepRangeEnd,
  stepRangeStart,
  summarizeRange,
} from '../timeline'

// frames: 0 → 0–40 ms, 1 → 40–80, 2 → 80–280 (long), 3 → 280–320
const tl = buildTimeline([40, 40, 200, 40])

describe('buildTimeline', () => {
  it('accumulates frame start times and the total duration', () => {
    expect(tl.starts).toEqual([0, 40, 80, 280, 320])
    expect(tl.durationMs).toBe(320)
  })

  it('handles a single frame', () => {
    const one = buildTimeline([100])
    expect(one.starts).toEqual([0, 100])
    expect(one.durationMs).toBe(100)
  })
})

describe('fullRange', () => {
  it('covers every frame', () => {
    expect(fullRange(4)).toEqual({ first: 0, last: 3 })
    expect(fullRange(1)).toEqual({ first: 0, last: 0 })
  })
})

describe('frameAtTime', () => {
  it('finds the frame being shown, with boundaries belonging to the later frame', () => {
    expect(frameAtTime(tl, 0)).toBe(0)
    expect(frameAtTime(tl, 39.9)).toBe(0)
    expect(frameAtTime(tl, 40)).toBe(1)
    expect(frameAtTime(tl, 79)).toBe(1)
    expect(frameAtTime(tl, 80)).toBe(2)
    expect(frameAtTime(tl, 279)).toBe(2)
    expect(frameAtTime(tl, 280)).toBe(3)
    expect(frameAtTime(tl, 319)).toBe(3)
  })

  it('clamps outside the timeline', () => {
    expect(frameAtTime(tl, -50)).toBe(0)
    expect(frameAtTime(tl, 320)).toBe(3)
    expect(frameAtTime(tl, 99999)).toBe(3)
  })

  it('agrees with a plain linear scan for every millisecond', () => {
    const scan = (ms: number) => {
      let i = 0
      while (i < tl.starts.length - 2 && tl.starts[i + 1]! <= ms) i++
      return i
    }
    for (let ms = 0; ms < tl.durationMs; ms++) expect(frameAtTime(tl, ms)).toBe(scan(ms))
  })
})

describe('rangeDurationMs', () => {
  it('sums the delays of the frames in the range', () => {
    expect(rangeDurationMs(tl, fullRange(4))).toBe(320)
    expect(rangeDurationMs(tl, { first: 1, last: 2 })).toBe(240)
    expect(rangeDurationMs(tl, { first: 3, last: 3 })).toBe(40)
  })
})

describe('frameAtElapsed', () => {
  const all = fullRange(4)

  it('plays through the frames in order', () => {
    expect([0, 39, 40, 80, 279, 280, 319].map((t) => frameAtElapsed(tl, all, t))).toEqual([0, 0, 1, 2, 2, 3, 3])
  })

  it('loops after the last frame', () => {
    expect(frameAtElapsed(tl, all, 320)).toBe(0)
    expect(frameAtElapsed(tl, all, 360)).toBe(1)
    expect(frameAtElapsed(tl, all, 320 * 7 + 100)).toBe(2)
  })

  it('wraps backwards for negative positions', () => {
    expect(frameAtElapsed(tl, all, -1)).toBe(3)
    expect(frameAtElapsed(tl, all, -320)).toBe(0)
  })

  it('loops inside a sub-range, counting time from the start of the range', () => {
    const range = { first: 1, last: 2 } // 240 ms long: frame 1 for 40 ms, then frame 2 for 200 ms
    expect(frameAtElapsed(tl, range, 0)).toBe(1)
    expect(frameAtElapsed(tl, range, 39)).toBe(1)
    expect(frameAtElapsed(tl, range, 40)).toBe(2)
    expect(frameAtElapsed(tl, range, 239)).toBe(2)
    expect(frameAtElapsed(tl, range, 240)).toBe(1) // wrapped
    expect(frameAtElapsed(tl, range, 280)).toBe(2)
  })

  it('never leaves the range', () => {
    const range = { first: 2, last: 3 }
    for (let t = -500; t < 2000; t += 7) {
      const i = frameAtElapsed(tl, range, t)
      expect(i).toBeGreaterThanOrEqual(2)
      expect(i).toBeLessThanOrEqual(3)
    }
  })

  it('a one-frame range always shows that frame', () => {
    expect(frameAtElapsed(tl, { first: 2, last: 2 }, 12345)).toBe(2)
  })
})

describe('clampRange / isFullRange', () => {
  it('keeps a range inside the GIF with first ≤ last', () => {
    expect(clampRange(4, { first: -3, last: 99 })).toEqual({ first: 0, last: 3 })
    expect(clampRange(4, { first: 2, last: 1 })).toEqual({ first: 2, last: 2 })
    expect(clampRange(4, { first: 9, last: 12 })).toEqual({ first: 3, last: 3 })
    expect(clampRange(4, { first: 1.9, last: 2.7 })).toEqual({ first: 1, last: 2 })
    expect(clampRange(1, { first: 0, last: 5 })).toEqual({ first: 0, last: 0 })
  })

  it('knows when the whole GIF is selected', () => {
    expect(isFullRange(4, { first: 0, last: 3 })).toBe(true)
    expect(isFullRange(4, { first: 0, last: 2 })).toBe(false)
    expect(isFullRange(4, { first: 1, last: 3 })).toBe(false)
  })
})

describe('nearestBoundary', () => {
  it('picks the closest frame boundary, ties going to the earlier one', () => {
    // boundaries at 0, 40, 80, 280, 320
    const at = (ms: number) => nearestBoundary(tl, ms)
    expect([0, 19, 20, 21, 40, 59, 61, 80].map(at)).toEqual([0, 0, 0, 1, 1, 1, 2, 2])
    expect([100, 160, 200, 279, 280, 300, 301].map(at)).toEqual([2, 2, 3, 3, 3, 3, 4])
  })

  it('clamps outside the timeline', () => {
    expect(nearestBoundary(tl, -5)).toBe(0)
    expect(nearestBoundary(tl, 320)).toBe(4)
    expect(nearestBoundary(tl, 9999)).toBe(4)
  })
})

describe('snapping range ends', () => {
  it('start snaps to the nearest boundary but can not pass the last frame', () => {
    expect(snapRangeStart(tl, 100, fullRange(4))).toEqual({ first: 2, last: 3 })
    expect(snapRangeStart(tl, 300, { first: 0, last: 1 })).toEqual({ first: 1, last: 1 })
    expect(snapRangeStart(tl, 0, { first: 2, last: 3 })).toEqual({ first: 0, last: 3 })
  })

  it('end snaps to the nearest boundary but can not go before the first frame', () => {
    expect(snapRangeEnd(tl, 100, fullRange(4))).toEqual({ first: 0, last: 1 })
    expect(snapRangeEnd(tl, 0, { first: 2, last: 3 })).toEqual({ first: 2, last: 2 })
    expect(snapRangeEnd(tl, 9999, { first: 1, last: 1 })).toEqual({ first: 1, last: 3 })
  })

  it('typed times snap both ends and always leave at least one frame', () => {
    expect(rangeFromTimes(tl, 40, 280)).toEqual({ first: 1, last: 2 })
    expect(rangeFromTimes(tl, 0, 9999)).toEqual({ first: 0, last: 3 })
    expect(rangeFromTimes(tl, 100, 100)).toEqual({ first: 2, last: 2 }) // empty → one frame
    expect(rangeFromTimes(tl, 200, 0)).toEqual({ first: 3, last: 3 }) // reversed → one frame
    expect(rangeFromTimes(tl, 320, 400)).toEqual({ first: 3, last: 3 }) // start at the very end
  })

  it('keyboard steps stay inside the GIF and never empty the range', () => {
    expect(stepRangeStart({ first: 0, last: 3 }, 2)).toEqual({ first: 2, last: 3 })
    expect(stepRangeStart({ first: 0, last: 3 }, 10)).toEqual({ first: 3, last: 3 })
    expect(stepRangeStart({ first: 1, last: 3 }, -5)).toEqual({ first: 0, last: 3 })
    expect(stepRangeEnd(4, { first: 0, last: 3 }, -1)).toEqual({ first: 0, last: 2 })
    expect(stepRangeEnd(4, { first: 1, last: 3 }, -10)).toEqual({ first: 1, last: 1 })
    expect(stepRangeEnd(4, { first: 0, last: 1 }, 5)).toEqual({ first: 0, last: 3 })
  })
})

describe('summarizeRange', () => {
  it('reports start, end, duration and frame count', () => {
    expect(summarizeRange(tl, { first: 1, last: 2 })).toEqual({ startMs: 40, endMs: 280, durationMs: 240, frames: 2 })
    expect(summarizeRange(tl, fullRange(4))).toEqual({ startMs: 0, endMs: 320, durationMs: 320, frames: 4 })
  })
})

describe('pickOutputFrames', () => {
  const delays = [40, 40, 200, 40]
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)

  it('keeps every frame when the range already fits', () => {
    expect(pickOutputFrames(delays, fullRange(4), 600)).toEqual({ indices: [0, 1, 2, 3], delaysMs: delays })
    expect(pickOutputFrames(delays, { first: 1, last: 2 }, 50)).toEqual({ indices: [1, 2], delaysMs: [40, 200] })
  })

  it('thins evenly and adds the dropped frames\' delays to the frame before them', () => {
    expect(pickOutputFrames(delays, fullRange(4), 2)).toEqual({ indices: [0, 2], delaysMs: [80, 240] })
    expect(pickOutputFrames(delays, { first: 1, last: 3 }, 2)).toEqual({ indices: [1, 2], delaysMs: [40, 240] })
    expect(pickOutputFrames(delays, fullRange(4), 1)).toEqual({ indices: [0], delaysMs: [320] })
    expect(pickOutputFrames(delays, fullRange(4), 0)).toEqual({ indices: [0], delaysMs: [320] })
  })

  it('158 frames of 40 ms down to 50: spread evenly, duration unchanged', () => {
    const many = Array.from({ length: 158 }, () => 40)
    const { indices, delaysMs } = pickOutputFrames(many, fullRange(158), 50)
    expect(indices).toHaveLength(50)
    expect(indices[0]).toBe(0)
    expect(sum(delaysMs)).toBe(158 * 40)
    // every picked frame stands for 3 or 4 source frames
    expect(new Set(delaysMs)).toEqual(new Set([120, 160]))
  })

  it('always returns strictly increasing indices inside the range and preserves the duration', () => {
    for (let m = 1; m <= 130; m += 7) {
      for (const max of [1, 2, 7, 50, 64, 200]) {
        const lens = Array.from({ length: m + 5 }, (_, i) => 20 + ((i * 37) % 11) * 10)
        const range = { first: 3, last: 3 + m - 1 }
        const picked = pickOutputFrames(lens, range, max)
        expect(picked.indices.length).toBe(Math.min(m, max))
        expect(picked.indices[0]).toBe(range.first)
        picked.indices.forEach((f, i) => {
          expect(f).toBeGreaterThanOrEqual(range.first)
          expect(f).toBeLessThanOrEqual(range.last)
          if (i) expect(f).toBeGreaterThan(picked.indices[i - 1]!)
        })
        expect(sum(picked.delaysMs)).toBe(sum(lens.slice(range.first, range.last + 1)))
      }
    }
  })
})

describe('the Slack frame limit', () => {
  it('is 50 frames', () => {
    expect(MAX_OUTPUT_FRAMES).toBe(50)
  })

  it('pickOutputFrames never returns more than the limit, however long the range', () => {
    for (const m of [1, 49, 50, 51, 99, 158, 600, 2000]) {
      const delays = Array.from({ length: m }, () => 40)
      const { indices, delaysMs } = pickOutputFrames(delays, fullRange(m), MAX_OUTPUT_FRAMES)
      expect(indices.length).toBe(Math.min(m, MAX_OUTPUT_FRAMES))
      expect(delaysMs.reduce((a, b) => a + b, 0)).toBe(m * 40)
    }
  })

  it('spreads the kept frames evenly: 60 frames keep 50, not 30', () => {
    const { indices } = pickOutputFrames(Array.from({ length: 60 }, () => 40), fullRange(60), MAX_OUTPUT_FRAMES)
    expect(indices).toHaveLength(50)
    const gaps = indices.slice(1).map((f, i) => f - indices[i]!)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(2)
  })
})
