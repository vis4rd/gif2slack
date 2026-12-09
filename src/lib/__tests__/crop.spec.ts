import { describe, expect, it } from 'vitest'
import {
  DEFAULT_OUT,
  OUT_SIZES,
  clampCrop,
  fillCrop,
  fitCrop,
  halvings,
  maxCropSize,
  minCropSize,
  moveCrop,
  resizeCrop,
  roundCrop,
  stageBounds,
  stagePercent,
  zoomCrop,
} from '../crop'

const DIMS: Array<[number, number]> = [
  [800, 200], // wide
  [200, 800], // tall
  [100, 100], // square
  [32, 32], // tiny
  [8, 8], // smaller than the minimum crop
  [1, 400], // degenerate strip
]

describe('stage', () => {
  it('adds a margin of a quarter of the longest side on every side', () => {
    expect(stageBounds(100, 100)).toEqual({ x: -25, y: -25, w: 150, h: 150 })
    expect(stageBounds(128, 128)).toEqual({ x: -32, y: -32, w: 192, h: 192 })
    expect(maxCropSize(100, 100)).toBe(150)
  })

  it('is big enough for the whole GIF to fit as a square, however wide or tall it is', () => {
    // 800×200: a quarter would be 200, but the 800 px "Fit" square needs (800 - 200) / 2 = 300,
    // plus 5 % of 800 = 40 so its handles are not cut off by the edge of the stage
    expect(stageBounds(800, 200)).toEqual({ x: -340, y: -340, w: 1480, h: 880 })
    expect(maxCropSize(800, 200)).toBe(880)
    for (const [w, h] of [[400, 150], [150, 400], [1, 400], [333, 111], [64, 63]] as const) {
      expect(maxCropSize(w, h)).toBeGreaterThanOrEqual(Math.max(w, h) * 1.05)
    }
  })

  it('is much tighter than before: the GIF fills two thirds of a square stage, not half', () => {
    const b = stageBounds(300, 300)
    expect(300 / b.w).toBeCloseTo(2 / 3)
  })

  it('never asks for a minimum crop bigger than the stage allows', () => {
    expect(minCropSize(4, 4)).toBe(maxCropSize(4, 4))
    expect(minCropSize(400, 400)).toBe(16)
  })
})

describe('presets', () => {
  it('fit shows the whole GIF, padded on the short axis', () => {
    expect(fitCrop(800, 200)).toEqual({ x: 0, y: -300, size: 800 })
    expect(fitCrop(200, 800)).toEqual({ x: -300, y: 0, size: 800 })
  })

  it('fill is the largest centred square inside the GIF', () => {
    expect(fillCrop(800, 200)).toEqual({ x: 300, y: 0, size: 200 })
    expect(fillCrop(200, 800)).toEqual({ x: 0, y: 300, size: 200 })
  })

  it.each(DIMS)('both presets are valid (unchanged by clamping) for %ix%i', (w, h) => {
    for (const preset of [fitCrop(w, h), fillCrop(w, h)]) {
      const clamped = clampCrop(preset, w, h)
      // Tiny GIFs may be nudged up to the minimum size; everything else must be left alone.
      if (preset.size >= minCropSize(w, h)) expect(clamped).toEqual(preset)
    }
  })
})

describe('clampCrop', () => {
  it('limits the size', () => {
    expect(clampCrop({ x: 0, y: 0, size: 1 }, 100, 100).size).toBe(16)
    expect(clampCrop({ x: 0, y: 0, size: 1e6 }, 100, 100).size).toBe(150)
  })

  it('keeps the box inside the stage', () => {
    const c = clampCrop({ x: -5000, y: -5000, size: 100 }, 100, 100)
    expect(c).toEqual({ x: -25, y: -25, size: 100 })
  })

  it('keeps at least 16px of overlap with the GIF so the emoji is never empty', () => {
    // Big box: the stage edge (125) binds first.
    expect(clampCrop({ x: 5000, y: 5000, size: 100 }, 100, 100)).toEqual({ x: 25, y: 25, size: 100 })
    // Small box: the overlap rule binds (x ≤ w - 16).
    expect(clampCrop({ x: 5000, y: 5000, size: 20 }, 100, 100)).toEqual({ x: 84, y: 84, size: 20 })
    // ...and the far top-left corner of the margin is pulled back so the box still touches the image.
    expect(clampCrop({ x: -50, y: -50, size: 20 }, 100, 100)).toEqual({ x: -4, y: -4, size: 20 })
  })
})

