import { GifWriter } from 'omggif'

/** Builds small GIFs for tests with omggif's writer (indexed colour, full control over frames). */

export interface TestFrame {
  x?: number
  y?: number
  w?: number
  h?: number
  /** Palette indices, `w * h` long. Default: all index 1. */
  pixels?: number[]
  /** Centiseconds. Default 10. */
  delay?: number
  disposal?: number
  /** Palette index to treat as transparent. */
  transparent?: number
}

export interface TestGif {
  width: number
  height: number
  /** 0xRRGGBB entries; length must be a power of two. Default: black, red, green, blue. */
  palette?: number[]
  frames: TestFrame[]
}

export const BLACK = 0
export const RED = 1
export const GREEN = 2
export const BLUE = 3
export const DEFAULT_PALETTE = [0x000000, 0xff0000, 0x00ff00, 0x0000ff]

export function makeGif(g: TestGif): Uint8Array {
  const palette = g.palette ?? DEFAULT_PALETTE
  const buf = new Uint8Array(4096 + g.frames.length * (g.width * g.height * 2 + 1024))
  const writer = new GifWriter(buf, g.width, g.height, { palette, loop: 0 })
  for (const f of g.frames) {
    const w = f.w ?? g.width
    const h = f.h ?? g.height
    writer.addFrame(f.x ?? 0, f.y ?? 0, w, h, f.pixels ?? new Array<number>(w * h).fill(RED), {
      delay: f.delay ?? 10,
      disposal: f.disposal ?? 0,
      transparent: f.transparent,
    })
  }
  return buf.slice(0, writer.end())
}

/** RGBA of one pixel from a width-`w` RGBA buffer. */
export function px(rgba: Uint8ClampedArray | Uint8Array, w: number, x: number, y: number) {
  const i = (y * w + x) * 4
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!]
}

/** Small deterministic PRNG so "random" fixtures are reproducible. */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
