<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import CropEditor from './components/CropEditor.vue'
import DebugDump from './components/DebugDump.vue'
import GifInfoPanel from './components/GifInfoPanel.vue'
import ResultCard from './components/ResultCard.vue'
import SizeSelect from './components/SizeSelect.vue'
import SourceInput from './components/SourceInput.vue'
import TimelineStrip from './components/TimelineStrip.vue'
import TimeRangeFields from './components/TimeRangeFields.vue'
import { useConverter } from './composables/useConverter'
import { useFrames } from './composables/useFrames'
import { useGifInfo } from './composables/useGifInfo'
import { usePlayer } from './composables/usePlayer'
import { useSource } from './composables/useSource'
import { DEFAULT_OUT, fitCrop, type Crop } from './lib/crop'
import type { DebugInput } from './lib/debug'
import { buildTimeline, clampRange, fullRange, type FrameRange } from './lib/timeline'

const { source, loading, progress, error, notice, loadUrl, loadFile, cancel } = useSource()
const { status, stage, pct, result, error: convertError, convert, reset } = useConverter()
const sourceInfo = useGifInfo(() => source.value?.bytes)
// Read back from the finished file, so it describes what actually gets downloaded.
const outputInfo = useGifInfo(() => result.value?.data)
const frames = useFrames(() => source.value?.bytes)

// The part of the GIF to turn into an emoji (whole GIF by default). It drives both the preview
// loop and the conversion. `activeRange` is the same thing, always valid for the current GIF.
const timeline = computed(() =>
  sourceInfo.info.value ? buildTimeline(sourceInfo.info.value.delaysMs) : null,
)
const range = ref<FrameRange>({ first: 0, last: 0 })
const activeRange = computed(() =>
  timeline.value ? clampRange(timeline.value.delaysMs.length, range.value) : range.value,
)
watch(timeline, (tl) => {
  range.value = tl ? fullRange(tl.delaysMs.length) : { first: 0, last: 0 }
})

// Preview playback: each frame's own delay, looping over the selected range.
const player = usePlayer({
  timeline: () => timeline.value,
  range: () => (timeline.value ? activeRange.value : null),
  ready: () => frames.status.value === 'ready',
})

const crop = ref<Crop>({ x: 0, y: 0, size: 128 })
const name = ref('emoji')
const outSize = ref<number>(DEFAULT_OUT)
const resultCard = useTemplateRef('resultCard')

const running = computed(() => status.value === 'running')
const stageLabel = computed(() =>
  stage.value === 'render' ? 'Cropping and resizing frames' : 'Finding the best quality that fits',
)

// A new GIF starts from the "Fit" framing and forgets the previous result.
watch(source, (s) => {
  reset()
  if (s) {
    crop.value = fitCrop(s.width, s.height)
    name.value = s.name
  }
})

// A result always belongs to the framing, time range and size it was made with, so changing any discards it.
watch([crop, range, outSize], () => {
  if (!running.value) reset()
})

watch(result, async (r) => {
  if (!r) return
  await nextTick()
  resultCard.value?.$el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

const debugInput = computed<DebugInput | null>(() => {
  const s = source.value
  if (!s) return null
  const r = result.value
  return {
    origin: s.origin,
    original: { bytes: s.bytes, colors: sourceInfo.colors.value },
    output: r ? { bytes: r.data, colors: outputInfo.colors.value, report: r.report } : null,
    settings: { crop: crop.value, range: activeRange.value, outSize: outSize.value },
    convertError: convertError.value,
  }
})
const countingColors = computed(
  () => sourceInfo.colorsStatus.value === 'counting' || outputInfo.colorsStatus.value === 'counting',
)

function makeEmoji() {
  if (source.value) convert(source.value.bytes, crop.value, activeRange.value, outSize.value)
}
</script>

<template>
  <main class="app">
    <header>
      <h1>gif2slack</h1>
      <p>
        Turn a GIF link into a Slack emoji: up to 128 x 128 px, under 128 KB. Everything happens in your
        browser, nothing is uploaded.
      </p>
    </header>

    <SourceInput
      :loading="loading"
      :progress="progress"
      :error="error"
      :notice="notice"
      @load-url="loadUrl"
      @load-file="loadFile"
      @cancel="cancel"
    />

    <section v-if="source" class="card" aria-labelledby="step2">
      <h2 id="step2"><span class="step">2</span> Frame it</h2>
      <GifInfoPanel
        title="Original"
        :info="sourceInfo.info.value"
        :colors="sourceInfo.colors.value"
        :colors-status="sourceInfo.colorsStatus.value"
        :error="sourceInfo.error.value"
      />
      <CropEditor
        v-model="crop"
        :bitmaps="frames.bitmaps.value"
        :index="player.index.value"
        :playing="player.playing.value"
        :frames-status="frames.status.value"
        :frames-error="frames.error.value"
        :frame-count="sourceInfo.info.value?.frames ?? 0"
        :width="source.width"
        :height="source.height"
        :out-size="outSize"
        :disabled="running"
        @toggle-play="player.toggle"
      >
        <template v-if="timeline && timeline.delaysMs.length > 1" #under-stage>
          <TimelineStrip
            :timeline="timeline"
            :range="activeRange"
            :index="player.index.value"
            :bitmaps="frames.bitmaps.value"
            :src-width="source.width"
            :src-height="source.height"
            :disabled="running"
            @update:range="range = $event"
            @seek="player.seek"
            @scrub-start="player.beginScrub"
            @scrub-end="player.endScrub"
          />
        </template>
        <template v-if="timeline && timeline.delaysMs.length > 1" #side>
          <TimeRangeFields
            :timeline="timeline"
            :range="activeRange"
            :disabled="running"
            @update:range="range = $event"
            @seek="player.seek"
          />
        </template>
      </CropEditor>

      <div class="actions">
        <button type="button" class="primary" :disabled="running" @click="makeEmoji">
          Make emoji
        </button>
        <SizeSelect v-model="outSize" :disabled="running" />
        <small v-if="!running" class="size-hint">px · smaller sizes leave room for more frames and colours</small>
        <template v-if="running">
          <progress :value="pct" max="100" :aria-label="stageLabel" />
          <span class="status" role="status">{{ stageLabel }}…</span>
          <button type="button" class="link" @click="reset">Cancel</button>
        </template>
      </div>
      <p v-if="convertError" class="error" role="alert">{{ convertError }}</p>
    </section>

    <ResultCard
      v-if="result"
      ref="resultCard"
      v-model:name="name"
      :url="result.blobUrl"
      :bytes="result.bytes"
      :report="result.report"
      :info="outputInfo.info.value"
      :colors="outputInfo.colors.value"
      :colors-status="outputInfo.colorsStatus.value"
      :info-error="outputInfo.error.value"
    />

    <footer>
      Runs locally in your browser. Not affiliated with Slack.
      <DebugDump
        v-if="source && debugInput"
        :name="source.name"
        :input="debugInput"
        :disabled="running || countingColors"
      />
    </footer>
  </main>
</template>
