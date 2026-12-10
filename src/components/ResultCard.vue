<script setup lang="ts">
import { computed } from 'vue'
import GifInfoPanel from './GifInfoPanel.vue'
import type { ColorsStatus } from '@/composables/useGifInfo'
import type { ColorCount, GifInfo } from '@/lib/gifinfo'
import { sanitizeEmojiName } from '@/lib/url'
import { MAX_OUTPUT_FRAMES, SLACK_MAX_BYTES, TARGET_BYTES, type ConvertReport } from '@/lib/protocol'

const props = defineProps<{
  url: string
  bytes: number
  report: ConvertReport
  /** The finished file's own details, for its info panel (see `useGifInfo`). */
  info: GifInfo | null
  colors: ColorCount | null
  colorsStatus: ColorsStatus
  infoError: string | null
}>()

const name = defineModel<string>('name', { required: true })

const kb = computed(() => (props.bytes / 1024).toFixed(1))
const fillPercent = computed(() => Math.min(100, (props.bytes / SLACK_MAX_BYTES) * 100))
const targetPercent = (TARGET_BYTES / SLACK_MAX_BYTES) * 100
const level = computed(() =>
  props.bytes > SLACK_MAX_BYTES ? 'over' : props.bytes > TARGET_BYTES ? 'warn' : 'ok',
)
const downloadable = computed(() => props.bytes <= SLACK_MAX_BYTES)
const filename = computed(() => `${sanitizeEmojiName(name.value)}.gif`)

/** Plain-language summary of what had to give to fit the size limit. */
const reductions = computed(() => {
  const r = props.report
  const parts: string[] = []
  if (r.frames < r.sourceFrames) {
    parts.push(
      `kept ${r.frames} of ${r.sourceFrames} frames (about ${Math.max(1, Math.round(r.fps))} fps)`,
    )
  }
  if (r.colorsReduced) parts.push(`${r.colors} colours`)
  return parts
})
/** Slack's own frame limit applied (the selection had more frames than an emoji may have). */
const frameLimited = computed(() => props.report.sourceFrames > MAX_OUTPUT_FRAMES)
</script>

<template>
  <section class="card result" aria-labelledby="step3">
    <h2 id="step3"><span class="step">3</span> Your emoji</h2>
    <GifInfoPanel
      title="Output"
      :info="info"
      :colors="colors"
      :colors-status="colorsStatus"
      :error="infoError"
    />

    <div class="result-body">
      <div class="swatches" :style="{ '--s': `${report.size}px` }">
        <div class="swatch light">
          <img :src="url" :width="report.size" :height="report.size" :alt="`Finished emoji, ${report.size} pixels`" />
        </div>
        <div class="swatch dark"><img :src="url" :width="report.size" :height="report.size" alt="" /></div>
        <div class="mini">
          <div class="swatch light"><img :src="url" width="32" height="32" alt="" /></div>
          <div class="swatch dark"><img :src="url" width="32" height="32" alt="" /></div>
          <div class="swatch light"><img :src="url" width="20" height="20" alt="" /></div>
        </div>
      </div>

      <div class="result-info">
        <div class="size" :class="level">
          <strong>{{ kb }} KB</strong> <span>of Slack's 128 KB limit</span>
        </div>
        <div class="meter" role="img" :aria-label="`${kb} KB of 128 KB`">
          <div class="fill" :class="level" :style="{ width: `${fillPercent}%` }" />
          <div class="target" :style="{ left: `${targetPercent}%` }" title="120 KB target" />
        </div>

        <p v-if="report.overBudget" class="error" role="alert">
          Couldn't get this under 128 KB, even at the lowest quality. Try a tighter crop or a shorter GIF.
        </p>
        <p v-else-if="reductions.length" class="hint">
          To fit: {{ reductions.join(' and ') }}.
          <template v-if="frameLimited">Slack allows at most {{ MAX_OUTPUT_FRAMES }} frames per emoji.</template>
          <template v-if="report.frames < report.sourceFrames">
            A shorter time range keeps more of the frames.
          </template>
        </p>
        <p v-else class="hint">Full quality: nothing had to be reduced.</p>

        <label class="field">
          <span>Emoji name</span>
          <input v-model="name" type="text" maxlength="100" spellcheck="false" autocomplete="off" />
        </label>

        <div class="actions">
          <a
            class="button primary"
            :class="{ disabled: !downloadable }"
            :href="downloadable ? url : undefined"
            :download="filename"
            :aria-disabled="!downloadable"
          >
            Download {{ filename }}
          </a>
        </div>
        <p class="hint">
          Then in Slack: <em>Customize workspace → Emoji → Add Custom Emoji</em>.
        </p>
      </div>
    </div>
  </section>
</template>
