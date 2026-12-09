import { GifReader } from 'omggif'
import { describe, expect, it } from 'vitest'
import { GifDecoder } from '../decode'
import {
  COLOR_STEPS,
  encodeAttempt,
  fitToBudget,
  hasTransparency,
  palettize,
  qualityCost,
  writeSelection,
  type EncodeInput,
} from '../encode'
import { px, rng } from './makeGif'

const SIZE = 128
const BUDGET = 120 * 1024

/** Colourful, busy-ish animation: moving gradients plus a bouncing disc and a little noise. */
function busyFrames(count: number, size = SIZE, seed = 1): Uint8ClampedArray[] {
  const rand = rng(seed)
  return Array.from({ length: count }, (_, t) => {
    const f = new Uint8ClampedArray(size * size * 4)
    const cx = (size / 2) * (1 + Math.sin(t / 4))
    const cy = (size / 2) * (1 + Math.cos(t / 5))
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4
        const inDisc = (x - cx) ** 2 + (y - cy) ** 2 < 24 ** 2
        f[i] = inDisc ? 255 : (x * 2 + t * 5 + rand() * 12) & 255
        f[i + 1] = inDisc ? 220 : (y * 2 + t * 3 + rand() * 12) & 255
        f[i + 2] = inDisc ? 40 : (x + y + t * 7 + rand() * 12) & 255
        f[i + 3] = 255
      }
    }
    return f
  })
}

/** Pure random RGB: the worst case for a colour quantizer. */
function whiteNoiseFrames(count: number, seed = 7): Uint8ClampedArray[] {
  const rand = rng(seed)
  return Array.from({ length: count }, () => {
    const f = new Uint8ClampedArray(SIZE * SIZE * 4)
    for (let i = 0; i < f.length; i += 4) {
      f[i] = rand() * 256
      f[i + 1] = rand() * 256
      f[i + 2] = rand() * 256
      f[i + 3] = 255
    }
    return f
  })
}

type RGB = [number, number, number]

/** A frame filled by a function: return an RGB colour, or null for a transparent pixel. */
function paint(fn: (x: number, y: number) => RGB | null): Uint8ClampedArray {
  const f = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const c = fn(x, y)
      if (c) f.set([...c, 255], (y * SIZE + x) * 4)
    }
  }
  return f
}

/** Decode and snapshot each composited frame (the decoder reuses one buffer). */
function decodeFrames(bytes: Uint8Array): Uint8ClampedArray[] {
  const out: Uint8ClampedArray[] = []
  for (const f of new GifDecoder(bytes).frames()) out.push(new Uint8ClampedArray(f.rgba))
  return out
}

function expectFramesEqual(actual: Uint8ClampedArray[], expected: Uint8ClampedArray[]) {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((frame, i) => {
    // Compare as plain arrays for a readable failure, but only report the first differing pixel.
    const at = frame.findIndex((v, k) => v !== expected[i]![k])
    if (at !== -1) {
      const p = Math.floor(at / 4)
      throw new Error(
        `frame ${i} differs at pixel (${p % SIZE}, ${Math.floor(p / SIZE)}): got [${[
          ...frame.slice(p * 4, p * 4 + 4),
        ]}] expected [${[...expected[i]!.slice(p * 4, p * 4 + 4)]}]`,
      )
    }
  })
}

const input = (frames: Uint8ClampedArray[], delayMs = 40, size = SIZE): EncodeInput => ({
  frames,
  delaysMs: frames.map(() => delayMs),
  size,
})
const total = (inp: EncodeInput) => inp.delaysMs.reduce((a, b) => a + b, 0)

const disposals = (bytes: Uint8Array) => {
  const r = new GifReader(bytes)
  return Array.from({ length: r.numFrames() }, (_, i) => r.frameInfo(i).disposal)
}

