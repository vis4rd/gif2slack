import { describe, expect, it } from 'vitest'
import { buildDebugReport, type DebugConversion, type DebugInput } from '../debug'
import { makeGif } from './makeGif'

const original = makeGif({ width: 4, height: 2, frames: [{ delay: 5 }, { delay: 1 }, { delay: 10 }] })
const output = makeGif({ width: 2, height: 2, frames: [{ delay: 20 }] })

const report: DebugConversion = {
  colors: 63,
  colorsReduced: true,
  frames: 1,
  sourceFrames: 2,
  durationMs: 200,
  overBudget: false,
  attempts: 7,
}

const input: DebugInput = {
  origin: { kind: 'url', input: '7tv.app/emotes/abc', url: 'https://cdn.7tv.app/emote/abc/4x.gif' },
  original: { bytes: original, colors: { count: 3, approximate: false, transparent: false } },
  output: { bytes: output, colors: { count: 1, approximate: false, transparent: true }, report },
  settings: { crop: { x: 1, y: 0, size: 2 }, range: { first: 1, last: 2 }, outSize: 128 },
  convertError: null,
}

const build = (over: Partial<DebugInput> = {}) =>
  buildDebugReport({ ...input, ...over }, new Date('2026-12-10T12:00:00Z'), 'TestBrowser/1')

/** The cells of the comparison table's line starting with `label`. */
const row = (text: string, label: string) =>
  text
    .slice(text.indexOf('COMPARISON'))
    .split('\n')
    .find((l) => l.trim().startsWith(label))!
    .trim()
    .split(/ {2,}/)

describe('buildDebugReport', () => {
  it('records when, where, the link and the settings', () => {
    const text = build()
    expect(text).toContain('Generated: 2026-12-10T12:00:00.000Z')
    expect(text).toContain('Browser: TestBrowser/1')
    expect(text).toContain('Link: https://cdn.7tv.app/emote/abc/4x.gif')
    expect(text).toContain('Typed or pasted: 7tv.app/emotes/abc')
    expect(text).toContain('Crop: x=1 y=0 size=2')
    expect(text).toContain('Time range: frames 2-3 of 3 (50-250 ms)')
    expect(text).toContain('Palette colours: 63 (reduced to fit)')
  })

  it('names the file when there is no link', () => {
    const text = build({ origin: { kind: 'file', fileName: 'cat.gif' } })
    expect(text).toContain('File: cat.gif')
    expect(text).not.toContain('Link:')
  })

  it('puts original and output side by side', () => {
    const text = build()
    expect(row(text, 'Resolution')).toEqual(['Resolution', '4 x 2', '2 x 2'])
    expect(row(text, 'Frames')).toEqual(['Frames', '3', '1'])
    expect(row(text, 'Colours')).toEqual(['Colours', '3', '1'])
    expect(row(text, 'File size')).toEqual([
      'File size',
      `${original.length} B (${original.length} B)`,
      `${output.length} B (${output.length} B)`,
    ])
  })

  it('shows stored delays next to the ones browsers use', () => {
    const text = build()
    // delay 1 is stored as 10 ms but shown as 100 ms
    expect(row(text, 'Duration (as shown)')[1]).toBe('250 ms (0.25 s)')
    expect(row(text, 'Duration (as stored)')[1]).toBe('160 ms')
    const frames = text.slice(text.indexOf('ORIGINAL FRAMES'), text.indexOf('OUTPUT FRAMES')).trim().split('\n')
    expect(frames).toHaveLength(2 + 3) // title, header, one line per frame
    expect(frames[3]!.trim().split(/ {2,}/).slice(0, 3)).toEqual(['2', '1', '100'])
  })

  it('works before an emoji exists, or after a failed conversion', () => {
    const none = build({ output: null })
    expect(none).toContain('No emoji has been made with these settings.')
    expect(none).not.toContain('OUTPUT FRAMES')
    expect(row(none, 'Resolution')).toEqual(['Resolution', '4 x 2', '-'])

    expect(build({ output: null, convertError: 'boom' })).toContain('Failed: boom')
  })

  it('still reports on a GIF that cannot be read', () => {
    const text = build({ original: { bytes: new Uint8Array(64).fill(3), colors: null }, output: null })
    expect(text).toContain("Couldn't read the original: Couldn't read this GIF")
    expect(text).toContain('Link: https://cdn.7tv.app/emote/abc/4x.gif')
  })
})
