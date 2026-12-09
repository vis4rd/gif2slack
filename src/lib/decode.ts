import { GifReader } from 'omggif'

/** Browsers show frames with a delay under ~20 ms (GIF delay 0 or 1) at 100 ms; we match that. */
export const MIN_DELAY_MS = 20
export const FALLBACK_DELAY_MS = 100

/** GIF delays are in 1/100 s. */
export function normalizeDelayMs(delayCentiseconds: number): number {
  const ms = delayCentiseconds * 10
  return ms < MIN_DELAY_MS ? FALLBACK_DELAY_MS : ms
}

export interface DecodedFrame {
  index: number
  /**
   * The fully composited canvas (width × height RGBA) after this frame. This is ONE buffer reused
   * for every frame — draw or copy it before pulling the next frame.
   */
  rgba: Uint8ClampedArray
  delayMs: number
}

function clearRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const x0 = Math.max(0, x)
  const x1 = Math.min(width, x + w)
  const y1 = Math.min(height, y + h)
  for (let row = Math.max(0, y); row < y1; row++) {
    buf.fill(0, (row * width + x0) * 4, (row * width + x1) * 4)
  }
}

/** Sequential GIF decoder that composites frames honouring disposal methods and transparency. */
export class GifDecoder {
  readonly width: number
  readonly height: number
  readonly frameCount: number
  /** Normalised per-frame delays in ms (see {@link normalizeDelayMs}). */
  readonly delaysMs: number[]
  private readonly reader: GifReader

  constructor(data: Uint8Array) {
    try {
      this.reader = new GifReader(data)
    } catch (e) {
      throw new Error(`Couldn't read this GIF (${e instanceof Error ? e.message : String(e)}).`)
    }
    this.width = this.reader.width
    this.height = this.reader.height
    this.frameCount = this.reader.numFrames()
    if (this.frameCount < 1) throw new Error('This GIF has no frames.')
    this.delaysMs = Array.from({ length: this.frameCount }, (_, i) =>
      normalizeDelayMs(this.reader.frameInfo(i).delay),
    )
  }

  *frames(): Generator<DecodedFrame> {
    const { width, height } = this
    const canvas = new Uint8ClampedArray(width * height * 4)
    let restore: Uint8ClampedArray | null = null
    let prev: ReturnType<GifReader['frameInfo']> | null = null

    for (let i = 0; i < this.frameCount; i++) {
      const info = this.reader.frameInfo(i)

      // Undo the previous frame as its disposal method asks.
      if (prev) {
        if (prev.disposal === 2) clearRect(canvas, width, height, prev.x, prev.y, prev.width, prev.height)
        else if (prev.disposal === 3 && restore) canvas.set(restore)
      }
      // Disposal 3 = "restore to previous": remember what to go back to.
      restore = info.disposal === 3 ? canvas.slice() : null

      this.reader.decodeAndBlitFrameRGBA(i, canvas)
      yield { index: i, rgba: canvas, delayMs: this.delaysMs[i]! }
      prev = info
    }
  }
}