describe('encodeAttempt', () => {
  it('writes a valid looping GIF of the requested size', () => {
    const r = encodeAttempt(input(busyFrames(6)), { colors: 128, frames: 6 })
    const reader = new GifReader(r.bytes)
    expect([reader.width, reader.height]).toEqual([SIZE, SIZE])
    expect(reader.numFrames()).toBe(6)
    expect(reader.loopCount()).toBe(0) // loop forever
    expect(r.frameCount).toBe(6)
    expect(r.durationMs).toBe(240)
    expect(r.transparent).toBe(false)
  })

  it('never uses more palette entries than asked for', () => {
    for (const colors of [16, 64, 256]) {
      const r = encodeAttempt(input(busyFrames(4)), { colors, frames: 4 })
      const info = new GifReader(r.bytes).frameInfo(0)
      expect(info.palette_size).toBeLessThanOrEqual(Math.pow(2, Math.ceil(Math.log2(colors))))
    }
  })

  it('keeping fewer frames spreads them evenly and merges the dropped frames\' delays', () => {
    const r = encodeAttempt(input(busyFrames(10), 40), { colors: 64, frames: 4 })
    expect(r.frameCount).toBe(4) // source frames 0, 2, 5, 7
    expect(r.durationMs).toBe(400) // 80 + 120 + 80 + 120
    const reader = new GifReader(r.bytes)
    expect(reader.numFrames()).toBe(4)
    expect([0, 1, 2, 3].map((i) => reader.frameInfo(i).delay)).toEqual([8, 12, 8, 12]) // centiseconds
  })

  it('clamps the frame count to what exists', () => {
    expect(encodeAttempt(input(busyFrames(5)), { colors: 32, frames: 99 }).frameCount).toBe(5)
    expect(encodeAttempt(input(busyFrames(5)), { colors: 32, frames: 0 }).frameCount).toBe(1)
  })

  it('keeps flat colours exact and survives the small-palette LZW code size', () => {
    const colours: RGB[] = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [250, 250, 20],
    ]
    const f = paint((x, y) => colours[(y < SIZE / 2 ? 0 : 2) + (x < SIZE / 2 ? 0 : 1)]!)
    const r = encodeAttempt(input([f, f]), { colors: 16, frames: 2 })
    expectFramesEqual(decodeFrames(r.bytes), [f, f])
  })

  it('preserves transparency', () => {
    // Left half transparent, right half solid; the second frame has a different colour.
    const frames = [
      paint((x) => (x >= SIZE / 2 ? [200, 30, 30] : null)),
      paint((x) => (x >= SIZE / 2 ? [30, 30, 200] : null)),
    ]
    expect(hasTransparency(frames)).toBe(true)
    const r = encodeAttempt(input(frames), { colors: 32, frames: 2 })
    expect(r.transparent).toBe(true)
    const decoded = decodeFrames(r.bytes)
    expect(px(decoded[0]!, SIZE, 5, 5)[3]).toBe(0)
    expect(px(decoded[1]!, SIZE, 5, 5)[3]).toBe(0)
    expectFramesEqual(decoded, frames)
  })
})

describe('palettize + writeSelection', () => {
  it('one palette can write any number of frames, cheaply and consistently', () => {
    const inp = input(busyFrames(20))
    const pal = palettize(inp, 64)
    const sizes = [5, 10, 20].map((k) => writeSelection(pal, inp, k).bytes.length)
    expect(sizes[0]).toBeLessThan(sizes[1]!)
    expect(sizes[1]).toBeLessThan(sizes[2]!)
    // identical to encoding from scratch
    expect(writeSelection(pal, inp, 10).bytes).toEqual(encodeAttempt(inp, { colors: 64, frames: 10 }).bytes)
  })
})

describe('inter-frame optimisation (diff)', () => {
  /** Detailed static background + a small square that moves: ideal for diffing. */
  const staticBg = (() => {
    const rand = rng(3)
    const bg = Array.from({ length: SIZE * SIZE }, () => [rand() * 256, rand() * 256, rand() * 256] as RGB)
    return Array.from({ length: 12 }, (_, t) =>
      paint((x, y) => (x >= t * 6 && x < t * 6 + 16 && y >= 40 && y < 56 ? [255, 255, 255] : bg[y * SIZE + x]!)),
    )
  })()

  it('is lossless: decoding gives the same pixels with and without it', () => {
    const p = { colors: 256, frames: 12 }
    const on = encodeAttempt(input(staticBg), p, { diff: true })
    const off = encodeAttempt(input(staticBg), p, { diff: false })
    expectFramesEqual(decodeFrames(on.bytes), decodeFrames(off.bytes))
  })

  it('shrinks animations with a detailed static background a lot', () => {
    const p = { colors: 256, frames: 12 }
    const on = encodeAttempt(input(staticBg), p, { diff: true })
    const off = encodeAttempt(input(staticBg), p, { diff: false })
    expect(on.bytes.length).toBeLessThan(off.bytes.length * 0.5)
  })

  it('by default picks whichever variant is smaller', () => {
    for (const frames of [staticBg, busyFrames(8)]) {
      const p = { colors: 64, frames: frames.length }
      const auto = encodeAttempt(input(frames), p)
      const on = encodeAttempt(input(frames), p, { diff: true })
      const off = encodeAttempt(input(frames), p, { diff: false })
      expect(auto.bytes.length).toBe(Math.min(on.bytes.length, off.bytes.length))
    }
  })

  it('on transparent backgrounds, content that shrinks is wiped correctly (disposal 2) and stays exact', () => {
    // A square sliding right over transparency: pixels it leaves behind turn transparent again.
    const frames = Array.from({ length: 6 }, (_, t) =>
      paint((x, y) => (x >= t * 8 && x < t * 8 + 24 && y >= 20 && y < 60 ? [220, 40, 40] : null)),
    )
    const on = encodeAttempt(input(frames), { colors: 16, frames: 6 }, { diff: true })
    expectFramesEqual(decodeFrames(on.bytes), frames)
    // every frame that is followed by a "turns transparent" frame must be disposed to background
    expect(disposals(on.bytes).every((d) => d === 2)).toBe(true)
  })

  it('on transparent backgrounds, growing content uses cheap "leave in place" frames and stays exact', () => {
    // A square that only ever grows: nothing turns transparent again, so no wipes are needed.
    const frames = Array.from({ length: 6 }, (_, t) =>
      paint((x, y) => (x < 20 + t * 15 && y < 20 + t * 15 && x >= 10 && y >= 10 ? [40, 160, 220] : null)),
    )
    const on = encodeAttempt(input(frames), { colors: 16, frames: 6 }, { diff: true })
    expectFramesEqual(decodeFrames(on.bytes), frames)
    const d = disposals(on.bytes)
    expect(d.slice(0, -1).every((v) => v === 1)).toBe(true)
    expect(d.at(-1)).toBe(2) // last frame is wiped so the loop restarts clean
  })

  it('a single frame has nothing to diff against and still encodes', () => {
    const f = paint((x) => (x > 10 ? [1, 2, 3] : null))
    const r = encodeAttempt(input([f]), { colors: 16, frames: 1 })
    expect(r.frameCount).toBe(1)
    expectFramesEqual(decodeFrames(r.bytes), [f])
  })
})

