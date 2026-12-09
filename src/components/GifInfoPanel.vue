<script setup lang="ts">
import { computed } from 'vue'
import type { ColorsStatus } from '@/composables/useGifInfo'
import { formatBytes, formatDuration, formatFps } from '@/lib/format'
import type { ColorCount, GifInfo } from '@/lib/gifinfo'

const props = defineProps<{
  title: string
  info: GifInfo | null
  colors: ColorCount | null
  colorsStatus: ColorsStatus
  /** Why the info couldn't be read, if it couldn't. */
  error?: string | null
}>()

const colorsText = computed(() => {
  if (props.colorsStatus === 'counting') return 'counting…'
  if (props.colorsStatus === 'failed' || !props.colors) return '—'
  const c = props.colors
  return `${c.approximate ? '≥ ' : ''}${c.count.toLocaleString('en-US')}`
})
const colorsNote = computed(() =>
  props.colorsStatus === 'done' && props.colors?.transparent ? '+ transparency' : '',
)
</script>

<template>
  <div class="info" role="group" :aria-label="title">
    <p class="info-title">{{ title }}</p>
    <p v-if="error" class="error">Couldn't read this GIF's details: {{ error }}</p>
    <dl v-else-if="info">
      <div>
        <dt>Resolution</dt>
        <dd>{{ info.width }} × {{ info.height }}</dd>
      </div>
      <div>
        <dt>Frames</dt>
        <dd>{{ info.frames }}</dd>
      </div>
      <div>
        <dt>Duration</dt>
        <dd>{{ formatDuration(info.durationMs) }}</dd>
      </div>
      <div>
        <dt>Frame rate</dt>
        <dd>{{ formatFps(info.fps, info.variableDelay) }}</dd>
      </div>
      <div>
        <dt>Colours</dt>
        <dd data-test="colors">{{ colorsText }} <small v-if="colorsNote" class="note">{{ colorsNote }}</small></dd>
      </div>
      <div>
        <dt>File size</dt>
        <dd>{{ formatBytes(info.fileBytes) }}</dd>
      </div>
    </dl>
  </div>
</template>
