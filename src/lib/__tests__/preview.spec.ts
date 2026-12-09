import { describe, expect, it } from 'vitest'
import { PREVIEW_MAX_BYTES, PREVIEW_MIN_SCALE, previewScale } from '../preview'

describe('previewScale', () => {
  it('never enlarges small GIFs', () => {
    expect(previewScale(128, 128, 158)).toBe(1)
    expect(previewScale(24, 24, 6)).toBe(1)
  })

  it('shrinks a large GIF so its longest side is 480 px', () => {
    expect(previewScale(640, 480, 30)).toBeCloseTo(0.75)
    expect(previewScale(480, 640, 30)).toBeCloseTo(0.75)
    expect(previewScale(1920, 1080, 10)).toBeCloseTo(0.25)
  })

  it('shrinks further when many frames would exceed the memory budget', () => {
    // 500×500 × 600 frames × 4 bytes = 600 MB at full size; the 128 MB budget needs ~0.46
    const s = previewScale(500, 500, 600)
    expect(s).toBeCloseTo(Math.sqrt(PREVIEW_MAX_BYTES / (4 * 500 * 500 * 600)))
    expect(s).toBeLessThan(0.5)
    // ...and the result really fits the budget
    const w = Math.round(500 * s)
    expect(w * w * 4 * 600).toBeLessThanOrEqual(PREVIEW_MAX_BYTES * 1.03)
  })

  it('never goes below the floor, even for absurd inputs', () => {
    expect(previewScale(2000, 2000, 5000)).toBe(PREVIEW_MIN_SCALE)
    expect(previewScale(8000, 100, 1)).toBeGreaterThanOrEqual(PREVIEW_MIN_SCALE)
  })

  it('copes with zero frames', () => {
    expect(previewScale(100, 100, 0)).toBe(1)
  })
})
