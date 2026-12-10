/**
 * 7TV's GIF files are converted from the uploaded animation, and the conversion can lose frame
 * timing: seen on emote 01FPQXFZN00008ZYPTDH5TZB65, whose last frame lasts 960 ms in the WebP and
 * AVIF but 80 ms in the GIF. We take the timing from the WebP and write it into the GIF.
 */

/** The WebP twin of a 7TV GIF link, or `null` for any other link. */
export function sevenTvWebpUrl(url: string): string | null {
  const m = url.match(/^(https:\/\/cdn\.7tv\.app\/emote\/[A-Za-z0-9]+\/\dx)\.gif$/)
  return m ? `${m[1]}.webp` : null
}

/**
 * Fix the timing of a downloaded 7TV GIF. Best effort: if the WebP can't be had, the GIF is returned
 * as it is.
 */
export async function fixSevenTvTiming(
  url: string,
  gif: Uint8Array,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<RetimedGif> {
  const unchanged = { bytes: gif, changed: 0 }
  const webpUrl = sevenTvWebpUrl(url)
  if (!webpUrl) return unchanged
  try {
    const res = await (opts.fetchImpl ?? fetch)(webpUrl, {
      mode: 'cors',
      referrerPolicy: 'no-referrer',
      signal: opts.signal,
    })
    if (!res.ok) return unchanged
    const delays = readWebpDelaysMs(new Uint8Array(await res.arrayBuffer()))
    return delays ? retimeGif(gif, delays) : unchanged
  } catch {
    return unchanged
  }
}

/** Per-frame durations in ms of an animated WebP; `null` if it isn't one (or is cut short). */
export function readWebpDelaysMs(bytes: Uint8Array): number[] | null {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const delays: number[] = []
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true)
    if (at + 8 + size > bytes.length) return null
    if (tag(at) === 'ANMF' && size >= 16) {
      // ANMF payload: x, y, width, height (3 bytes each), then the 3-byte duration
      delays.push(bytes[at + 20]! | (bytes[at + 21]! << 8) | (bytes[at + 22]! << 16))
    }
    at += 8 + size + (size & 1) // chunks are padded to an even size
  }
  return delays.length ? delays : null
}

/** Offset of each frame's 2-byte delay field; `null` for a frame without a control extension. */
function gifDelayOffsets(b: Uint8Array): (number | null)[] {
  const tableBytes = (packed: number) => (packed & 0x80 ? 3 << ((packed & 7) + 1) : 0)
  const skipSubBlocks = (at: number) => {
    while (at < b.length && b[at] !== 0) at += b[at]! + 1
    return at + 1
  }
  const offsets: (number | null)[] = []
  let pending: number | null = null
  let at = 13 + tableBytes(b[10]!)
  while (at < b.length) {
    if (b[at] === 0x21) {
      if (b[at + 1] === 0xf9) pending = at + 4
      at = skipSubBlocks(at + 2)
    } else if (b[at] === 0x2c) {
      offsets.push(pending)
      pending = null
      // descriptor (10), local palette, LZW code size (1), image data
      at = skipSubBlocks(at + 10 + tableBytes(b[at + 9]!) + 1)
    } else {
      break // trailer
    }
  }
  return offsets
}

export interface RetimedGif {
  bytes: Uint8Array
  /** How many frames got a new delay. */
  changed: number
}

/**
 * Copy of `gif` with its frame delays replaced. Returns the input untouched if the frame counts
 * differ, since there is then no telling which duration belongs to which frame.
 */
export function retimeGif(gif: Uint8Array, delaysMs: number[]): RetimedGif {
  const offsets = gifDelayOffsets(gif)
  if (offsets.length !== delaysMs.length) return { bytes: gif, changed: 0 }
  const bytes = gif.slice()
  let changed = 0
  offsets.forEach((at, i) => {
    if (at === null) return
    const cs = Math.min(0xffff, Math.round(delaysMs[i]! / 10))
    if ((bytes[at]! | (bytes[at + 1]! << 8)) === cs) return
    bytes[at] = cs & 0xff
    bytes[at + 1] = cs >> 8
    changed++
  })
  return changed ? { bytes, changed } : { bytes: gif, changed }
}
