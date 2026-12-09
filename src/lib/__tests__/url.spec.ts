import { describe, expect, it } from 'vitest'
import {
  LoadError,
  MAX_GIF_BYTES,
  assertGif,
  fetchGif,
  isGif,
  nameFromFile,
  nameFromUrl,
  normalizeUrl,
  readGifFile,
  readGifSize,
  sanitizeEmojiName,
} from '../url'
import { makeGif } from './makeGif'

const gif = () => makeGif({ width: 7, height: 5, frames: [{}] })

function loadError(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(LoadError)
    expect((e as LoadError).code).toBe(code)
    return
  }
  throw new Error('expected a LoadError')
}

async function loadErrorAsync(p: Promise<unknown>, code: string) {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(LoadError)
    expect((e as LoadError).code).toBe(code)
    return
  }
  throw new Error('expected a LoadError')
}

describe('normalizeUrl', () => {
  it('passes direct links through', () => {
    expect(normalizeUrl('  https://example.com/a/b.gif ')).toEqual({
      url: 'https://example.com/a/b.gif',
      rewritten: false,
    })
  })

  it('assumes https when the scheme is missing', () => {
    expect(normalizeUrl('example.com/a.gif').url).toBe('https://example.com/a.gif')
  })

  it('rejects empty input, garbage and non-http schemes', () => {
    loadError(() => normalizeUrl('   '), 'invalid-url')
    loadError(() => normalizeUrl('not a url at all'), 'invalid-url')
    loadError(() => normalizeUrl('http://'), 'invalid-url')
    loadError(() => normalizeUrl('javascript:alert(1)'), 'invalid-url')
    loadError(() => normalizeUrl('ftp://example.com/a.gif'), 'invalid-url')
    loadError(() => normalizeUrl('data:image/gif;base64,R0lGOD'), 'invalid-url')
  })

  it('rewrites 7TV page and non-gif CDN links to the 4x.gif', () => {
    const want = { url: 'https://cdn.7tv.app/emote/01F6MQ33FG000FFJ97ZB8MWV52/4x.gif', rewritten: true }
    expect(normalizeUrl('https://7tv.app/emotes/01F6MQ33FG000FFJ97ZB8MWV52')).toEqual(want)
    expect(normalizeUrl('https://7tv.app/emotes/01F6MQ33FG000FFJ97ZB8MWV52?x=1')).toEqual(want)
    expect(normalizeUrl('https://cdn.7tv.app/emote/01F6MQ33FG000FFJ97ZB8MWV52/2x.webp')).toEqual(want)
    // already the target: untouched, not flagged as rewritten
    expect(normalizeUrl(want.url)).toEqual({ url: want.url, rewritten: false })
  })

  it('rewrites Giphy page links to the media gif', () => {
    expect(normalizeUrl('https://giphy.com/gifs/funny-cat-xT9IgG50Fb7Mi0prBC')).toEqual({
      url: 'https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif',
      rewritten: true,
    })
    expect(normalizeUrl('https://giphy.com/gifs/xT9IgG50Fb7Mi0prBC').url).toBe(
      'https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif',
    )
    // direct media links are left alone
    expect(normalizeUrl('https://media.giphy.com/media/abc/giphy.gif').rewritten).toBe(false)
  })

  it('explains that Tenor page links cannot be used', () => {
    loadError(() => normalizeUrl('https://tenor.com/view/cat-gif-123456'), 'page-url')
    loadError(() => normalizeUrl('https://tenor.com/en-GB/view/cat-gif-123456'), 'page-url')
    // media.tenor.com direct links are fine
    expect(normalizeUrl('https://media.tenor.com/abc/cat.gif').rewritten).toBe(false)
  })
})

describe('sniffing', () => {
  it('recognises GIF87a / GIF89a and reads the logical screen size', () => {
    const g = gif()
    expect(isGif(g)).toBe(true)
    expect(readGifSize(g)).toEqual({ width: 7, height: 5 })
    expect(isGif(new TextEncoder().encode('not a gif at all, just text'))).toBe(false)
    expect(isGif(new Uint8Array(3))).toBe(false)
  })

  it('assertGif gives distinct errors for HTML and other junk', () => {
    expect(assertGif(gif())).toBeInstanceOf(Uint8Array)
    loadError(() => assertGif(new TextEncoder().encode('  <!DOCTYPE html><html></html>')), 'page-url')
    loadError(() => assertGif(new Uint8Array(64).fill(7)), 'not-gif')
    const zeroSize = gif()
    zeroSize.fill(0, 6, 10)
    loadError(() => assertGif(zeroSize), 'not-gif')
  })
})

