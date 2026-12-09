import { halvings, roundCrop, type Crop } from './crop'

/**
 * Canvas side of the pipeline (needs OffscreenCanvas, so browser/worker only): crop a square out of
 * a composited GIF frame and resample it to `out × out`.
 */

interface Level {
  canvas: OffscreenCanvas
  ctx: OffscreenCanvasRenderingContext2D
  w: number
  h: number
}

export interface FrameRenderer {
  /** Returns a fresh `out × out` RGBA array with 1-bit alpha (every pixel fully opaque or fully clear). */
  render(rgba: Uint8ClampedArray): Uint8ClampedArray
}

function makeLevel(w: number, h: number, readback = false): Level {
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', readback ? { willReadFrequently: true } : undefined)
  if (!ctx) throw new Error('Canvas is not available in this browser.')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx, w, h }
}

export function createRenderer(
  srcW: number,
  srcH: number,
  cropIn: Crop,
  out: number,
): FrameRenderer {
  const crop = roundCrop(cropIn)

  // Big crops are halved repeatedly first (2× steps are an exact box filter), then a final
  // ≤2× resample lands on `out`. Each level is allocated once and reused for every frame.
  const chain: Level[] = [makeLevel(srcW, srcH)]
  for (let i = 0, n = halvings(crop.size, out); i < n; i++) {
    const prev = chain[chain.length - 1]!
    chain.push(makeLevel(Math.max(1, Math.ceil(prev.w / 2)), Math.max(1, Math.ceil(prev.h / 2))))
  }
  const first = chain[0]!
  const last = chain[chain.length - 1]!
  const dest = makeLevel(out, out, true)

  // Where the crop lands in the last level, and the final scale factor per axis.
  const sx = last.w / srcW
  const sy = last.h / srcH
  const kx = out / (crop.size * sx)
  const ky = out / (crop.size * sy)

  return {
    render(rgba) {
      first.ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, srcW, srcH), 0, 0)

      for (let i = 1; i < chain.length; i++) {
        const from = chain[i - 1]!
        const to = chain[i]!
        to.ctx.clearRect(0, 0, to.w, to.h)
        // Stretch to the exact level size so odd dimensions don't leave a half-transparent edge.
        to.ctx.drawImage(from.canvas, 0, 0, from.w, from.h, 0, 0, to.w, to.h)
      }

      // Draw the whole level with a negative offset: the parts of the crop outside the GIF are
      // simply never painted (transparent), and the canvas clips the rest.
      dest.ctx.clearRect(0, 0, out, out)
      dest.ctx.drawImage(
        last.canvas,
        0,
        0,
        last.w,
        last.h,
        -crop.x * sx * kx,
        -crop.y * sy * ky,
        last.w * kx,
        last.h * ky,
      )

      const data = dest.ctx.getImageData(0, 0, out, out).data
      for (let i = 3; i < data.length; i += 4) {
        if (data[i]! < 128) {
          data[i - 3] = data[i - 2] = data[i - 1] = data[i] = 0
        } else {
          data[i] = 255
        }
      }
      return data
    },
  }
}
