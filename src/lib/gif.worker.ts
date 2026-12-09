import { GifDecoder } from './decode'
import { fitToBudget } from './encode'
import { countColors } from './gifinfo'
import { createRenderer } from './render'
import type {
  AnalyzeRequest,
  ConvertReport,
  ConvertRequest,
  WorkerRequest,
  WorkerResponse,
} from './protocol'

/**
 * Heavy GIF work, off the UI thread. One worker instance handles one task:
 *  - `convert`: decode → crop/resample every frame → search for the best quality that fits the
 *    size budget. Cancelling = the UI terminates the worker.
 *  - `analyze`: count the distinct colours of a GIF.
 */

/** Source GIFs with more frames than this are evenly thinned before rendering (memory/time bound). */
const MAX_FRAMES = 600

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(msg, transfer)

/** The encode phase has an unknown number of trial encodes; ~6 is typical for binary search. */
const EXPECTED_ATTEMPTS = 6

function run(req: ConvertRequest): void {
  const dec = new GifDecoder(req.data)
  const renderer = createRenderer(dec.width, dec.height, req.crop, req.out)
  const stride = Math.max(1, Math.ceil(dec.frameCount / MAX_FRAMES))

  const frames: Uint8ClampedArray[] = []
  const delaysMs: number[] = []
  let lastPct = -1
  for (const f of dec.frames()) {
    if (f.index % stride !== 0) continue // still composited (disposal needs it), just not rendered
    frames.push(renderer.render(f.rgba))
    let delay = 0
    for (let k = f.index; k < Math.min(f.index + stride, dec.frameCount); k++) delay += dec.delaysMs[k]!
    delaysMs.push(delay)

    const pct = Math.floor((f.index / dec.frameCount) * 100)
    if (pct !== lastPct) post({ type: 'progress', stage: 'render', pct: (lastPct = pct) })
  }

  const fit = fitToBudget({ frames, delaysMs, size: req.out }, req.maxBytes, (n) =>
    post({ type: 'progress', stage: 'encode', pct: Math.min(99, Math.round((n / EXPECTED_ATTEMPTS) * 100)) }),
  )

  const report: ConvertReport = {
    colors: fit.params.colors,
    step: fit.params.step * stride,
    frames: fit.frameCount,
    sourceFrames: dec.frameCount,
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

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  try {
    if (ev.data.type === 'analyze') analyze(ev.data)
    else run(ev.data)
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
