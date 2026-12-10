/**
 * A minimal ZIP writer. Files are stored uncompressed: the GIFs it carries are compressed already,
 * so a deflate step (and a dependency to do it) would gain nothing.
 */

export interface ZipEntry {
  name: string
  data: Uint8Array
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Version 2.0 of the ZIP format, and the flag saying file names are UTF-8. */
const VERSION = 20
const UTF8_NAMES = 0x0800

/** Little-endian record: each field is [value, size in bytes]. */
function record(fields: [number, 2 | 4][]): Uint8Array {
  const out = new Uint8Array(fields.reduce((sum, [, size]) => sum + size, 0))
  const view = new DataView(out.buffer)
  let at = 0
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true)
    else view.setUint32(at, value, true)
    at += size
  }
  return out
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function makeZip(entries: ZipEntry[], modified = new Date()): Uint8Array<ArrayBuffer> {
  // MS-DOS date and time, in local time, as ZIP expects.
  const time = (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1)
  const date = ((modified.getFullYear() - 1980) << 9) | ((modified.getMonth() + 1) << 5) | modified.getDate()

  const files: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name)
    const size = entry.data.length
    // The fields the local header and the central directory entry have in common.
    const common: [number, 2 | 4][] = [
      [VERSION, 2],
      [UTF8_NAMES, 2],
      [0, 2], // method: stored
      [time, 2],
      [date, 2],
      [crc32(entry.data), 4],
      [size, 4], // compressed
      [size, 4], // uncompressed
      [name.length, 2],
      [0, 2], // extra field length
    ]

    const header = record([[0x04034b50, 4], ...common])
    files.push(header, name, entry.data)

    directory.push(
      record([
        [0x02014b50, 4],
        [VERSION, 2], // made by
        ...common,
        [0, 2], // comment length
        [0, 2], // disk number
        [0, 2], // internal attributes
        [0, 4], // external attributes
        [offset, 4],
      ]),
      name,
    )
    offset += header.length + name.length + size
  }

  const end = record([
    [0x06054b50, 4],
    [0, 2], // this disk
    [0, 2], // disk with the directory
    [entries.length, 2],
    [entries.length, 2],
    [directory.reduce((sum, p) => sum + p.length, 0), 4],
    [offset, 4],
    [0, 2], // comment length
  ])

  return concat([...files, ...directory, end])
}