describe('hasTransparency', () => {
  it('detects any fully transparent pixel', () => {
    const opaque = paint(() => [1, 2, 3])
    expect(hasTransparency([opaque])).toBe(false)
    expect(hasTransparency([opaque, paint((x) => (x ? [1, 2, 3] : null))])).toBe(true)
  })
})

describe('qualityCost', () => {
  const cost = (colors: number, frames: number, n = 50, ms = 2000) => qualityCost(colors, frames, n, ms)

  it('fewer frames or fewer colours is worse', () => {
    expect(cost(64, 20)).toBeGreaterThan(cost(64, 30))
    expect(cost(64, 30)).toBeGreaterThan(cost(64, 40))
    expect(cost(16, 30)).toBeGreaterThan(cost(32, 30))
    expect(cost(32, 30)).toBeGreaterThan(cost(48, 30))
  })

  it('beyond "smooth enough" and "rich enough" more of either only wins a tie-break', () => {
    // 2 s: 50 frames = 25 fps, 40 frames = 20 fps; both are smooth
    expect(cost(256, 40) - cost(256, 50)).toBeLessThan(0.01)
    // 48 colours is already rich enough
    expect(cost(256, 25) - cost(48, 25)).toBeLessThan(0)
    expect(Math.abs(cost(256, 25) - cost(48, 25))).toBeLessThan(0.05)
    // ...but they still prefer more
    expect(cost(256, 50)).toBeLessThan(cost(48, 40))
  })

  it('choppy motion costs more than a smaller palette', () => {
    const halvedFps = cost(48, 10) - cost(48, 20) // 5 fps vs 10 fps
    const halvedColours = cost(24, 20) - cost(48, 20)
    expect(halvedFps).toBeGreaterThan(halvedColours)
  })

  it('below 24 colours the picture counts as degraded and the penalty grows faster', () => {
    const above = cost(24, 30) - cost(48, 30)
    const below = cost(16, 30) - cost(32, 30) // same factor-of-1.5 / 2x steps but crossing the floor
    expect(below).toBeGreaterThan(above)
    expect(cost(12, 30) - cost(24, 30)).toBeGreaterThan(Math.log(2))
  })

  it('a longer clip needs more frames for the same smoothness', () => {
    // 30 frames: 15 fps over 2 s but only 6 fps over 5 s
    expect(qualityCost(32, 30, 50, 5000)).toBeGreaterThan(qualityCost(32, 30, 50, 2000))
  })
})

