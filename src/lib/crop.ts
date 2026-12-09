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
/**
 * Output sizes offered in the UI (square, in px). Slack's own size is 128; the smaller ones trade
 * sharpness for room: the same file size then holds more frames and colours.
 */
export const OUT_SIZES = [128, 96, 80, 64, 48, 32] as const
export const DEFAULT_OUT: number = 128

function clampTo(v: number, lo: number, hi: number): number {
  return hi < lo ? lo : Math.min(Math.max(v, lo), hi)
}

/** Overhang the crop may have on every side, as a fraction of the GIF's longest side. */
const STAGE_MARGIN = 0.25
/** Extra room around the "Fit" square so its corner handles aren't cut off by the stage edge. */
const FIT_BREATHING_ROOM = 0.05

/**
 * The area the crop editor shows: the GIF plus a margin on every side, so the square can be dragged
 * partly off the image. The margin is a quarter of the longest side, or more if needed so that the
 * "Fit" square (the GIF's longest side) fits inside with a little room to spare, which a very wide
 * or tall GIF requires.
 */
export function stageBounds(w: number, h: number): Rect {
  const longest = Math.max(w, h)
  const forFit = (longest - Math.min(w, h)) / 2 + longest * FIT_BREATHING_ROOM
  const m = Math.ceil(Math.max(longest * STAGE_MARGIN, forFit))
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

// --- moving with snapping --------------------------------------------------------------------------

/** How close (screen pixels) the square must come to a line before it jumps onto it. */
export const SNAP_PX = 6
/** How far (screen pixels) a drag may stray from a straight line and still count as "straight". */
export const LOCK_PX = 10

export interface Guides {
  /** x positions (source pixels) of vertical lines the square is currently aligned with. */
  x: number[]
  /** y positions of horizontal lines. */
  y: number[]
}

const EPS = 1e-6

/** Shift one axis so that the square's start / middle / end land on the GIF's start / middle / end. */
function snapAxis(start: number, size: number, extent: number, threshold: number) {
  const points = [start, start + size / 2, start + size]
  const targets = [0, extent / 2, extent]
  let shift = 0
  let best = Infinity
  for (const p of points) {
    for (const t of targets) {
      const d = t - p
      if (Math.abs(d) < best) {
        best = Math.abs(d)
        shift = d
      }
    }
  }
  if (best > threshold) return { shift: 0, guides: [] as number[] }
  // every line the (shifted) square is now exactly on, e.g. both edges when it is as wide as the GIF
  const guides = targets.filter((t) => points.some((p) => Math.abs(t - (p + shift)) < EPS))
  return { shift, guides }
}

/**
 * Magnetic edges while moving: if the square's left / centre / right (and top / middle / bottom) is
 * within `threshold` source pixels of the GIF's left / centre / right (top / middle / bottom), shift
 * it onto that line. Axes are independent. `skip` leaves an axis alone (used while it is locked).
 */
export function snapMove(
  c: Crop,
  w: number,
  h: number,
  threshold: number,
  skip: { x?: boolean; y?: boolean } = {},
): { crop: Crop; guides: Guides } {
  const sx = skip.x ? { shift: 0, guides: [] as number[] } : snapAxis(c.x, c.size, w, threshold)
  const sy = skip.y ? { shift: 0, guides: [] as number[] } : snapAxis(c.y, c.size, h, threshold)
  return {
    crop: { x: c.x + sx.shift, y: c.y + sy.shift, size: c.size },
    guides: { x: sx.guides, y: sy.guides },
  }
}

export type LockedAxis = 'horizontal' | 'vertical' | null

/**
 * Keep a nearly straight drag straight. `dx`, `dy` is how far the pointer has moved from where the
 * drag started. Once it has gone further than `threshold` along one axis while straying no more than
 * `threshold` along the other, the stray part is dropped and only the main axis moves. Stray further
 * and the drag is free again.
 */
export function lockAxis(
  dx: number,
  dy: number,
  threshold: number,
): { dx: number; dy: number; axis: LockedAxis } {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax > threshold && ay <= threshold) return { dx, dy: 0, axis: 'horizontal' }
  if (ay > threshold && ax <= threshold) return { dx: 0, dy, axis: 'vertical' }
  return { dx, dy, axis: null }
}