describe('move / zoom / resize', () => {
  it('moves and clamps', () => {
    expect(moveCrop({ x: 10, y: 10, size: 50 }, 5, -3, 100, 100)).toEqual({ x: 15, y: 7, size: 50 })
    expect(moveCrop({ x: 10, y: 10, size: 50 }, 1e6, 0, 100, 100).x).toBe(75) // stage edge: 125 - 50
  })

  it('zooms about the centre', () => {
    const z = zoomCrop({ x: 20, y: 20, size: 40 }, 2, 200, 200)
    expect(z).toEqual({ x: 0, y: 0, size: 80 })
    expect(z.x + z.size / 2).toBe(40)
  })

  it('resizing from se keeps the top-left corner fixed and the box square', () => {
    const start = { x: 10, y: 20, size: 50 }
    const r = resizeCrop(start, 'se', 10 + 50 + 30, 20 + 50 + 5, 200, 200)
    expect(r).toEqual({ x: 10, y: 20, size: 80 })
  })

  it('resizing from nw keeps the bottom-right corner fixed', () => {
    const start = { x: 50, y: 50, size: 50 } // bottom-right = (100, 100)
    const r = resizeCrop(start, 'nw', 70, 90, 200, 200) // pointer 30 left of anchor, 10 up
    expect(r.x + r.size).toBe(100)
    expect(r.y + r.size).toBe(100)
    expect(r.size).toBe(30)
  })

  it('resizing cannot go below the minimum or beyond the stage', () => {
    const start = { x: 40, y: 40, size: 50 }
    expect(resizeCrop(start, 'se', 41, 41, 200, 200).size).toBe(16)
    const big = resizeCrop(start, 'se', 1e6, 1e6, 200, 200)
    expect(big.x + big.size).toBeLessThanOrEqual(stageBounds(200, 200).x + stageBounds(200, 200).w)
  })
})

describe('layout helpers', () => {
  it('stagePercent maps the crop onto the stage', () => {
    const p = stagePercent(fitCrop(100, 100), 100, 100) // stage is 150 wide, from -25 to 125
    expect(p.left).toBeCloseTo(100 / 6)
    expect(p.top).toBeCloseTo(100 / 6)
    expect(p.width).toBeCloseTo(200 / 3)
    expect(p.height).toBeCloseTo(200 / 3)
  })

  it('roundCrop makes integers and never returns size 0', () => {
    expect(roundCrop({ x: 1.4, y: -2.6, size: 0.2 })).toEqual({ x: 1, y: -3, size: 1 })
  })

  it('halvings: the last resample is at most a 2× reduction', () => {
    expect(halvings(64, 128)).toBe(0) // upscaling
    expect(halvings(128, 128)).toBe(0)
    expect(halvings(256, 128)).toBe(0)
    expect(halvings(257, 128)).toBe(1)
    expect(halvings(1000, 128)).toBe(2)
    expect(halvings(4000, 128)).toBe(4)
  })
})

describe('output sizes', () => {
  it('offers Slack\'s 128 plus smaller square sizes, largest first', () => {
    expect([...OUT_SIZES]).toEqual([128, 96, 80, 64, 48, 32])
    expect(OUT_SIZES).toContain(DEFAULT_OUT)
    expect(DEFAULT_OUT).toBe(128)
  })

  it('the number of 2x reductions depends on the chosen size', () => {
    expect(halvings(256, 128)).toBe(0)
    expect(halvings(256, 64)).toBe(1)
    expect(halvings(256, 32)).toBe(2)
    expect(halvings(100, 32)).toBe(1)
    expect(halvings(60, 32)).toBe(0)
  })
})
