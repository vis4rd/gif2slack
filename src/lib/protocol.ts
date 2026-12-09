import type { Crop } from './crop'
import type { FrameRange } from './timeline'

export { MAX_OUTPUT_FRAMES, SLACK_MAX_BYTES, TARGET_BYTES } from './limits'

/** Messages between the UI thread and `gif.worker.ts`. One worker instance per task. */

export interface ConvertRequest {
  type: 'convert'
  /** The GIF file bytes (structured-cloned, so the caller keeps its copy). */
  data: Uint8Array
  /** Square crop in source pixels (may extend beyond the GIF). */
  crop: Crop
  /** Frames to convert (inclusive indices). Earlier frames are still decoded, since later ones build on them. */
  range: FrameRange
  /** Output side in pixels (one of `OUT_SIZES`). */
  out: number
  /** Size target in bytes. */
  maxBytes: number
}

/** Count the distinct colours of a GIF (see `countColors`). */
export interface AnalyzeRequest {
  type: 'analyze'
  data: Uint8Array
}

/** Decode every frame into small bitmaps for the animated previews (see `previewScale`). */
export interface FramesRequest {
  type: 'frames'
  data: Uint8Array
}

export type WorkerRequest = ConvertRequest | AnalyzeRequest | FramesRequest

export interface ConvertReport {
  /** Output side in pixels. */
  size: number
  /** Colours in the output's palette. */
  colors: number
  /** The palette had to be made smaller than the richest setting to fit. */
  colorsReduced: boolean
  /** Frames in the output / in the selected range of the source. */
  frames: number
  sourceFrames: number
  durationMs: number
  fps: number
  bytes: number
  /** Even the smallest setting didn't fit. */
  overBudget: boolean
  transparent: boolean
  attempts: number
}

export type ProgressStage = 'render' | 'encode'

export type WorkerResponse =
  | { type: 'progress'; stage: ProgressStage; pct: number }
  | { type: 'done'; bytes: Uint8Array; report: ConvertReport }
  | { type: 'colors'; count: number; approximate: boolean; transparent: boolean }
  /** A batch of consecutive preview frames, in order (the bitmaps are transferred, not copied). */
  | { type: 'frames'; bitmaps: ImageBitmap[] }
  | { type: 'frames-done' }
  | { type: 'error'; message: string }