describe('fetchGif', () => {
  const ok = (body: Uint8Array | string, init?: ResponseInit) => async () => new Response(body, init)

  it('downloads a GIF and reports progress', async () => {
    const g = gif()
    const seen: number[] = []
    const out = await fetchGif('https://x/a.gif', {
      fetchImpl: ok(g) as unknown as typeof fetch,
      onProgress: (loaded) => seen.push(loaded),
    })
    expect(out).toEqual(g)
    expect(seen[seen.length - 1]).toBe(g.length)
  })

  it('sends a cors request without a referrer', async () => {
    let init: RequestInit | undefined
    await fetchGif('https://x/a.gif', {
      fetchImpl: (async (_u: unknown, i?: RequestInit) => {
        init = i
        return new Response(gif())
      }) as unknown as typeof fetch,
    })
    expect(init?.mode).toBe('cors')
    expect(init?.referrerPolicy).toBe('no-referrer')
  })

  it('maps failures to LoadErrors', async () => {
    await loadErrorAsync(
      fetchGif('https://x', {
        fetchImpl: (async () => {
          throw new TypeError('Failed to fetch')
        }) as unknown as typeof fetch,
      }),
      'network',
    )
    await loadErrorAsync(
      fetchGif('https://x', {
        fetchImpl: (async () => {
          throw new DOMException('Aborted', 'AbortError')
        }) as unknown as typeof fetch,
      }),
      'cancelled',
    )
    await loadErrorAsync(
      fetchGif('https://x', { fetchImpl: ok('nope', { status: 404 }) as unknown as typeof fetch }),
      'http',
    )
    await loadErrorAsync(
      fetchGif('https://x', { fetchImpl: ok('<html></html>') as unknown as typeof fetch }),
      'page-url',
    )
    await loadErrorAsync(
      fetchGif('https://x', { fetchImpl: ok('plain text') as unknown as typeof fetch }),
      'not-gif',
    )
  })

  it('refuses files over the size cap, by header and by streamed length', async () => {
    await loadErrorAsync(
      fetchGif('https://x', {
        fetchImpl: ok(gif(), {
          headers: { 'content-length': String(MAX_GIF_BYTES + 1) },
        }) as unknown as typeof fetch,
      }),
      'too-large',
    )
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024)) // endless 1 MB chunks, no header
      },
    })
    await loadErrorAsync(
      fetchGif('https://x', {
        fetchImpl: (async () => new Response(stream)) as unknown as typeof fetch,
      }),
      'too-large',
    )
  })
})

describe('readGifFile', () => {
  it('reads a GIF blob and rejects other files', async () => {
    const g = gif()
    expect(await readGifFile(new Blob([g.slice()]))).toEqual(g)
    await loadErrorAsync(readGifFile(new Blob(['hello'])), 'not-gif')
  })
})

describe('emoji names', () => {
  it('sanitises to Slack rules', () => {
    expect(sanitizeEmojiName('Party Parrot!!')).toBe('party_parrot')
    expect(sanitizeEmojiName('__--a b--__')).toBe('a_b')
    expect(sanitizeEmojiName('???')).toBe('emoji')
    expect(sanitizeEmojiName('x'.repeat(300))).toHaveLength(100)
  })

  it('derives a name from a file name or URL', () => {
    expect(nameFromFile('My Cool.GIF')).toBe('my_cool')
    expect(nameFromUrl('https://example.com/img/dance-party.gif?x=1')).toBe('dance-party')
    // uninformative last segments fall back to the folder
    expect(nameFromUrl('https://cdn.7tv.app/emote/01F6MQ33FG000FFJ97ZB8MWV52/4x.gif')).toBe(
      '01f6mq33fg000ffj97zb8mwv52',
    )
    expect(nameFromUrl('https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif')).toBe(
      'xt9igg50fb7mi0prbc',
    )
    expect(nameFromUrl('https://example.com/')).toBe('emoji')
  })
})
