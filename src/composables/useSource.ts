import { onScopeDispose, ref, shallowRef } from 'vue'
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
  /** Object URL of the original GIF, for the (natively animated) `<img>` previews. */
  blobUrl: string
  /** Logical screen size from the GIF header. */
  width: number
  height: number
  /** Suggested emoji name derived from the link / file name. */
  name: string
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

  function setSource(bytes: Uint8Array, name: string) {
    const { width, height } = readGifSize(bytes)
    const blobUrl = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/gif' }))
    if (source.value) URL.revokeObjectURL(source.value.blobUrl)
    source.value = { bytes, blobUrl, width, height, name }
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
      const bytes = await fetchGif(target.url, {
        signal,
        onProgress: (loaded, total) => (progress.value = { loaded, total }),
      })
      if (signal.aborted) return
      setSource(bytes, nameFromUrl(target.url))
      if (target.rewritten) notice.value = `Using the direct image link ${target.url}`
    })

  const loadFile = (file: File) =>
    run(async (signal) => {
      const bytes = await readGifFile(file)
      if (signal.aborted) return
      setSource(bytes, nameFromFile(file.name))
    })

  const cancel = () => controller?.abort()

  onScopeDispose(() => {
    cancel()
    if (source.value) URL.revokeObjectURL(source.value.blobUrl)
  })

  return { source, loading, progress, error, notice, loadUrl, loadFile, cancel }
}
