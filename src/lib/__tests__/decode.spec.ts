import { describe, expect, it } from 'vitest'
import { GifDecoder, normalizeDelayMs } from '../decode'
import { BLACK, BLUE, GREEN, RED, makeGif, px } from './makeGif'

const W = 4
const H = 2
const R = [255, 0, 0, 255]
const G = [0, 255, 0, 255]
const B = [0, 0, 255, 255]
const CLEAR = [0, 0, 0, 0]

/** Decode and snapshot every composited frame (the decoder reuses one buffer). */
function decodeAll(bytes: Uint8Array) {
  const dec = new GifDecoder(bytes)
  const frames: Uint8ClampedArray[] = []
  for (const f of dec.frames()) frames.push(new Uint8ClampedArray(f.rgba))
  return { dec, frames }
}

describe('normalizeDelayMs', () => {
  it('treats delays under 20 ms like browsers do (as 100 ms)', () => {
    expect(normalizeDelayMs(0)).toBe(100)
    expect(normalizeDelayMs(1)).toBe(100)
    expect(normalizeDelayMs(2)).toBe(20)
    expect(normalizeDelayMs(5)).toBe(50)
    expect(normalizeDelayMs(100)).toBe(1000)
  })
})

describe('GifDecoder', () => {
  it('reads dimensions, frame count and delays', () => {
    const { dec } = decodeAll(
      // delay 1 (not 0): a frame with no graphic-control block would inherit the previous
      // frame's delay in omggif's reader, and omggif's writer skips that block for all-default frames.
      makeGif({ width: W, height: H, frames: [{ delay: 5 }, { delay: 1 }, { delay: 30 }] }),
    )
    expect([dec.width, dec.height, dec.frameCount]).toEqual([W, H, 3])
    expect(dec.delaysMs).toEqual([50, 100, 300])
  })

  it('a plain frame fills the canvas', () => {
    const { frames } = decodeAll(makeGif({ width: W, height: H, frames: [{}] }))
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) expect(px(frames[0]!, W, x, y)).toEqual(R)
  })

  it('disposal 1 (leave in place): later frames draw on top of earlier ones', () => {
    const { frames } = decodeAll(
      makeGif({
        width: W,
        height: H,
        frames: [
          { disposal: 1 },
          { x: 1, y: 0, w: 2, h: 1, pixels: [BLUE, BLUE], disposal: 1 },
        ],
      }),
    )
    expect(px(frames[1]!, W, 0, 0)).toEqual(R)
    expect(px(frames[1]!, W, 1, 0)).toEqual(B)
    expect(px(frames[1]!, W, 2, 0)).toEqual(B)
    expect(px(frames[1]!, W, 3, 0)).toEqual(R)
    expect(px(frames[1]!, W, 1, 1)).toEqual(R)
  })

  it('disposal 2 (restore to background): the frame area becomes transparent for the next frame', () => {
    const { frames } = decodeAll(
      makeGif({
        width: W,
        height: H,
        frames: [
          { disposal: 0 }, // red everywhere, left in place
          { x: 0, y: 0, w: 2, h: 1, pixels: [GREEN, GREEN], disposal: 2 },
          { x: 3, y: 1, w: 1, h: 1, pixels: [BLUE] },
        ],
      }),
    )
    // after frame 1: green patch on red
    expect(px(frames[1]!, W, 0, 0)).toEqual(G)
    expect(px(frames[1]!, W, 2, 0)).toEqual(R)
    // frame 2: patch wiped to *transparent* (not back to red), the rest untouched, new blue pixel
    expect(px(frames[2]!, W, 0, 0)).toEqual(CLEAR)
    expect(px(frames[2]!, W, 1, 0)).toEqual(CLEAR)
    expect(px(frames[2]!, W, 2, 0)).toEqual(R)
    expect(px(frames[2]!, W, 0, 1)).toEqual(R)
    expect(px(frames[2]!, W, 3, 1)).toEqual(B)
  })

  it('disposal 3 (restore to previous): the canvas goes back to what it was before the frame', () => {
    const { frames } = decodeAll(
      makeGif({
        width: W,
        height: H,
        frames: [
          { disposal: 1 },
          { x: 0, y: 0, w: 2, h: 1, pixels: [GREEN, GREEN], disposal: 3 },
          { x: 3, y: 1, w: 1, h: 1, pixels: [BLUE] },
        ],
      }),
    )
    expect(px(frames[1]!, W, 0, 0)).toEqual(G)
    expect(px(frames[2]!, W, 0, 0)).toEqual(R) // green was undone, red is back
    expect(px(frames[2]!, W, 1, 0)).toEqual(R)
    expect(px(frames[2]!, W, 3, 1)).toEqual(B)
  })

  it('transparent pixels do not overwrite what is underneath', () => {
    const { frames } = decodeAll(
      makeGif({
        width: W,
        height: H,
        frames: [
          { disposal: 1 },
          { pixels: [BLACK, GREEN, BLACK, GREEN, BLACK, GREEN, BLACK, GREEN], transparent: BLACK },
        ],
      }),
    )
    expect(px(frames[1]!, W, 0, 0)).toEqual(R)
    expect(px(frames[1]!, W, 1, 0)).toEqual(G)
    expect(px(frames[1]!, W, 2, 1)).toEqual(R)
    expect(px(frames[1]!, W, 3, 1)).toEqual(G)
  })

  it('reuses one buffer for all frames (callers must copy)', () => {
    const dec = new GifDecoder(makeGif({ width: W, height: H, frames: [{}, {}] }))
    const bufs = [...dec.frames()].map((f) => f.rgba)
    expect(bufs[0]).toBe(bufs[1])
  })

  it('throws a readable error for non-GIF data', () => {
    expect(() => new GifDecoder(new Uint8Array(64).fill(1))).toThrow(/Couldn't read this GIF/)
  })
})