describe('fitToBudget', () => {
  const inp = input(busyFrames(50))

  it('lands under the budget and uses most of it instead of leaving a gap', () => {
    const r = fitToBudget(inp, BUDGET)
    expect(r.overBudget).toBe(false)
    expect(r.bytes.length).toBeLessThanOrEqual(BUDGET)
    expect(r.bytes.length).toBeGreaterThan(BUDGET * 0.85)
    expect(r.frameCount).toBeLessThan(50) // this animation can't keep every frame
    expect(r.durationMs).toBe(total(inp)) // ...but its length is unchanged
    const reader = new GifReader(r.bytes)
    expect([reader.width, reader.height, reader.numFrames()]).toEqual([SIZE, SIZE, r.frameCount])
  })

  it('keeps as many frames as fit: one more frame at the same palette would be over budget', () => {
    const r = fitToBudget(inp, BUDGET)
    const one = encodeAttempt(inp, { colors: r.params.colors, frames: r.frameCount + 1 })
    expect(one.bytes.length).toBeGreaterThan(BUDGET)
  })

  it('never keeps more frames than it was given, and the picked frames are spread over the whole clip', () => {
    const r = fitToBudget(inp, BUDGET)
    expect(r.frameCount).toBeLessThanOrEqual(50)
    const reader = new GifReader(r.bytes)
    const delays = Array.from({ length: r.frameCount }, (_, i) => reader.frameInfo(i).delay * 10)
    // every kept frame stands for about the same stretch of time
    expect(Math.max(...delays) - Math.min(...delays)).toBeLessThanOrEqual(40)
  })

  it('stops after a single trial when everything fits at full quality', () => {
    const r = fitToBudget(input(busyFrames(2)), BUDGET)
    expect(r.params).toEqual({ colors: 256, frames: 2 })
    expect(r.attempts).toBe(1)
    expect(r.overBudget).toBe(false)
  })

  it('a long but simple animation keeps all 50 frames and full colours', () => {
    const flat = Array.from({ length: 50 }, (_, t) => paint((x, y) => (x > t && x < t + 20 && y > 50 && y < 70 ? [255, 200, 0] : [20, 20, 60])))
    const r = fitToBudget(input(flat), BUDGET)
    expect(r.frameCount).toBe(50)
    expect(r.overBudget).toBe(false)
    expectFramesEqual(decodeFrames(r.bytes), flat)
  })

  it('reports overBudget, with a single frame, when nothing fits', () => {
    const r = fitToBudget(inp, 1000)
    expect(r.overBudget).toBe(true)
    expect(r.frameCount).toBe(1)
    expect(r.bytes.length).toBeGreaterThan(1000)
  })

  it('reports progress per trial encode', () => {
    const seen: number[] = []
    const r = fitToBudget(inp, BUDGET, (n) => seen.push(n))
    expect(seen).toEqual(seen.map((_, i) => i + 1))
    expect(seen.length).toBe(r.attempts)
    expect(r.attempts).toBeGreaterThan(5)
  })

  it('only tries palette sizes from the list', () => {
    expect(COLOR_STEPS[0]).toBe(256)
    expect([...COLOR_STEPS]).toEqual([...COLOR_STEPS].sort((a, b) => b - a))
    expect(COLOR_STEPS).toContain(fitToBudget(inp, BUDGET).params.colors)
  })

  it('stays fast on pure noise (the quantizer worst case)', { timeout: 60000 }, () => {
    const t0 = performance.now()
    const r = fitToBudget(input(whiteNoiseFrames(30)), BUDGET)
    // Unbounded, one gifenc quantize of 16 noisy frames takes 4–7 s *per trial*.
    expect(performance.now() - t0).toBeLessThan(20000)
    expect(r.bytes.length).toBeGreaterThan(0)
    expect(r.bytes.length).toBeLessThanOrEqual(BUDGET)
  })
})

describe('output sizes', () => {
  const SIZES = [128, 96, 80, 64, 48, 32]
  const fit = (px: number, frames = 50) => {
    const inp = input(busyFrames(frames, px), 40, px)
    return { inp, r: fitToBudget(inp, BUDGET) }
  }
  const costOf = (x: ReturnType<typeof fit>) =>
    qualityCost(x.r.params.colors, x.r.frameCount, x.inp.frames.length, total(x.inp))

  it.each(SIZES)('%ipx: writes a valid square GIF under budget', (px) => {
    const { inp, r } = fit(px)
    const reader = new GifReader(r.bytes)
    expect([reader.width, reader.height]).toEqual([px, px])
    expect(r.overBudget).toBe(false)
    expect(r.bytes.length).toBeLessThanOrEqual(BUDGET)
    expect(r.durationMs).toBe(total(inp))
  })

  it('smaller sizes get a better quality score (more frames and colours fit)', () => {
    const at128 = fit(128)
    expect(at128.r.frameCount).toBeLessThan(50) // 128 px really needs reductions for this animation
    expect(costOf(fit(64))).toBeLessThan(costOf(at128))
    expect(costOf(fit(32))).toBeLessThanOrEqual(costOf(fit(64)))
  })

  it('a tiny size keeps everything: full colours and every frame', () => {
    const { r } = fit(32, 30)
    expect(r.params).toEqual({ colors: 256, frames: 30 })
  })
})
