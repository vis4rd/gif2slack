/**
 * Pure crop math. All coordinates are in *source GIF pixels* ("world" space), with the GIF
 * occupying (0, 0) – (w, h). The crop is always a square and is allowed to hang outside the GIF
 * (the outside part becomes transparent in the output).
 */

export interface Crop {
  x: number
  y: number
  size: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se'

/** Smallest crop side we allow (source pixels), unless the GIF itself is tinier. */
export const MIN_CROP = 16
/** Slack emoji are 128×128. */
export const OUT_SIZE = 128

function clampTo(v: number, lo: number, hi: number): number {
  return hi < lo ? lo : Math.min(Math.max(v, lo), hi)
}

/**
 * The area the crop editor shows: the GIF plus a margin of half its longest side on every side,
 * so a square can be dragged partly (or, for very wide GIFs, mostly) off the image.
 */
export function stageBounds(w: number, h: number): Rect {
  const m = Math.round(Math.max(w, h) * 0.5)
  return { x: -m, y: -m, w: w + 2 * m, h: h + 2 * m }
}

export function maxCropSize(w: number, h: number): number {
  const b = stageBounds(w, h)
  return Math.min(b.w, b.h)
}

export function minCropSize(w: number, h: number): number {
  return Math.min(MIN_CROP, maxCropSize(w, h))
}

/** Whole GIF visible, centred; the shorter axis is padded with transparency. */
export function fitCrop(w: number, h: number): Crop {
  const size = Math.max(w, h)
  return { x: (w - size) / 2, y: (h - size) / 2, size }
}

/** Largest centred square that stays inside the GIF; the longer axis is cropped. */
export function fillCrop(w: number, h: number): Crop {
  const size = Math.min(w, h)
  return { x: (w - size) / 2, y: (h - size) / 2, size }
}

/**
 * Keep the crop inside the stage and make sure it still overlaps the GIF by at least
 * `min(16, w, h)` pixels on each axis (otherwise the emoji would come out empty).
 */
export function clampCrop(c: Crop, w: number, h: number): Crop {
  const b = stageBounds(w, h)
  const size = clampTo(c.size, minCropSize(w, h), maxCropSize(w, h))
  const overlap = Math.min(MIN_CROP, w, h)
  const x = clampTo(c.x, Math.max(b.x, overlap - size), Math.min(b.x + b.w - size, w - overlap))
  const y = clampTo(c.y, Math.max(b.y, overlap - size), Math.min(b.y + b.h - size, h - overlap))
  return { x, y, size }
}

export function moveCrop(c: Crop, dx: number, dy: number, w: number, h: number): Crop {
  return clampCrop({ x: c.x + dx, y: c.y + dy, size: c.size }, w, h)
}

/** Scale the crop about its centre. `factor > 1` zooms out (bigger square), `< 1` zooms in. */
export function zoomCrop(c: Crop, factor: number, w: number, h: number): Crop {
  const size = c.size * factor
  const cx = c.x + c.size / 2
  const cy = c.y + c.size / 2
  return clampCrop({ x: cx - size / 2, y: cy - size / 2, size }, w, h)
}

/**
 * Drag a corner handle. The opposite corner stays put, the square follows the pointer
 * (using whichever axis the pointer is further along). `(px, py)` is the pointer in world space.
 */
export function resizeCrop(
  start: Crop,
  corner: Corner,
  px: number,
  py: number,
  w: number,
  h: number,
): Crop {
  const b = stageBounds(w, h)
  const east = corner.endsWith('e')
  const south = corner.startsWith('s')
  const ax = east ? start.x : start.x + start.size
  const ay = south ? start.y : start.y + start.size
  const sx = east ? 1 : -1
  const sy = south ? 1 : -1

  const want = Math.max(sx * (px - ax), sy * (py - ay))
  const roomX = east ? b.x + b.w - ax : ax - b.x
  const roomY = south ? b.y + b.h - ay : ay - b.y
  const size = clampTo(want, minCropSize(w, h), Math.min(maxCropSize(w, h), roomX, roomY))

  return clampCrop({ x: east ? ax : ax - size, y: south ? ay : ay - size, size }, w, h)
}

/** Crop → CSS percentages of the stage, for absolutely positioning the box. */
export function stagePercent(c: Crop, w: number, h: number) {
  const b = stageBounds(w, h)
  return {
    left: ((c.x - b.x) / b.w) * 100,
    top: ((c.y - b.y) / b.h) * 100,
    width: (c.size / b.w) * 100,
    height: (c.size / b.h) * 100,
  }
}

/**
 * Where to put the (animated) GIF `<img>` inside a `box × box` px window so that the window shows
 * exactly the crop. Used for the live preview — no pixels are processed for it.
 */
export function previewLayout(w: number, h: number, c: Crop, box: number) {
  const k = box / c.size
  return { width: w * k, height: h * k, left: -c.x * k, top: -c.y * k }
}

/** Integer crop for rendering (integer offsets mean the first blit is an exact copy). */
export function roundCrop(c: Crop): Crop {
  return { x: Math.round(c.x), y: Math.round(c.y), size: Math.max(1, Math.round(c.size)) }
}

/**
 * How many 2× box-filter halvings to do before the final resample so the last step is at most a
 * 2× reduction. One-shot large downscales alias in some browsers.
 */
export function halvings(cropSize: number, out: number): number {
  let n = 0
  let s = cropSize
  while (s > 2 * out) {
    s /= 2
    n++
  }
  return n
}
