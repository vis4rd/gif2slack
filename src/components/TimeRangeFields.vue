<script setup lang="ts">
import { computed } from 'vue'
import { MAX_OUTPUT_FRAMES } from '@/lib/protocol'
import {
  fullRange,
  isFullRange,
  snapRangeEnd,
  snapRangeStart,
  summarizeRange,
  type FrameRange,
  type Timeline,
} from '@/lib/timeline'

/** Exact start / end times in seconds. Typed values snap to the nearest frame boundary. */
const props = defineProps<{
  timeline: Timeline
  range: FrameRange
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:range': [range: FrameRange]
  seek: [frame: number]
}>()

const frameCount = computed(() => props.timeline.delaysMs.length)
const sel = computed(() => summarizeRange(props.timeline, props.range))
const full = computed(() => isFullRange(frameCount.value, props.range))
const seconds = (ms: number) => (ms / 1000).toFixed(2)

function commit(which: 'start' | 'end', ev: Event) {
  const input = ev.target as HTMLInputElement
  const typed = Number(input.value)
  if (input.value.trim() === '' || !Number.isFinite(typed)) {
    input.value = seconds(which === 'start' ? sel.value.startMs : sel.value.endMs) // not a number: undo
    return
  }
  const ms = typed * 1000
  const next =
    which === 'start'
      ? snapRangeStart(props.timeline, ms, props.range)
      : snapRangeEnd(props.timeline, ms, props.range)
  if (next.first !== props.range.first || next.last !== props.range.last) emit('update:range', next)
  emit('seek', which === 'start' ? next.first : next.last)
  // Show what the value snapped to, even if the range itself didn't change.
  const s = summarizeRange(props.timeline, next)
  input.value = seconds(which === 'start' ? s.startMs : s.endMs)
}

function reset() {
  emit('update:range', fullRange(frameCount.value))
  emit('seek', 0)
}
</script>

<template>
  <div class="range-fields" role="group" aria-label="Time range">
    <p class="info-title">Time range</p>
    <label>
      <span>Start</span>
      <input
        type="number"
        inputmode="decimal"
        step="0.01"
        min="0"
        :max="seconds(timeline.durationMs)"
        :value="seconds(sel.startMs)"
        :disabled="disabled"
        data-test="range-start"
        @change="commit('start', $event)"
      />
      <span>s</span>
    </label>
    <label>
      <span>End</span>
      <input
        type="number"
        inputmode="decimal"
        step="0.01"
        min="0"
        :max="seconds(timeline.durationMs)"
        :value="seconds(sel.endMs)"
        :disabled="disabled"
        data-test="range-end"
        @change="commit('end', $event)"
      />
      <span>s</span>
    </label>
    <p class="hint" data-test="range-summary">{{ seconds(sel.durationMs) }} s · {{ sel.frames }} {{ sel.frames === 1 ? 'frame' : 'frames' }}</p>
    <p v-if="sel.frames > MAX_OUTPUT_FRAMES" class="hint" data-test="range-limit">
      Slack allows {{ MAX_OUTPUT_FRAMES }} frames, so only {{ MAX_OUTPUT_FRAMES }} of these are kept.
    </p>
    <button type="button" :disabled="disabled || full" @click="reset">Full range</button>
  </div>
</template>
