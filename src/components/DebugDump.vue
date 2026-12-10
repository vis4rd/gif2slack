<script setup lang="ts">
import { buildDebugReport, type DebugInput } from '@/lib/debug'
import { makeZip } from '@/lib/zip'

const props = defineProps<{
  /** Base of the downloaded files' names. */
  name: string
  input: DebugInput
  /** E.g. while colours are still being counted, so the report wouldn't be complete. */
  disabled?: boolean
}>()

function save(data: BlobPart, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Not at once: some browsers read the URL only after the click handler has returned.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const report = (now: Date) => buildDebugReport(props.input, now, navigator.userAgent)

function downloadText() {
  save(report(new Date()), 'text/plain;charset=utf-8', `${props.name}-debug.txt`)
}

function downloadZip() {
  const now = new Date()
  const { original, output } = props.input
  const zip = makeZip(
    [
      { name: `${props.name}-original.gif`, data: original.bytes },
      ...(output ? [{ name: `${props.name}-output.gif`, data: output.bytes }] : []),
      { name: `${props.name}-debug.txt`, data: new TextEncoder().encode(report(now)) },
    ],
    now,
  )
  save(zip, 'application/zip', `${props.name}-debug.zip`)
}
</script>

<template>
  <span class="debug">
    debug:
    <button type="button" :disabled="disabled" title="Download debug info (text)" @click="downloadText">
      txt
    </button>
    <button
      type="button"
      :disabled="disabled"
      title="Download debug info with the original and output GIFs (zip)"
      @click="downloadZip"
    >
      zip
    </button>
  </span>
</template>
