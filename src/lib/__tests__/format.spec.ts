import { describe, expect, it } from 'vitest'
import { formatBytes, formatColorCount, formatDuration, formatFps } from '../format'

describe('formatBytes', () => {
  it('uses B, KB and MB', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(812)).toBe('812 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(2970)).toBe('2.9 KB')
    expect(formatBytes(120 * 1024)).toBe('120.0 KB')
    expect(formatBytes(1050253)).toBe('1.0 MB')
    expect(formatBytes(12189109)).toBe('11.6 MB')
  })
})

describe('formatDuration', () => {
  it('shows seconds with two decimals, minutes beyond a minute', () => {
    expect(formatDuration(960)).toBe('0.96 s')
    expect(formatDuration(6320)).toBe('6.32 s')
    expect(formatDuration(59_990)).toBe('59.99 s')
    expect(formatDuration(65_200)).toBe('1:05.2')
    expect(formatDuration(600_000)).toBe('10:00.0')
  })
})

describe('formatFps', () => {
  it('rounds whole rates and keeps one decimal otherwise', () => {
    expect(formatFps(25)).toBe('25 fps')
    expect(formatFps(24.98)).toBe('25 fps')
    expect(formatFps(12.5)).toBe('12.5 fps')
    expect(formatFps(9.9)).toBe('9.9 fps')
  })

  it('marks averages of variable delays and still images', () => {
    expect(formatFps(12.4, true)).toBe('≈ 12.4 fps')
    expect(formatFps(null)).toBe('still image')
  })
})

describe('formatColorCount', () => {
  it('groups thousands and marks lower bounds', () => {
    expect(formatColorCount(24)).toBe('24')
    expect(formatColorCount(4298)).toBe('4,298')
    expect(formatColorCount(4298, true)).toBe('≥ 4,298')
  })
})
