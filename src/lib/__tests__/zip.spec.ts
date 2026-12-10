import { crc32 as nodeCrc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { crc32, makeZip } from '../zip'

const bytes = (s: string) => new TextEncoder().encode(s)

describe('crc32', () => {
  it('matches the standard check value and zlib', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array())).toBe(0)
    const data = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 255)
    expect(crc32(data)).toBe(nodeCrc32(data))
  })
})

describe('makeZip', () => {
  /** Read the archive the way unzip tools do: end record → central directory → local headers. */
  function readZip(zip: Uint8Array) {
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    const u16 = (at: number) => view.getUint16(at, true)
    const u32 = (at: number) => view.getUint32(at, true)
    const text = (at: number, length: number) => new TextDecoder().decode(zip.subarray(at, at + length))

    const end = zip.length - 22
    expect(u32(end)).toBe(0x06054b50)
    const count = u16(end + 10)
    let at = u32(end + 16)
    expect(at + u32(end + 12)).toBe(end)

    return Array.from({ length: count }, () => {
      expect(u32(at)).toBe(0x02014b50)
      const nameLength = u16(at + 28)
      const local = u32(at + 42)
      const name = text(at + 46, nameLength)
      const size = u32(at + 24)
      const crc = u32(at + 16)
      at += 46 + nameLength

      expect(u32(local)).toBe(0x04034b50)
      expect(u16(local + 8)).toBe(0) // stored
      expect(u32(local + 14)).toBe(crc)
      expect(text(local + 30, u16(local + 26))).toBe(name)
      const from = local + 30 + nameLength
      const data = zip.slice(from, from + size)
      expect(crc32(data)).toBe(crc)
      return { name, data }
    })
  }

  it('stores every file with its name and contents', () => {
    const entries = [
      { name: 'a.gif', data: Uint8Array.from([0, 1, 2, 255]) },
      { name: 'zażółć.txt', data: bytes('hello') },
      { name: 'empty', data: new Uint8Array() },
    ]
    expect(readZip(makeZip(entries))).toEqual(entries)
  })

  it('records the modification time in DOS format', () => {
    const zip = makeZip([{ name: 'a', data: bytes('x') }], new Date(2026, 11, 10, 13, 45, 30))
    const view = new DataView(zip.buffer)
    expect(view.getUint16(10, true)).toBe((13 << 11) | (45 << 5) | 15)
    expect(view.getUint16(12, true)).toBe((46 << 9) | (12 << 5) | 10)
  })
})
