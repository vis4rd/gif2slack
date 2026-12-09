import { describe, expect, it } from 'vitest'
import {
  clampCrop,
  fillCrop,
  fitCrop,
  halvings,
  maxCropSize,
  minCropSize,
  moveCrop,
  previewLayout,
  resizeCrop,
  roundCrop,
  stageBounds,
  stagePercent,
  zoomCrop,
} from '../crop'

/** `-0 + 0 === 0`: lets toEqual compare layouts that contain negative zero. */
const norm = (o: Record<string, number>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v + 0]))

const DIMS: Array<[number, number]> = [
  [800, 200], // wide
  [200, 800], // tall
  [100, 100], // square
  [32, 32], // tiny
  [8, 8], // smaller than the minimum crop
  [1, 400], // degenerate strip
]

describe('stage', () => {
  it('adds a margin of half the longest side on every side', () => {
    expect(stageBounds(800, 200)).toEqual({ x: -400, y: -400, w: 1600, h: 1000 })
    expect(maxCropSize(800, 200)).toBe(1000)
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
    expect(clampCrop({ x: 0, y: 0, size: 1e6 }, 100, 100).size).toBe(200)
  })

  it('keeps the box inside the stage', () => {
    const c = clampCrop({ x: -5000, y: -5000, size: 100 }, 100, 100)
    expect(c).toEqual({ x: -50, y: -50, size: 100 })
  })

  it('keeps at least 16px of overlap with the GIF so the emoji is never empty', () => {
    // Big box: the stage edge (150) binds first.
    expect(clampCrop({ x: 5000, y: 5000, size: 100 }, 100, 100)).toEqual({ x: 50, y: 50, size: 100 })
    // Small box: the overlap rule binds (x ≤ w - 16).
    expect(clampCrop({ x: 5000, y: 5000, size: 20 }, 100, 100)).toEqual({ x: 84, y: 84, size: 20 })
    // ...and the far top-left corner of the margin is pulled back so the box still touches the image.
    expect(clampCrop({ x: -50, y: -50, size: 20 }, 100, 100)).toEqual({ x: -4, y: -4, size: 20 })
  })
})

describe('move / zoom / resize', () => {
  it('moves and clamps', () => {
    expect(moveCrop({ x: 10, y: 10, size: 50 }, 5, -3, 100, 100)).toEqual({ x: 15, y: 7, size: 50 })
    expect(moveCrop({ x: 10, y: 10, size: 50 }, 1e6, 0, 100, 100).x).toBe(84)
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
  it('previewLayout positions the GIF so the window shows exactly the crop', () => {
    // 200×100 GIF, fit crop = 200px square starting at y=-50, shown in a 128px window.
    expect(norm(previewLayout(200, 100, { x: 0, y: -50, size: 200 }, 128))).toEqual({
      width: 128,
      height: 64,
      left: 0,
      top: 32,
    })
    // Fill crop (100px square at x=50): zoomed in 1.28×, shifted left.
    const p = norm(previewLayout(200, 100, { x: 50, y: 0, size: 100 }, 128))
    expect(p).toEqual({ width: 256, height: 128, left: -64, top: 0 })
  })

  it('stagePercent maps the crop onto the stage', () => {
    expect(stagePercent(fitCrop(100, 100), 100, 100)).toEqual({ left: 25, top: 25, width: 50, height: 50 })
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
