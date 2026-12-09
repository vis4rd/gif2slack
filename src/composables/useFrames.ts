import { nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { FramesRequest, WorkerResponse } from '@/lib/protocol'

export type FramesStatus = 'idle' | 'decoding' | 'ready' | 'failed'

/**
 * Decodes a GIF into one bitmap per frame (downscaled to a memory budget) in a worker, for the
 * animated previews. Frames stream in: `bitmaps` grows while `status` is `decoding`, so the first
 * frame can be shown before the rest are done. A new `source` starts over and frees the old bitmaps.
 */
export function useFrames(source: () => Uint8Array | null | undefined) {
  // Replaced (not mutated) on every batch so watchers and props see the change.
  const bitmaps = shallowRef<ImageBitmap[]>([])
  const status = ref<FramesStatus>('idle')
  const error = ref<string | null>(null)
  let worker: Worker | null = null

  function stop() {
    worker?.terminate()
    worker = null
  }

  /** Free the bitmaps' memory once nothing is drawing them any more. */
  async function release(old: ImageBitmap[]) {
    await nextTick()
    for (const bitmap of old) bitmap.close()
  }

  watch(
    source,
    (bytes) => {
      stop()
      const old = bitmaps.value
      bitmaps.value = []
      void release(old)
      error.value = null
      status.value = 'idle'
      if (!bytes) return

      status.value = 'decoding'
      const w = (worker = new Worker(new URL('../lib/gif.worker.ts', import.meta.url), {
        type: 'module',
      }))
      const fail = (message: string) => {
        error.value = message
        status.value = 'failed'
        stop()
      }
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data
        if (msg.type === 'frames') {
          bitmaps.value = [...bitmaps.value, ...msg.bitmaps]
        } else if (msg.type === 'frames-done') {
          status.value = 'ready'
          stop()
        } else if (msg.type === 'error') {
          fail(msg.message)
        }
      }
      w.onerror = (ev) => fail(ev.message || 'The frame decoder crashed.')
      w.onmessageerror = () => fail('The frame decoder sent something unreadable.')
      const request: FramesRequest = { type: 'frames', data: bytes }
      w.postMessage(request)
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    stop()
    void release(bitmaps.value)
    bitmaps.value = []
  })

  return { bitmaps, status, error }
}
