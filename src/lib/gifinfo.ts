import { GifDecoder } from './decode'

/** Basic facts about a GIF file, as shown in the info panels. */
export interface GifInfo {
  width: number
  height: number
  frames: number
  /** Per-frame delay in ms (browser-normalised). */
  delaysMs: number[]
  /** Sum of `delaysMs`. */
  durationMs: number
  /** Average frame rate; `null` for a single frame. */
  fps: number | null
  /** Frames have different delays, so `fps` is only an average. */
  variableDelay: boolean
  /** Size of the file itself. */
  fileBytes: number
}

/** Header-level info: no pixel decoding, so it is instant even for big files. Throws on corrupt GIFs. */
export function readGifInfo(bytes: Uint8Array): GifInfo {
  const dec = new GifDecoder(bytes)
  const durationMs = dec.delaysMs.reduce((sum, d) => sum + d, 0)
  return {
    width: dec.width,
    height: dec.height,
    frames: dec.frameCount,
    delaysMs: dec.delaysMs,
    durationMs,
    fps: dec.frameCount > 1 && durationMs > 0 ? (dec.frameCount * 1000) / durationMs : null,
    variableDelay: new Set(dec.delaysMs).size > 1,
    fileBytes: bytes.length,
  }
}

export interface ColorCount {
  /** Distinct opaque colours that actually appear in the animation. */
  count: number
  /** Counting stopped at the pixel budget, so `count` is a lower bound. */
  approximate: boolean
  /** Some pixels are fully transparent (not counted as a colour). */
  transparent: boolean
}

/** Stop counting after this many decoded pixels (about a second in a worker). */
export const COLOR_COUNT_PIXEL_BUDGET = 200_000_000

const popcount = (v: number) => {
  v -= (v >>> 1) & 0x55555555
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}

/**
 * Exact number of distinct opaque RGB colours over all composited frames (what a viewer sees, not
 * the declared palette size). Uses a 2^24-bit set, so memory is a constant 2 MB.
 */
export function countColors(
  bytes: Uint8Array,
  pixelBudget = COLOR_COUNT_PIXEL_BUDGET,
): ColorCount {
  const dec = new GifDecoder(bytes)
  const seen = new Uint32Array(1 << 19)
  const framePixels = dec.width * dec.height
  let decoded = 0
  let approximate = false
  let transparent = false

  for (const f of dec.frames()) {
    if (f.index > 0 && decoded + framePixels > pixelBudget) {
      approximate = true
      break
    }
    decoded += framePixels
    const rgba = f.rgba
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] === 0) {
        transparent = true
        continue
      }
      const key = (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!
      seen[key >>> 5] |= 1 << (key & 31)
    }
  }

  let count = 0
  for (let i = 0; i < seen.length; i++) count += popcount(seen[i]!)
  return { count, approximate, transparent }
}
