import { describe, expect, it } from 'vitest'
import { countColors, readGifInfo } from '../gifinfo'
import { BLACK, BLUE, GREEN, RED, makeGif } from './makeGif'

const W = 4
const H = 2

describe('readGifInfo', () => {
  it('reports size, frames, duration, fps and file size', () => {
    const bytes = makeGif({ width: W, height: H, frames: Array.from({ length: 4 }, () => ({ delay: 4 })) })
    expect(readGifInfo(bytes)).toEqual({
      width: W,
      height: H,
      frames: 4,
      delaysMs: [40, 40, 40, 40],
      durationMs: 160,
      fps: 25,
      variableDelay: false,
      fileBytes: bytes.length,
    })
  })

  it('flags variable delays and uses the average rate', () => {
    // 50 + 50 + 100 ms over 3 frames → 15 fps on average
    const info = readGifInfo(makeGif({ width: W, height: H, frames: [{ delay: 5 }, { delay: 5 }, { delay: 10 }] }))
    expect(info.delaysMs).toEqual([50, 50, 100])
    expect(info.durationMs).toBe(200)
    expect(info.fps).toBeCloseTo(15)
    expect(info.variableDelay).toBe(true)
  })

  it('counts too-short delays as 100 ms, like browsers do', () => {
    // delay 1 (10 ms) is shown as 100 ms, so two frames last 200 ms
    const info = readGifInfo(makeGif({ width: W, height: H, frames: [{ delay: 1 }, { delay: 1 }] }))
    expect(info.delaysMs).toEqual([100, 100])
    expect(info.durationMs).toBe(200)
    expect(info.fps).toBeCloseTo(10)
  })

  it('has no frame rate for a single frame', () => {
    const info = readGifInfo(makeGif({ width: W, height: H, frames: [{ delay: 5 }] }))
    expect(info.frames).toBe(1)
    expect(info.fps).toBeNull()
  })

  it('throws on data that is not a GIF', () => {
    expect(() => readGifInfo(new Uint8Array(64).fill(3))).toThrow(/Couldn't read this GIF/)
  })
})

describe('countColors', () => {
  const sixteen = Array.from({ length: 16 }, (_, i) => (i * 0x101010) & 0xffffff)

  it('counts the colours actually used, not the palette size', () => {
    // 4-entry palette, but only red and green appear
    const bytes = makeGif({
      width: W,
      height: H,
      frames: [{ pixels: [RED, RED, GREEN, GREEN, RED, RED, GREEN, GREEN] }],
    })
    expect(countColors(bytes)).toEqual({ count: 2, approximate: false, transparent: false })
  })

  it('counts colours across all frames', () => {
    const frame = (c: number) => ({ pixels: new Array<number>(W * H).fill(c), disposal: 1 })
    const bytes = makeGif({ width: W, height: H, frames: [frame(RED), frame(GREEN), frame(BLUE)] })
    expect(countColors(bytes).count).toBe(3)
  })

  it('counts a 16-colour palette exactly', () => {
    const bytes = makeGif({
      width: 4,
      height: 4,
      palette: sixteen,
      frames: [{ pixels: Array.from({ length: 16 }, (_, i) => i) }],
    })
    expect(countColors(bytes).count).toBe(16)
  })

  it('does not count transparent pixels as a colour, and reports them', () => {
    const bytes = makeGif({
      width: W,
      height: H,
      frames: [{ pixels: [BLACK, RED, BLACK, RED, BLACK, RED, BLACK, RED], transparent: BLACK }],
    })
    expect(countColors(bytes)).toEqual({ count: 1, approximate: false, transparent: true })
  })

  it('a colour that is only partly hidden by a later frame still counts once', () => {
    const bytes = makeGif({
      width: W,
      height: H,
      frames: [{ disposal: 1 }, { disposal: 1 }, { disposal: 1 }], // red three times
    })
    expect(countColors(bytes).count).toBe(1)
  })

  it('stops at the pixel budget and says the result is a lower bound', () => {
    const frame = (c: number) => ({ pixels: new Array<number>(W * H).fill(c), disposal: 1 })
    const bytes = makeGif({ width: W, height: H, frames: [frame(RED), frame(GREEN), frame(BLUE)] })
    // budget of 8 pixels = one frame
    expect(countColors(bytes, W * H)).toEqual({ count: 1, approximate: true, transparent: false })
    // always counts at least the first frame, even with a tiny budget
    expect(countColors(bytes, 1).count).toBe(1)
  })
})
