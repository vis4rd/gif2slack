import { GifReader } from 'omggif'
import { describe, expect, it } from 'vitest'
import { GifDecoder } from '../decode'
import { LADDER, encodeAttempt, fitToBudget, hasTransparency, type EncodeInput } from '../encode'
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

const disposals = (bytes: Uint8Array) => {
  const r = new GifReader(bytes)
  return Array.from({ length: r.numFrames() }, (_, i) => r.frameInfo(i).disposal)
}

describe('encodeAttempt', () => {
  it('writes a valid looping GIF of the requested size', () => {
    const r = encodeAttempt(input(busyFrames(6)), { colors: 128, step: 1 })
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
      const r = encodeAttempt(input(busyFrames(4)), { colors, step: 1 })
      const used = new Set<number>()
      const reader = new GifReader(r.bytes)
      const info = reader.frameInfo(0)
      expect(info.palette_size).toBeLessThanOrEqual(Math.pow(2, Math.ceil(Math.log2(colors))))
      used.add(info.palette_size!)
    }
  })

  it('decimation keeps the total duration by merging delays', () => {
    const r = encodeAttempt(input(busyFrames(10), 40), { colors: 64, step: 3 })
    expect(r.frameCount).toBe(4) // frames 0, 3, 6, 9
    expect(r.durationMs).toBe(400) // 120 + 120 + 120 + 40
    const reader = new GifReader(r.bytes)
    expect(reader.numFrames()).toBe(4)
    expect(reader.frameInfo(0).delay).toBe(12) // centiseconds
    expect(reader.frameInfo(3).delay).toBe(4)
  })

  it('keeps flat colours exact and survives the small-palette LZW code size', () => {
    const colours: RGB[] = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [250, 250, 20],
    ]
    const f = paint((x, y) => colours[(y < SIZE / 2 ? 0 : 2) + (x < SIZE / 2 ? 0 : 1)]!)
    const r = encodeAttempt(input([f, f]), { colors: 16, step: 1 })
    expectFramesEqual(decodeFrames(r.bytes), [f, f])
  })

  it('preserves transparency', () => {
    // Left half transparent, right half solid; the second frame has a different colour.
    const frames = [
      paint((x) => (x >= SIZE / 2 ? [200, 30, 30] : null)),
      paint((x) => (x >= SIZE / 2 ? [30, 30, 200] : null)),
    ]
    expect(hasTransparency(frames)).toBe(true)
    const r = encodeAttempt(input(frames), { colors: 32, step: 1 })
    expect(r.transparent).toBe(true)
    const decoded = decodeFrames(r.bytes)
    expect(px(decoded[0]!, SIZE, 5, 5)[3]).toBe(0)
    expect(px(decoded[1]!, SIZE, 5, 5)[3]).toBe(0)
    expectFramesEqual(decoded, frames)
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
    const on = encodeAttempt(input(staticBg), { colors: 256, step: 1 }, { diff: true })
    const off = encodeAttempt(input(staticBg), { colors: 256, step: 1 }, { diff: false })
    expectFramesEqual(decodeFrames(on.bytes), decodeFrames(off.bytes))
  })

  it('shrinks animations with a detailed static background a lot', () => {
    const on = encodeAttempt(input(staticBg), { colors: 256, step: 1 }, { diff: true })
    const off = encodeAttempt(input(staticBg), { colors: 256, step: 1 }, { diff: false })
    expect(on.bytes.length).toBeLessThan(off.bytes.length * 0.5)
  })

  it('by default picks whichever variant is smaller', () => {
    for (const frames of [staticBg, busyFrames(8)]) {
      const p = { colors: 64, step: 1 }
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
    const on = encodeAttempt(input(frames), { colors: 16, step: 1 }, { diff: true })
    expectFramesEqual(decodeFrames(on.bytes), frames)
    // every frame that is followed by a "turns transparent" frame must be disposed to background
    expect(disposals(on.bytes).every((d) => d === 2)).toBe(true)
  })

  it('on transparent backgrounds, growing content uses cheap "leave in place" frames and stays exact', () => {
    // A square that only ever grows: nothing turns transparent again, so no wipes are needed.
    const frames = Array.from({ length: 6 }, (_, t) =>
      paint((x, y) => (x < 20 + t * 15 && y < 20 + t * 15 && x >= 10 && y >= 10 ? [40, 160, 220] : null)),
    )
    const on = encodeAttempt(input(frames), { colors: 16, step: 1 }, { diff: true })
    expectFramesEqual(decodeFrames(on.bytes), frames)
    const d = disposals(on.bytes)
    expect(d.slice(0, -1).every((v) => v === 1)).toBe(true)
    expect(d.at(-1)).toBe(2) // last frame is wiped so the loop restarts clean
  })

  it('a single frame has nothing to diff against and still encodes', () => {
    const f = paint((x) => (x > 10 ? [1, 2, 3] : null))
    const r = encodeAttempt(input([f]), { colors: 16, step: 1 })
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

describe('fitToBudget', () => {
  const inp = input(busyFrames(60))

  it('the top rung is very much over budget for this input (so the test means something)', () => {
    expect(encodeAttempt(inp, LADDER[0]!).bytes.length).toBeGreaterThan(BUDGET * 2)
  })

  it('lands under the budget with the best-looking rung that fits', () => {
    const r = fitToBudget(inp, BUDGET)
    expect(r.overBudget).toBe(false)
    expect(r.bytes.length).toBeLessThanOrEqual(BUDGET)
    expect(r.rung).toBeGreaterThan(0)
    // total duration is preserved no matter how many frames were dropped
    expect(r.durationMs).toBe(60 * 40)
    // binary search, not a linear scan
    expect(r.attempts).toBeLessThanOrEqual(2 + Math.ceil(Math.log2(LADDER.length)))
    // the next-better rung really doesn't fit (otherwise we left quality on the table)
    expect(encodeAttempt(inp, LADDER[r.rung - 1]!).bytes.length).toBeGreaterThan(BUDGET)
    // the file parses back as 128×128
    const reader = new GifReader(r.bytes)
    expect([reader.width, reader.height, reader.numFrames()]).toEqual([SIZE, SIZE, r.frameCount])
  })

  it('stops after one encode when the top rung already fits', () => {
    const r = fitToBudget(input(busyFrames(2)), BUDGET)
    expect(r.rung).toBe(0)
    expect(r.attempts).toBe(1)
    expect(r.overBudget).toBe(false)
  })

  it('reports overBudget and returns the smallest rung when nothing fits', () => {
    const r = fitToBudget(inp, 1000)
    expect(r.overBudget).toBe(true)
    expect(r.rung).toBe(LADDER.length - 1)
    expect(r.attempts).toBe(2)
    expect(r.bytes.length).toBeGreaterThan(1000)
  })

  it('reports progress per trial encode', () => {
    const seen: number[] = []
    fitToBudget(inp, BUDGET, (n) => seen.push(n))
    expect(seen).toEqual(seen.map((_, i) => i + 1))
    expect(seen.length).toBeGreaterThanOrEqual(2)
  })

  it('stays fast on pure noise (the quantizer worst case)', { timeout: 30000 }, () => {
    const t0 = performance.now()
    const r = fitToBudget(input(whiteNoiseFrames(30)), BUDGET)
    // Unbounded, one gifenc quantize of 16 noisy frames takes 4–7 s *per trial*.
    expect(performance.now() - t0).toBeLessThan(10000)
    expect(r.bytes.length).toBeGreaterThan(0)
  })
})

describe('output sizes', () => {
  const SIZES = [128, 96, 80, 64, 48, 32]

  it.each(SIZES)('%ipx: writes a valid square GIF under budget', (px) => {
    const r = fitToBudget(input(busyFrames(60, px), 40, px), BUDGET)
    const reader = new GifReader(r.bytes)
    expect([reader.width, reader.height]).toEqual([px, px])
    expect(r.overBudget).toBe(false)
    expect(r.bytes.length).toBeLessThanOrEqual(BUDGET)
    expect(r.durationMs).toBe(60 * 40)
  })

  it('smaller sizes fit at a better quality rung (more frames and colours)', () => {
    const rung = (px: number) => fitToBudget(input(busyFrames(60, px), 40, px), BUDGET).rung
    const at128 = rung(128)
    expect(at128).toBeGreaterThan(0) // 128 px really needs reductions for this animation
    expect(rung(64)).toBeLessThan(at128)
    expect(rung(32)).toBeLessThanOrEqual(rung(64))
  })

  it('a tiny size keeps everything: full colours and every frame', () => {
    const r = fitToBudget(input(busyFrames(30, 32), 40, 32), BUDGET)
    expect(r.rung).toBe(0)
    expect(r.frameCount).toBe(30)
  })
})
