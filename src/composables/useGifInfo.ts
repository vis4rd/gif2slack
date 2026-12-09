import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { readGifInfo, type ColorCount, type GifInfo } from '@/lib/gifinfo'
import type { AnalyzeRequest, WorkerResponse } from '@/lib/protocol'

export type ColorsStatus = 'idle' | 'counting' | 'done' | 'failed'

/**
 * Info about a GIF's bytes. The header-level facts (size, frames, duration, fps) are available
 * immediately; the exact colour count needs every frame decoded, so it is computed in a worker
 * and arrives a moment later. A new `source` cancels the previous count.
 */
export function useGifInfo(source: () => Uint8Array | null | undefined) {
  const info = shallowRef<GifInfo | null>(null)
  const colors = shallowRef<ColorCount | null>(null)
  const colorsStatus = ref<ColorsStatus>('idle')
  const error = ref<string | null>(null)
  let worker: Worker | null = null

  function stop() {
    worker?.terminate()
    worker = null
  }

  watch(
    source,
    (bytes) => {
      stop()
      info.value = null
      colors.value = null
      colorsStatus.value = 'idle'
      error.value = null
      if (!bytes) return

      try {
        info.value = readGifInfo(bytes)
      } catch (e) {
        error.value = e instanceof Error ? e.message : String(e)
        return
      }

      colorsStatus.value = 'counting'
      const w = (worker = new Worker(new URL('../lib/gif.worker.ts', import.meta.url), {
        type: 'module',
      }))
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data
        if (msg.type === 'colors') {
          colors.value = { count: msg.count, approximate: msg.approximate, transparent: msg.transparent }
          colorsStatus.value = 'done'
        } else if (msg.type === 'error') {
          colorsStatus.value = 'failed'
        }
        stop()
      }
      w.onerror = w.onmessageerror = () => {
        colorsStatus.value = 'failed'
        stop()
      }
      const request: AnalyzeRequest = { type: 'analyze', data: bytes }
      w.postMessage(request)
    },
    { immediate: true },
  )

  onScopeDispose(stop)

  return { info, colors, colorsStatus, error }
}
