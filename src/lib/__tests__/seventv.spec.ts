import { describe, expect, it } from 'vitest'
import { readGifInfo } from '../gifinfo'
import { readWebpDelaysMs, retimeGif, sevenTvWebpUrl } from '../seventv'
import { makeGif } from './makeGif'

/** A RIFF/WEBP container with one empty ANMF chunk per delay (enough for the timing reader). */
function makeWebp(delaysMs: number[]): Uint8Array {
  const chunks = delaysMs.flatMap((d) => {
    const c = new Array<number>(24).fill(0)
    c.splice(0, 8, 0x41, 0x4e, 0x4d, 0x46, 16, 0, 0, 0) // "ANMF", size 16
    c.splice(20, 3, d & 0xff, (d >> 8) & 0xff, d >> 16)
    return c
  })
  const text = (s: string) => [...s].map((ch) => ch.charCodeAt(0))
  return new Uint8Array([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), ...chunks])
}

const gif = makeGif({ width: 4, height: 4, frames: [{ delay: 112 }, { delay: 8 }, { delay: 8 }] })

describe('7TV frame timing', () => {
  it('finds the WebP twin of 7TV GIF links only', () => {
    expect(sevenTvWebpUrl('https://cdn.7tv.app/emote/ABC123/4x.gif')).toBe(
      'https://cdn.7tv.app/emote/ABC123/4x.webp',
    )
    expect(sevenTvWebpUrl('https://media.giphy.com/media/abc/giphy.gif')).toBeNull()
  })

  it('reads WebP durations', () => {
    expect(readWebpDelaysMs(makeWebp([1120, 80, 960]))).toEqual([1120, 80, 960])
    expect(readWebpDelaysMs(gif)).toBeNull()
  })

  it('writes the durations into the GIF without touching the input', () => {
    const out = retimeGif(gif, [1120, 80, 960])
    expect(out.changed).toBe(1)
    expect(readGifInfo(out.bytes).delaysMs).toEqual([1120, 80, 960])
    expect(readGifInfo(gif).delaysMs).toEqual([1120, 80, 80])
  })

  it('leaves the GIF alone when the frame counts differ', () => {
    expect(retimeGif(gif, [1120, 960])).toEqual({ bytes: gif, changed: 0 })
  })
})
