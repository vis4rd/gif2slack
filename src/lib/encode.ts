import { GIFEncoder, applyPalette, quantize, type Palette, type PaletteFormat } from 'gifenc'
import { fullRange, pickOutputFrames } from './timeline'

/** Palette sizes the size search tries, best first. */
export const COLOR_STEPS: readonly number[] = [256, 192, 128, 96, 64, 48, 32, 24, 16]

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

/** One quality setting: palette size and how many of the input frames to keep. */
export interface EncodeParams {
  colors: number
  frames: number
}

export interface EncodeResult {
  bytes: Uint8Array
  params: EncodeParams
  /** Frames actually written. */
  frameCount: number
  /** Real colours in the palette: one entry less than asked for, because one is kept for "transparent". */
  paletteColors: number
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
function sampleOpaquePixels(frames: Uint8ClampedArray[]): Uint8Array {
  const count = Math.min(frames.length, PALETTE_SAMPLE_FRAMES)
  const out = new Uint8Array(count * frames[0]!.length)
  let n = 0
  for (let s = 0; s < count; s++) {
    const f = frames[Math.floor((s * frames.length) / count)]!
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

/**
 * Every input frame mapped onto one shared palette of (up to) `colors` entries. This is the
 * expensive half of encoding (quantizing + indexing); writing a GIF with any number of frames from
 * it is cheap, which is what lets the size search try many frame counts per palette.
 */
export interface Palettized {
  /** The requested palette size (the palette may hold fewer entries). */
  colors: number
  /** Palette entries plus, at the end, the spare entry. */
  palette: Palette
  /** Index meaning "transparent" (and, in diff mode, "unchanged"). */
  spare: number
  /** LZW code size: gifenc defaults to 8 bits, which wastes space on small palettes. */
  colorDepth: number
  /** One index array per input frame. */
  indexed: Uint8Array[]
  /** Whether each frame has transparent pixels. */
  transparent: boolean[]
}

export function palettize(input: EncodeInput, colors: number): Palettized {
  // One palette for the whole animation, from opaque pixels only (alpha is handled separately, so
  // we never need gifenc's 4-bit-per-channel rgba mode). One extra index, `spare`, is appended
  // after quantizing: it means "transparent" and, with the diff optimisation, "unchanged".
  const pixels = sampleOpaquePixels(input.frames)
  const format = pickFormat(pixels)
  const base: Palette =
    pixels.length > 0 ? quantize(pixels, Math.max(1, colors - 1), { format }) : [[0, 0, 0]]
  const spare = base.length
  const palette: Palette = [...base, [0, 0, 0]]
  const indexed = input.frames.map((f) => indexFrame(f, base, format, spare))
  return {
    colors,
    palette,
    spare,
    colorDepth: Math.max(2, Math.ceil(Math.log2(palette.length))),
    indexed,
    transparent: indexed.map((ix) => ix.includes(spare)),
  }
}

interface Selection {
  indexed: Uint8Array[]
  /** Merged delay per written frame, ms. */
  delays: number[]
  anyTransparent: boolean
}

function writeGif(pal: Palettized, size: number, sel: Selection, diff: boolean): Uint8Array {
  const { indexed } = sel
  const { spare } = pal
  const last = indexed.length - 1

  // "Leave in place" can't turn a visible pixel transparent again. Where a frame needs that, the
  // frame before it is disposed to background so the frame can be drawn in full on a clean canvas.
  const needsWipe = indexed.map(
    (cur, j) =>
      diff && sel.anyTransparent && j > 0 && cur.some((v, i) => v === spare && indexed[j - 1]![i] !== spare),
  )

  const enc = GIFEncoder()
  indexed.forEach((cur, j) => {
    let out = cur
    if (diff && j > 0 && !needsWipe[j]) {
      const prev = indexed[j - 1]!
      out = cur.map((v, i) => (v === prev[i] ? spare : v))
    }
    // The last frame is wiped too, so the loop restarts on a clean canvas.
    const dispose = diff ? (j === last || needsWipe[j + 1] ? 2 : 1) : sel.anyTransparent ? 2 : -1

    enc.writeFrame(out, size, size, {
      palette: j === 0 ? pal.palette : undefined,
      delay: sel.delays[j],
      repeat: 0,
      colorDepth: pal.colorDepth,
      transparent: diff || sel.anyTransparent,
      transparentIndex: spare,
      dispose,
    })
  })
  enc.finish()
  return enc.bytes()
}

/**
 * Write a GIF with `frames` of the input frames, spread evenly. The dropped frames' delays are
 * added to the frame before them, so the total duration is kept.
 */
export function writeSelection(
  pal: Palettized,
  input: EncodeInput,
  frames: number,
  options: EncodeOptions = {},
): EncodeResult {
  const n = input.frames.length
  const k = Math.min(n, Math.max(1, Math.round(frames)))
  const picked = pickOutputFrames(input.delaysMs, fullRange(n), k)
  const sel: Selection = {
    indexed: picked.indices.map((i) => pal.indexed[i]!),
    delays: picked.delaysMs,
    anyTransparent: picked.indices.some((i) => pal.transparent[i]),
  }

  const variants = options.diff === undefined ? [false, true] : [options.diff]
  let bytes: Uint8Array | null = null
  for (const diff of variants) {
    if (diff && k < 2) continue // nothing to diff against
    const candidate = writeGif(pal, input.size, sel, diff)
    if (!bytes || candidate.length < bytes.length) bytes = candidate
  }
  bytes ??= writeGif(pal, input.size, sel, false)

  return {
    bytes,
    params: { colors: pal.colors, frames: k },
    frameCount: k,
    paletteColors: pal.spare,
    // gifenc stores delays in whole 1/100 s
    durationMs: picked.delaysMs.reduce((sum, d) => sum + Math.round(d / 10) * 10, 0),
    transparent: sel.anyTransparent,
  }
}

/** Encode with one fixed setting. */
export function encodeAttempt(
  input: EncodeInput,
  params: EncodeParams,
  options: EncodeOptions = {},
): EncodeResult {
  return writeSelection(palettize(input, params.colors), input, params.frames, options)
}

// --- choosing the setting --------------------------------------------------------------------------

/** Frame rate that already looks smooth; going higher doesn't improve the score. */
const SMOOTH_FPS = 20
/** Palette size that already looks rich enough for a tiny emoji; going higher doesn't improve the score. */
const RICH_COLORS = 48
/** Below this the picture turns blotchy, so each further halving counts extra. */
const POOR_COLORS = 24
const POOR_COLORS_FACTOR = 1.5
/** How much worse halving the frame rate is than halving the palette (below the thresholds above). */
const MOTION_WEIGHT = 3

/**
 * Lower is better. Both frame rate and palette size are judged on a log scale (halving either is
 * equally bad) and stop mattering once they are "good enough": above ~20 fps or ~48 colours more of
 * either adds nothing. Choppy motion counts for more than a smaller palette, because emoji are shown
 * tiny, where a palette is hardly noticeable but a slideshow is; but under 24 colours the picture
 * degrades fast, so that is only chosen when it rescues the frame rate. Ties go to more frames, then
 * colours.
 */
export function qualityCost(colors: number, frames: number, totalFrames: number, durationMs: number): number {
  const fps = durationMs > 0 ? (frames * 1000) / durationMs : SMOOTH_FPS
  const motion = Math.log(Math.max(1, SMOOTH_FPS / fps))
  const colour = Math.log(Math.max(1, RICH_COLORS / colors)) * (colors < POOR_COLORS ? POOR_COLORS_FACTOR : 1)
  const tieBreak = 0.02 * Math.log(totalFrames / frames) + 0.02 * Math.log(256 / colors)
  return MOTION_WEIGHT * motion + colour + tieBreak
}

export interface FitResult extends EncodeResult {
  /** Even one frame at the smallest palette was over budget (the result is then that single frame). */
  overBudget: boolean
  /** How many trial encodes were run. */
  attempts: number
}

/**
 * Find the best-looking GIF that is at most `maxBytes`. For each palette size, from richest to
 * poorest, binary-search the largest number of frames that fits (fewer colours never need fewer
 * frames, so each search starts where the last one ended), then keep the combination with the lowest
 * {@link qualityCost}. The budget gets used up instead of being left to coarse quality steps.
 */
export function fitToBudget(
  input: EncodeInput,
  maxBytes: number,
  onAttempt?: (attempts: number) => void,
  options: EncodeOptions = {},
): FitResult {
  const n = input.frames.length
  const durationMs = input.delaysMs.reduce((sum, d) => sum + d, 0)
  let attempts = 0
  const fits = (r: EncodeResult) => r.bytes.length <= maxBytes

  let best: EncodeResult | null = null
  let bestCost = Infinity
  let known = 1 // this many frames fit at the previous palette size, so they fit at this one too
  let smallest: Palettized | null = null

  for (const colors of COLOR_STEPS) {
    // Even all frames at this palette size can't beat what we have: richer palettes were tried first.
    if (best && qualityCost(colors, n, n, durationMs) >= bestCost) break

    const pal = (smallest = palettize(input, colors))
    const attempt = (k: number) => {
      attempts++ // not inside the optional call: `f?.(++n)` skips the argument when f is undefined
      onAttempt?.(attempts)
      return writeSelection(pal, input, k, options)
    }

    let found: EncodeResult | null = null
    const all = attempt(n)
    if (fits(all)) {
      found = all
    } else {
      // largest k in [known, n - 1] that fits; `lo` is believed to fit but never tried yet
      let lo = known
      let hi = n - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        const r = attempt(mid)
        if (fits(r)) {
          found = r
          lo = mid
        } else {
          hi = mid - 1
        }
      }
      if (!found || found.frameCount !== lo) {
        // `lo` was only assumed to fit. If it doesn't (sizes aren't perfectly monotone), keep what we have.
        const r = attempt(lo)
        if (fits(r)) found = r
      }
    }

    if (found) {
      known = Math.max(known, found.frameCount)
      const cost = qualityCost(colors, found.frameCount, n, durationMs)
      if (cost < bestCost) {
        best = found
        bestCost = cost
      }
      if (found.frameCount === n) break // all frames at this palette: fewer colours can only be worse
    }
  }

  if (best) return { ...best, overBudget: false, attempts }

  // Not even a single frame fits: report the smallest thing we can make.
  const last = smallest ?? palettize(input, COLOR_STEPS[COLOR_STEPS.length - 1]!)
  attempts++
  onAttempt?.(attempts)
  return { ...writeSelection(last, input, 1, options), overBudget: true, attempts }
}
