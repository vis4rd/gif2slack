import { GIFEncoder, applyPalette, quantize, type Palette, type PaletteFormat } from 'gifenc'

/** One quality setting: palette size and frame-rate divisor (keep every `step`-th frame). */
export interface EncodeParams {
  colors: number
  step: number
}

/**
 * Quality ladder, best first. The size search walks this: colours drop first (cheap visually),
 * then frame rate. The last rungs are an emergency brake for very long or very busy GIFs.
 */
export const LADDER: readonly EncodeParams[] = [
  // Full frame rate, shrinking palette. Emoji are shown at 20–32 px in chat, where a small palette
  // is hardly visible but a choppy animation is.
  { colors: 256, step: 1 },
  { colors: 192, step: 1 },
  { colors: 128, step: 1 },
  { colors: 96, step: 1 },
  { colors: 64, step: 1 },
  { colors: 48, step: 1 },
  { colors: 32, step: 1 },
  // Then halve the frame rate, then thirds, quarters…
  { colors: 64, step: 2 },
  { colors: 48, step: 2 },
  { colors: 32, step: 2 },
  { colors: 24, step: 2 },
  { colors: 32, step: 3 },
  { colors: 24, step: 3 },
  { colors: 16, step: 3 },
  { colors: 24, step: 4 },
  { colors: 16, step: 4 },
  // Emergency brake for very long or very busy GIFs.
  { colors: 16, step: 6 },
  { colors: 16, step: 8 },
]

export interface EncodeInput {
  /** `size × size` RGBA frames, alpha already 0 or 255. Each must own its whole buffer. */
  frames: Uint8ClampedArray[]
  /** Per-frame delay in ms, same length as `frames`. */
  delaysMs: number[]
  size: number
}

export interface EncodeOptions {
  /**
   * Inter-frame optimisation: pixels that didn't change since the previous frame are written as
   * "transparent", which LZW compresses to almost nothing. It helps animations with a detailed
   * static background and slightly hurts noisy ones, so by default (`undefined`) both variants are
   * written from the same palette and the smaller file wins. Force `true`/`false` to compare.
   */
  diff?: boolean
}

export interface EncodeResult {
  bytes: Uint8Array
  params: EncodeParams
  /** Frames actually written (after decimation). */
  frameCount: number
  /** Total duration as stored in the file (ms). */
  durationMs: number
  /** The output contains transparent pixels. */
  transparent: boolean
}

/** How many frames to sample when building the shared palette. */
const PALETTE_SAMPLE_FRAMES = 16
/**
 * gifenc's quantizer cost grows roughly with the *square* of the number of distinct colour bins
 * (65 536 bins ≈ 4–7 s; a few thousand ≈ milliseconds). Busy photographic content is therefore
 * quantized with coarser 4-bit bins (≤ 4 096), flat emote art keeps the finer 5/6/5-bit bins.
 */
const MAX_FINE_BINS = 6000

export function hasTransparency(frames: Uint8ClampedArray[]): boolean {
  for (const f of frames) {
    for (let i = 3; i < f.length; i += 4) if (f[i] === 0) return true
  }
  return false
}

/** Opaque pixels of evenly spaced frames, as a standalone RGBA array (gifenc ignores byteOffset). */
function sampleOpaquePixels(frames: Uint8ClampedArray[], picks: number[]): Uint8Array {
  const count = Math.min(picks.length, PALETTE_SAMPLE_FRAMES)
  const out = new Uint8Array(count * frames[0]!.length)
  let n = 0
  for (let s = 0; s < count; s++) {
    const f = frames[picks[Math.floor((s * picks.length) / count)]!]!
    for (let i = 0; i < f.length; i += 4) {
      if (f[i + 3] === 0) continue
      out[n++] = f[i]!
      out[n++] = f[i + 1]!
      out[n++] = f[i + 2]!
      out[n++] = 255
    }
  }
  return out.slice(0, n)
}

function pickFormat(pixels: Uint8Array): PaletteFormat {
  const seen = new Uint8Array(65536)
  let bins = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const key = ((pixels[i]! >> 3) << 11) | ((pixels[i + 1]! >> 2) << 5) | (pixels[i + 2]! >> 3)
    if (!seen[key]) {
      seen[key] = 1
      if (++bins > MAX_FINE_BINS) return 'rgb444'
    }
  }
  return 'rgb565'
}

/** Palette indices for a frame; fully transparent pixels get `transparentIndex`. */
function indexFrame(
  rgba: Uint8ClampedArray,
  palette: Palette,
  format: PaletteFormat,
  transparentIndex: number,
): Uint8Array {
  const index = applyPalette(rgba, palette, format)
  for (let p = 0, a = 3; p < index.length; p++, a += 4) {
    if (rgba[a] === 0) index[p] = transparentIndex
  }
  return index
}

interface Prepared {
  size: number
  palette: Palette
  colorDepth: number
  /** Index meaning "transparent" (and, in diff mode, "unchanged"). */
  spare: number
  indexed: Uint8Array[]
  /** Merged delay per written frame, ms. */
  delays: number[]
  anyTransparent: boolean
}

