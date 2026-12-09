import { describe, expect, it } from 'vitest'
import {
  buildTimeline,
  frameAtElapsed,
  frameAtTime,
  fullRange,
  rangeDurationMs,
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
