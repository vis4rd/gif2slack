<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import CropEditor from './components/CropEditor.vue'
import GifInfoPanel from './components/GifInfoPanel.vue'
import ResultCard from './components/ResultCard.vue'
import SourceInput from './components/SourceInput.vue'
import { useConverter } from './composables/useConverter'
import { useFrames } from './composables/useFrames'
import { useGifInfo } from './composables/useGifInfo'
import { usePlayer } from './composables/usePlayer'
import { useSource } from './composables/useSource'
import { fitCrop, type Crop } from './lib/crop'
import { buildTimeline, fullRange } from './lib/timeline'

const { source, loading, progress, error, notice, loadUrl, loadFile, cancel } = useSource()
const { status, stage, pct, result, error: convertError, convert, reset } = useConverter()
const sourceInfo = useGifInfo(() => source.value?.bytes)
const frames = useFrames(() => source.value?.bytes)

// Preview playback: every frame's own delay, looping over the whole GIF for now.
const timeline = computed(() =>
  sourceInfo.info.value ? buildTimeline(sourceInfo.info.value.delaysMs) : null,
)
const player = usePlayer({
  timeline: () => timeline.value,
  range: () => (timeline.value ? fullRange(timeline.value.delaysMs.length) : null),
  ready: () => frames.status.value === 'ready',
})

const crop = ref<Crop>({ x: 0, y: 0, size: 128 })
const name = ref('emoji')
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

// A result always belongs to the framing it was made with, so moving the box discards it.
watch(crop, () => {
  if (!running.value) reset()
})

watch(result, async (r) => {
  if (!r) return
  await nextTick()
  resultCard.value?.$el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

function makeEmoji() {
  if (source.value) convert(source.value.bytes, crop.value)
}
</script>

<template>
  <main class="app">
    <header>
      <h1>7tv2slack</h1>
      <p>
        Turn a GIF link into a Slack emoji: 128 × 128 px, under 128 KB. Everything happens in your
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
        :disabled="running"
        @toggle-play="player.toggle"
      />

      <div class="actions">
        <button type="button" class="primary" :disabled="running" @click="makeEmoji">
          Make emoji
        </button>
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
    />

    <footer>
      Runs locally in your browser. Not affiliated with Slack.
    </footer>
  </main>
</template>