function writeGif(p: Prepared, diff: boolean): Uint8Array {
  const { indexed, spare, size } = p
  const last = indexed.length - 1

  // "Leave in place" can't turn a visible pixel transparent again. Where a frame needs that, the
  // frame before it is disposed to background so the frame can be drawn in full on a clean canvas.
  const needsWipe = indexed.map(
    (cur, j) =>
      diff && p.anyTransparent && j > 0 && cur.some((v, i) => v === spare && indexed[j - 1]![i] !== spare),
  )

  const enc = GIFEncoder()
  indexed.forEach((cur, j) => {
    let out = cur
    if (diff && j > 0 && !needsWipe[j]) {
      const prev = indexed[j - 1]!
      out = cur.map((v, i) => (v === prev[i] ? spare : v))
    }
    // The last frame is wiped too, so the loop restarts on a clean canvas.
    const dispose = diff ? (j === last || needsWipe[j + 1] ? 2 : 1) : p.anyTransparent ? 2 : -1

    enc.writeFrame(out, size, size, {
      palette: j === 0 ? p.palette : undefined,
      delay: p.delays[j],
      repeat: 0,
      colorDepth: p.colorDepth,
      transparent: diff || p.anyTransparent,
      transparentIndex: spare,
      dispose,
    })
  })
  enc.finish()
  return enc.bytes()
}

/** Encode with one fixed setting. Keeps total duration: dropped frames' delays are merged. */
export function encodeAttempt(
  input: EncodeInput,
  params: EncodeParams,
  options: EncodeOptions = {},
): EncodeResult {
  const { frames, delaysMs, size } = input
  const n = frames.length
  const step = Math.max(1, params.step)

  const kept: number[] = []
  for (let i = 0; i < n; i += step) kept.push(i)

  // One palette for the whole animation, from opaque pixels only (alpha is handled separately, so
  // we never need gifenc's 4-bit-per-channel rgba mode). One extra index, `spare`, is appended
  // after quantizing: it means "transparent" and, with the diff optimisation, "unchanged".
  const pixels = sampleOpaquePixels(frames, kept)
  const format = pickFormat(pixels)
  const base: Palette =
    pixels.length > 0 ? quantize(pixels, Math.max(1, params.colors - 1), { format }) : [[0, 0, 0]]
  const spare = base.length
  const palette: Palette = [...base, [0, 0, 0]]
  const indexed = kept.map((i) => indexFrame(frames[i]!, base, format, spare))

  const delays = kept.map((frameIndex) => {
    let d = 0
    for (let k = frameIndex; k < Math.min(frameIndex + step, n); k++) d += delaysMs[k]!
    return d
  })

  const prepared: Prepared = {
    size,
    palette,
    // LZW code size: gifenc defaults to 8 bits, which wastes space on small palettes.
    colorDepth: Math.max(2, Math.ceil(Math.log2(palette.length))),
    spare,
    indexed,
    delays,
    anyTransparent: indexed.some((ix) => ix.includes(spare)),
  }

  const variants = options.diff === undefined ? [false, true] : [options.diff]
  let bytes: Uint8Array | null = null
  for (const diff of variants) {
    if (diff && kept.length < 2) continue // nothing to diff against
    const candidate = writeGif(prepared, diff)
    if (!bytes || candidate.length < bytes.length) bytes = candidate
  }
  bytes ??= writeGif(prepared, false)

  return {
    bytes,
    params,
    frameCount: kept.length,
    // gifenc stores delays in whole 1/100 s
    durationMs: delays.reduce((sum, d) => sum + Math.round(d / 10) * 10, 0),
    transparent: prepared.anyTransparent,
  }
}

export interface FitResult extends EncodeResult {
  /** Index into the ladder that was used. */
  rung: number
  /** True when even the smallest rung was over budget (the result is then the smallest one). */
  overBudget: boolean
  /** How many trial encodes were run. */
  attempts: number
}

/**
 * Find the best-looking ladder rung whose output is ≤ `maxBytes`: try the top rung first, then
 * binary-search (sizes shrink monotonically down the ladder, give or take noise).
 */
export function fitToBudget(
  input: EncodeInput,
  maxBytes: number,
  onAttempt?: (attempts: number) => void,
  ladder: readonly EncodeParams[] = LADDER,
  options: EncodeOptions = {},
): FitResult {
  const cache = new Map<number, EncodeResult>()
  let attempts = 0
  const tryRung = (i: number): EncodeResult => {
    let r = cache.get(i)
    if (!r) {
      r = encodeAttempt(input, ladder[i]!, options)
      cache.set(i, r)
      attempts++ // not inside the optional call: `f?.(++n)` skips the argument when f is undefined
      onAttempt?.(attempts)
    }
    return r
  }
  const done = (rung: number, overBudget: boolean): FitResult => ({
    ...tryRung(rung),
    rung,
    overBudget,
    attempts,
  })

  if (tryRung(0).bytes.length <= maxBytes) return done(0, false)

  const last = ladder.length - 1
  if (tryRung(last).bytes.length > maxBytes) return done(last, true)

  let tooBig = 0 // known to be over budget
  let fits = last // known to fit
  while (fits - tooBig > 1) {
    const mid = (tooBig + fits) >> 1
    if (tryRung(mid).bytes.length <= maxBytes) fits = mid
    else tooBig = mid
  }
  return done(fits, false)
}
