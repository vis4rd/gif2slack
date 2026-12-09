import { GifDecoder } from './decode'
import { fitToBudget } from './encode'
import { countColors } from './gifinfo'
import { previewScale } from './preview'
import { clampRange, pickOutputFrames } from './timeline'
import { createRenderer } from './render'
import type {
  AnalyzeRequest,
  ConvertReport,
  ConvertRequest,
  FramesRequest,
  WorkerRequest,
  WorkerResponse,
} from './protocol'

/**
 * Heavy GIF work, off the UI thread. One worker instance handles one task:
 *  - `convert`: decode → crop/resample every frame → search for the best quality that fits the
 *    size budget. Cancelling = the UI terminates the worker.
 *  - `analyze`: count the distinct colours of a GIF.
 *  - `frames`: decode every frame into a (downscaled) bitmap for the animated previews.
 */

/** At most this many frames are rendered and encoded; more are evenly thinned (memory/time bound). */
const MAX_RENDER_FRAMES = 600

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(msg, transfer)

/** The encode phase has an unknown number of trial encodes; ~6 is typical for binary search. */
const EXPECTED_ATTEMPTS = 6

function run(req: ConvertRequest): void {
  const dec = new GifDecoder(req.data)
  const renderer = createRenderer(dec.width, dec.height, req.crop, req.out)
  const range = clampRange(dec.frameCount, req.range)
  const picked = pickOutputFrames(dec.delaysMs, range, MAX_RENDER_FRAMES)

  const frames: Uint8ClampedArray[] = []
  const delaysMs: number[] = []
  let lastPct = -1
  // Frames before the range are still decoded (later frames are drawn on top of them), just not
  // rendered; decoding stops after the last wanted frame.
  for (const f of dec.frames()) {
    if (f.index > range.last) break
    if (f.index !== picked.indices[frames.length]) continue
    delaysMs.push(picked.delaysMs[frames.length]!)
    frames.push(renderer.render(f.rgba))

    const pct = Math.floor((frames.length / picked.indices.length) * 100)
    if (pct !== lastPct) post({ type: 'progress', stage: 'render', pct: (lastPct = pct) })
  }

  const fit = fitToBudget({ frames, delaysMs, size: req.out }, req.maxBytes, (n) =>
    post({ type: 'progress', stage: 'encode', pct: Math.min(99, Math.round((n / EXPECTED_ATTEMPTS) * 100)) }),
  )

  const report: ConvertReport = {
    size: req.out,
    colors: fit.params.colors,
    // overall thinning: the size search's step times how many source frames each rendered frame stands for
    step: fit.params.step * (picked.indices.length > 0 ? (range.last - range.first + 1) / picked.indices.length : 1),
    frames: fit.frameCount,
    sourceFrames: range.last - range.first + 1,
    durationMs: fit.durationMs,
    fps: fit.durationMs > 0 ? (fit.frameCount * 1000) / fit.durationMs : 0,
    bytes: fit.bytes.length,
    overBudget: fit.overBudget,
    transparent: fit.transparent,
    attempts: fit.attempts,
  }
  post({ type: 'done', bytes: fit.bytes, report }, [fit.bytes.buffer])
}

function analyze(req: AnalyzeRequest): void {
  post({ type: 'colors', ...countColors(req.data) })
}

/** Preview frames are posted in batches so the first one shows up while the rest still decode. */
const FRAMES_PER_BATCH = 8

function previewFrames(req: FramesRequest): void {
  const dec = new GifDecoder(req.data)
  const scale = previewScale(dec.width, dec.height, dec.frameCount)
  const pw = Math.max(1, Math.round(dec.width * scale))
  const ph = Math.max(1, Math.round(dec.height * scale))

  const make = (w: number, h: number) => {
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available in this browser.')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    return { canvas, ctx }
  }
  const full = make(dec.width, dec.height)
  const small = scale < 1 ? make(pw, ph) : null

  let batch: ImageBitmap[] = []
  const flush = () => {
    if (batch.length) post({ type: 'frames', bitmaps: batch }, batch)
    batch = []
  }
  for (const f of dec.frames()) {
    full.ctx.putImageData(new ImageData(f.rgba as Uint8ClampedArray<ArrayBuffer>, dec.width, dec.height), 0, 0)
    if (small) {
      small.ctx.clearRect(0, 0, pw, ph)
      small.ctx.drawImage(full.canvas, 0, 0, dec.width, dec.height, 0, 0, pw, ph)
      batch.push(small.canvas.transferToImageBitmap())
    } else {
      batch.push(full.canvas.transferToImageBitmap()) // resets the canvas; the next frame refills it
    }
    if (batch.length >= FRAMES_PER_BATCH) flush()
  }
  flush()
  post({ type: 'frames-done' })
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  try {
    const req = ev.data
    if (req.type === 'analyze') analyze(req)
    else if (req.type === 'frames') previewFrames(req)
    else run(req)
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
