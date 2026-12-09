/** Getting GIF bytes into the app: URL normalisation, CORS-aware fetch, file reading, sniffing. */

export type LoadErrorCode =
  | 'invalid-url'
  | 'network'
  | 'http'
  | 'too-large'
  | 'not-gif'
  | 'page-url'
  | 'cancelled'

export class LoadError extends Error {
  readonly code: LoadErrorCode
  constructor(code: LoadErrorCode, message: string) {
    super(message)
    this.name = 'LoadError'
    this.code = code
  }
}

export const MAX_GIF_BYTES = 25 * 1024 * 1024

const NETWORK_MESSAGE =
  "Couldn't download that link. The server may be offline, or it doesn't allow other websites to " +
  'download its files (CORS). Save the GIF to your computer and drop it onto this page instead.'

export interface NormalizedUrl {
  url: string
  /** True when we swapped a page link for the direct image link. */
  rewritten: boolean
}

/**
 * Validate a pasted link and turn well-known *page* links into direct GIF links:
 *  - 7tv.app/emotes/<id>, cdn.7tv.app/emote/<id>/<anything>  → cdn.7tv.app/emote/<id>/4x.gif
 *  - giphy.com/gifs/<slug>-<id>                              → media.giphy.com/media/<id>/giphy.gif
 * Tenor page links can't be resolved without a server, so they get a helpful error.
 */
export function normalizeUrl(input: string): NormalizedUrl {
  const raw = input.trim()
  if (!raw) throw new LoadError('invalid-url', 'Paste a link to a GIF first.')

  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    throw new LoadError('invalid-url', "That doesn't look like a valid link.")
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new LoadError('invalid-url', 'Only http:// and https:// links are supported.')
  }

  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  const direct = { url: u.href, rewritten: false }
  const rewrite = (url: string): NormalizedUrl =>
    url === u.href ? direct : { url, rewritten: true }

  if (host === '7tv.app') {
    const m = u.pathname.match(/^\/emotes\/([A-Za-z0-9]+)\/?$/)
    if (m) return rewrite(`https://cdn.7tv.app/emote/${m[1]}/4x.gif`)
  } else if (host === 'cdn.7tv.app') {
    const m = u.pathname.match(/^\/emote\/([A-Za-z0-9]+)\/[^/]+$/)
    if (m) return rewrite(`https://cdn.7tv.app/emote/${m[1]}/4x.gif`)
  } else if (host === 'giphy.com') {
    const m = u.pathname.match(/^\/(?:gifs|embed)\/([^/]+)\/?$/)
    if (m) return rewrite(`https://media.giphy.com/media/${m[1]!.split('-').pop()}/giphy.gif`)
  } else if (host === 'tenor.com' && /^\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?view\//.test(u.pathname)) {
    throw new LoadError(
      'page-url',
      "That's a Tenor page, not the GIF file itself. Right-click the GIF → “Copy image address” " +
        '(it should end in .gif), or save the file and drop it here.',
    )
  }
  return direct
}

const ASCII = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to))

export function isGif(bytes: Uint8Array): boolean {
  if (bytes.length < 13) return false
  const sig = ASCII(bytes, 0, 6)
  return sig === 'GIF87a' || sig === 'GIF89a'
}

/** Logical screen size from the GIF header (cheap, no decoding). */
export function readGifSize(bytes: Uint8Array): { width: number; height: number } {
  return { width: bytes[6]! | (bytes[7]! << 8), height: bytes[8]! | (bytes[9]! << 8) }
}

function looksLikeHtml(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, 256)).trimStart().toLowerCase()
  return head.startsWith('<')
}

/** Throw a friendly LoadError unless `bytes` is a usable GIF. */
export function assertGif(bytes: Uint8Array): Uint8Array {
  if (isGif(bytes)) {
    const { width, height } = readGifSize(bytes)
    if (width > 0 && height > 0) return bytes
    throw new LoadError('not-gif', 'That GIF has no image size information.')
  }
  if (looksLikeHtml(bytes)) {
    throw new LoadError(
      'page-url',
      "That link is a web page, not a GIF file. Right-click the GIF → “Copy image address” " +
        '(it should end in .gif), or save the file and drop it here.',
    )
  }
  throw new LoadError('not-gif', "That file isn't a GIF.")
}

export interface FetchOptions {
  signal?: AbortSignal
  onProgress?: (loaded: number, total: number) => void
  /** Injectable for tests. */
  fetchImpl?: typeof fetch
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

function tooLarge(): LoadError {
  return new LoadError(
    'too-large',
    `That file is larger than ${MAX_GIF_BYTES / 1024 / 1024} MB. Try a smaller GIF.`,
  )
}

export async function fetchGif(url: string, opts: FetchOptions = {}): Promise<Uint8Array> {
  const doFetch = opts.fetchImpl ?? fetch
  let res: Response
  try {
    res = await doFetch(url, { mode: 'cors', referrerPolicy: 'no-referrer', signal: opts.signal })
  } catch (e) {
    if (isAbort(e)) throw new LoadError('cancelled', 'Cancelled.')
    throw new LoadError('network', NETWORK_MESSAGE)
  }
  if (!res.ok) {
    throw new LoadError(
      'http',
      `The server answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`,
    )
  }

  const total = Number(res.headers.get('content-length')) || 0
  if (total > MAX_GIF_BYTES) throw tooLarge()

  try {
    if (!res.body) {
      const all = new Uint8Array(await res.arrayBuffer())
      if (all.length > MAX_GIF_BYTES) throw tooLarge()
      return assertGif(all)
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      loaded += value.length
      if (loaded > MAX_GIF_BYTES) {
        void reader.cancel()
        throw tooLarge()
      }
      chunks.push(value)
      opts.onProgress?.(loaded, total)
    }
    const all = new Uint8Array(loaded)
    let at = 0
    for (const c of chunks) {
      all.set(c, at)
      at += c.length
    }
    return assertGif(all)
  } catch (e) {
    if (e instanceof LoadError) throw e
    if (isAbort(e)) throw new LoadError('cancelled', 'Cancelled.')
    throw new LoadError('network', NETWORK_MESSAGE)
  }
}

export async function readGifFile(file: Blob): Promise<Uint8Array> {
  if (file.size > MAX_GIF_BYTES) throw tooLarge()
  return assertGif(new Uint8Array(await file.arrayBuffer()))
}

/** Slack emoji names: lowercase letters, digits, `-` and `_`, at most 100 chars. */
export function sanitizeEmojiName(s: string): string {
  const cleaned = s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .slice(0, 100)
    .replace(/^[_-]+|[_-]+$/g, '')
  return cleaned || 'emoji'
}

export function nameFromFile(filename: string): string {
  return sanitizeEmojiName(filename.replace(/\.[a-z0-9]+$/i, ''))
}

export function nameFromUrl(url: string): string {
  try {
    const parts = new URL(url).pathname
      .split('/')
      .filter(Boolean)
      .map((p) => {
        try {
          return decodeURIComponent(p)
        } catch {
          return p
        }
      })
    let last = (parts.pop() ?? '').replace(/\.[a-z0-9]+$/i, '')
    // "4x.gif", "giphy.gif", … carry no information: use the folder name instead.
    if (/^(\d+x|giphy|original|source)$/i.test(last)) last = parts.pop() ?? last
    return sanitizeEmojiName(last)
  } catch {
    return 'emoji'
  }
}
