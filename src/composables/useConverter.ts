import { onScopeDispose, ref, shallowRef } from 'vue'
import { DEFAULT_OUT, type Crop } from '@/lib/crop'
import type { FrameRange } from '@/lib/timeline'
import {
  TARGET_BYTES,
  type ConvertReport,
  type ConvertRequest,
  type ProgressStage,
  type WorkerResponse,
} from '@/lib/protocol'

export interface ConvertResult {
  /** Object URL of the finished emoji GIF. */
  blobUrl: string
  /** The GIF itself (for reading its info back). */
  data: Uint8Array
  bytes: number
  report: ConvertReport
}

export type ConvertStatus = 'idle' | 'running' | 'done' | 'error'

/** Runs one conversion at a time in a throwaway Web Worker; cancelling terminates the worker. */
export function useConverter() {
  const status = ref<ConvertStatus>('idle')
  const stage = ref<ProgressStage>('render')
  const pct = ref(0)
  const result = shallowRef<ConvertResult | null>(null)
  const error = ref<string | null>(null)
  let worker: Worker | null = null

  function stop() {
    worker?.terminate()
    worker = null
  }

  function clearResult() {
    if (result.value) URL.revokeObjectURL(result.value.blobUrl)
    result.value = null
  }

  function fail(message: string) {
    stop()
    error.value = message
    status.value = 'error'
  }

  function convert(data: Uint8Array, crop: Crop, range: FrameRange, out: number = DEFAULT_OUT) {
    stop()
    clearResult()
    error.value = null
    status.value = 'running'
    stage.value = 'render'
    pct.value = 0

    const w = (worker = new Worker(new URL('../lib/gif.worker.ts', import.meta.url), {
      type: 'module',
    }))
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data
      if (msg.type === 'progress') {
        stage.value = msg.stage
        pct.value = msg.pct
      } else if (msg.type === 'error') {
        fail(msg.message)
      } else if (msg.type === 'done') {
        const blob = new Blob([msg.bytes as Uint8Array<ArrayBuffer>], { type: 'image/gif' })
        result.value = {
          blobUrl: URL.createObjectURL(blob),
          data: msg.bytes,
          bytes: msg.bytes.length,
          report: msg.report,
        }
        status.value = 'done'
        stop()
      }
    }
    w.onerror = (ev) => fail(ev.message || 'The converter crashed unexpectedly.')
    w.onmessageerror = () => fail('The converter sent something unreadable.')

    // `crop` and `range` usually arrive as Vue reactive proxies, which structured clone rejects: send plain copies.
    const request: ConvertRequest = {
      type: 'convert',
      data,
      crop: { x: crop.x, y: crop.y, size: crop.size },
      range: { first: range.first, last: range.last },
      out,
      maxBytes: TARGET_BYTES,
    }
    try {
      w.postMessage(request)
    } catch (e) {
      fail(`Couldn't start the converter: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** Abort a running conversion, or just forget the last result. */
  function reset() {
    stop()
    clearResult()
    error.value = null
    status.value = 'idle'
  }

  onScopeDispose(reset)

  return { status, stage, pct, result, error, convert, reset }
}
