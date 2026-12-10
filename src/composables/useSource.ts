import { onScopeDispose, ref, shallowRef } from 'vue'
import type { SourceOrigin } from '@/lib/debug'
import { fixSevenTvTiming } from '@/lib/seventv'
import {
  LoadError,
  fetchGif,
  nameFromFile,
  nameFromUrl,
  normalizeUrl,
  readGifFile,
  readGifSize,
} from '@/lib/url'

export interface Source {
  bytes: Uint8Array
  /** Logical screen size from the GIF header. */
  width: number
  height: number
  /** Suggested emoji name derived from the link / file name. */
  name: string
  /** The link or file it was loaded from (for the debug dump). */
  origin: SourceOrigin
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Loading the input GIF from a link or a file: state, progress, errors, cancellation. */
export function useSource() {
  const source = shallowRef<Source | null>(null)
  const loading = ref(false)
  const progress = ref<{ loaded: number; total: number } | null>(null)
  const error = ref<string | null>(null)
  /** Non-error info, e.g. which direct link a page link was turned into. */
  const notice = ref<string | null>(null)
  let controller: AbortController | null = null

  function setSource(bytes: Uint8Array, name: string, origin: SourceOrigin) {
    const { width, height } = readGifSize(bytes)
    source.value = { bytes, width, height, name, origin }
  }

  /** Run a load; a newer load (or cancel) aborts the one in flight. */
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    controller?.abort()
    const mine = (controller = new AbortController())
    error.value = null
    notice.value = null
    loading.value = true
    progress.value = null
    try {
      await task(mine.signal)
    } catch (e) {
      if (!(e instanceof LoadError && e.code === 'cancelled')) error.value = messageOf(e)
    } finally {
      if (controller === mine) {
        controller = null
        loading.value = false
        progress.value = null
      }
    }
  }

  const loadUrl = (input: string) =>
    run(async (signal) => {
      const target = normalizeUrl(input)
      const downloaded = await fetchGif(target.url, {
        signal,
        onProgress: (loaded, total) => (progress.value = { loaded, total }),
      })
      const { bytes, changed } = await fixSevenTvTiming(target.url, downloaded, { signal })
      if (signal.aborted) return
      setSource(bytes, nameFromUrl(target.url), {
        kind: 'url',
        input: input.trim(),
        url: target.url,
        retimedFrames: changed,
      })
      const notes = [
        target.rewritten ? `Using the direct image link ${target.url}` : '',
        changed ? "Frame timing corrected from 7TV's WebP version (its GIF had it wrong)." : '',
      ]
      notice.value = notes.filter(Boolean).join('. ') || null
    })

  const loadFile = (file: File) =>
    run(async (signal) => {
      const bytes = await readGifFile(file)
      if (signal.aborted) return
      setSource(bytes, nameFromFile(file.name), { kind: 'file', fileName: file.name })
    })

  const cancel = () => controller?.abort()

  onScopeDispose(cancel)

  return { source, loading, progress, error, notice, loadUrl, loadFile, cancel }
}
