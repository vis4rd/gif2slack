import { describe, expect, it } from 'vitest'
import {
  DEFAULT_OUT,
  OUT_SIZES,
  clampCrop,
  fillCrop,
  fitCrop,
  halvings,
  lockAxis,
  maxCropSize,
  minCropSize,
  moveCrop,
  resizeCrop,
  roundCrop,
  snapMove,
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

describe('snapMove', () => {
  const W = 100
  const H = 100

  it('jumps the left edge onto the GIF\'s left edge, but leaves an axis alone that has nothing close', () => {
    const r = snapMove({ x: 3, y: 20, size: 40 }, W, H, 5)
    expect(r.crop).toEqual({ x: 0, y: 20, size: 40 }) // y: nearest line is 10 away
    expect(r.guides).toEqual({ x: [0], y: [] })
  })

  it('jumps the right edge onto the right edge', () => {
    const r = snapMove({ x: 57, y: 20, size: 40 }, W, H, 5) // right edge 97 → 100
    expect(r.crop.x).toBe(60)
    expect(r.guides.x).toEqual([100])
  })

  it('jumps the centre onto the centre line, both ways', () => {
    expect(snapMove({ x: 28, y: 20, size: 40 }, W, H, 5).crop.x).toBe(30) // centre 48 → 50
    expect(snapMove({ x: 33, y: 20, size: 40 }, W, H, 5).crop.x).toBe(30) // centre 53 → 50
    expect(snapMove({ x: 28, y: 20, size: 40 }, W, H, 5).guides.x).toEqual([50])
  })

  it('works on the vertical axis the same way (top, middle, bottom)', () => {
    expect(snapMove({ x: 20, y: 4, size: 40 }, W, H, 5).crop.y).toBe(0)
    expect(snapMove({ x: 20, y: 28, size: 40 }, W, H, 5).crop.y).toBe(30)
    expect(snapMove({ x: 20, y: 58, size: 40 }, W, H, 5).crop.y).toBe(60)
  })

  it('snaps both axes at once', () => {
    const r = snapMove({ x: 2, y: 59, size: 40 }, W, H, 5)
    expect(r.crop).toEqual({ x: 0, y: 60, size: 40 })
    expect(r.guides).toEqual({ x: [0], y: [100] })
  })

  it('picks the closest line when several are in reach', () => {
    // left edge 1 from the left line; centre 21 from nothing: the 1 px move wins
    const r = snapMove({ x: 1, y: 20, size: 40 }, W, H, 5)
    expect(r.crop.x).toBe(0)
  })

  it('does nothing outside the threshold, and the threshold scales (zoom)', () => {
    // a 20-wide square at x=6: its left edge is 6 from the left line; centre (16) and right edge (26) are far from any line
    const c = { x: 6, y: 20, size: 20 }
    expect(snapMove(c, W, H, 5).crop).toEqual(c)
    expect(snapMove(c, W, H, 5).guides).toEqual({ x: [], y: [] })
    expect(snapMove(c, W, H, 6).crop.x).toBe(0) // zoomed in: 6 screen px = 6 source px
    expect(snapMove(c, W, H, 12).crop.x).toBe(0)
    // zoomed out, 6 screen px can be 60 source px: the right edge (40) now reaches the centre line (50)
    const far = { x: 30, y: 20, size: 10 }
    expect(snapMove(far, W, H, 5).crop).toEqual(far)
    expect(snapMove(far, W, H, 60).crop.x).toBe(40)
  })

  it('never changes the size, and leaves skipped axes alone', () => {
    const c = { x: 3, y: 4, size: 40 }
    expect(snapMove(c, W, H, 5).crop.size).toBe(40)
    expect(snapMove(c, W, H, 5, { x: true }).crop).toEqual({ x: 3, y: 0, size: 40 })
    expect(snapMove(c, W, H, 5, { y: true }).crop).toEqual({ x: 0, y: 4, size: 40 })
    expect(snapMove(c, W, H, 5, { x: true, y: true })).toEqual({ crop: c, guides: { x: [], y: [] } })
  })

  it('shows every line the square is exactly on: a "Fit" square lines up with both edges and the centre', () => {
    // 400×150 GIF, Fit square: 400 wide starting at x=0, centred vertically
    const fit = fitCrop(400, 150)
    const r = snapMove(fit, 400, 150, 5)
    expect(r.crop).toEqual(fit)
    expect(r.guides.x).toEqual([0, 200, 400])
    expect(r.guides.y).toEqual([75]) // the square's middle is on the GIF's middle line
  })
})

describe('lockAxis', () => {
  const T = 10

  it('leaves small movements alone, so a drag can start in any direction', () => {
    expect(lockAxis(4, 3, T)).toEqual({ dx: 4, dy: 3, axis: null })
    expect(lockAxis(10, 9, T)).toEqual({ dx: 10, dy: 9, axis: null }) // not yet further than the threshold
    expect(lockAxis(0, 0, T)).toEqual({ dx: 0, dy: 0, axis: null })
  })

  it('locks a nearly horizontal drag to the horizontal axis', () => {
    expect(lockAxis(50, 6, T)).toEqual({ dx: 50, dy: 0, axis: 'horizontal' })
    expect(lockAxis(-50, -6, T)).toEqual({ dx: -50, dy: 0, axis: 'horizontal' })
    expect(lockAxis(11, 9, T)).toEqual({ dx: 11, dy: 0, axis: 'horizontal' })
    expect(lockAxis(50, 10, T)).toEqual({ dx: 50, dy: 0, axis: 'horizontal' }) // exactly at the limit still counts
  })

  it('locks a nearly vertical drag to the vertical axis', () => {
    expect(lockAxis(6, -50, T)).toEqual({ dx: 0, dy: -50, axis: 'vertical' })
    expect(lockAxis(-3, 80, T)).toEqual({ dx: 0, dy: 80, axis: 'vertical' })
  })

  it('lets go once the drag strays further than the threshold', () => {
    expect(lockAxis(50, 11, T)).toEqual({ dx: 50, dy: 11, axis: null })
    expect(lockAxis(11, 50, T)).toEqual({ dx: 11, dy: 50, axis: null })
  })

  it('diagonal drags are never locked', () => {
    expect(lockAxis(40, 40, T)).toEqual({ dx: 40, dy: 40, axis: null })
    expect(lockAxis(-40, 25, T)).toEqual({ dx: -40, dy: 25, axis: null })
  })
})
