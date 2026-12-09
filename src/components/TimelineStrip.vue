<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watchPostEffect } from 'vue'
import {
  frameAtTime,
  snapRangeEnd,
  snapRangeStart,
  stepRangeEnd,
  stepRangeStart,
  summarizeRange,
  type FrameRange,
  type Timeline,
} from '@/lib/timeline'

/**
 * A time-proportional strip of frame thumbnails with a draggable start and end handle. Handles snap
 * to frame boundaries. Pressing anywhere else on the strip scrubs: the preview jumps to that frame.
 */
const props = defineProps<{
  timeline: Timeline
  /** The selected frames. */
  range: FrameRange
  /** The frame currently shown by the player (drawn as a thin playhead). */
  index: number
  bitmaps: ImageBitmap[]
  srcWidth: number
  srcHeight: number
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:range': [range: FrameRange]
  /** Show this frame now (always inside the range). */
  seek: [frame: number]
  /** A pointer drag begins / ends: the owner should hold the animation still meanwhile. */
  'scrub-start': []
  'scrub-end': []
}>()

const frameCount = computed(() => props.timeline.delaysMs.length)
const sel = computed(() => summarizeRange(props.timeline, props.range))
const pct = (ms: number) => `${(ms / props.timeline.durationMs) * 100}%`

const selectionStyle = computed(() => ({ left: pct(sel.value.startMs), width: pct(sel.value.durationMs) }))
const dimLeftStyle = computed(() => ({ left: '0', width: pct(sel.value.startMs) }))
const dimRightStyle = computed(() => ({ left: pct(sel.value.endMs), right: '0' }))
const playheadStyle = computed(() => ({ left: pct(props.timeline.starts[props.index] ?? 0) }))
const startGripStyle = computed(() => ({ left: pct(sel.value.startMs) }))
const endGripStyle = computed(() => ({ left: pct(sel.value.endMs) }))

const seconds = (ms: number) => (ms / 1000).toFixed(2)

// --- thumbnails ----------------------------------------------------------------------------------

const track = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const cssSize = ref({ w: 0, h: 0 })
let observer: ResizeObserver | null = null

onMounted(() => {
  observer = new ResizeObserver((entries) => {
    const r = entries[0]!.contentRect
    cssSize.value = { w: r.width, h: r.height }
  })
  observer.observe(canvas.value!)
})
onBeforeUnmount(() => observer?.disconnect())

watchPostEffect(() => {
  const el = canvas.value
  if (!el) return
  const { w: cw, h: ch } = cssSize.value
  const dpr = Math.min(3, window.devicePixelRatio || 1)
  const w = Math.max(1, Math.round(cw * dpr))
  const h = Math.max(1, Math.round(ch * dpr))
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
  }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, w, h)
  if (cw === 0 || ch === 0) return

  // Equal-width slots; each shows the frame that is on screen at the middle of its time span.
  const slotAspect = props.srcWidth / props.srcHeight
  const count = Math.max(1, Math.min(60, Math.ceil(cw / Math.max(24, ch * slotAspect))))
  const slotW = w / count
  const scale = Math.min(slotW / props.srcWidth, h / props.srcHeight)
  const dw = props.srcWidth * scale
  const dh = props.srcHeight * scale
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  for (let i = 0; i < count; i++) {
    const frame = frameAtTime(props.timeline, ((i + 0.5) / count) * props.timeline.durationMs)
    const bitmap = props.bitmaps[frame]
    if (!bitmap) continue // not decoded yet; redrawn when more frames arrive
    try {
      ctx.drawImage(bitmap, i * slotW + (slotW - dw) / 2, (h - dh) / 2, dw, dh)
    } catch {
      // bitmap freed because another GIF replaced this one
    }
  }
})

// --- pointer interaction -------------------------------------------------------------------------

type Drag = { kind: 'start' | 'end' | 'scrub'; id: number }
let drag: Drag | null = null

function timeAt(ev: PointerEvent): number {
  const r = track.value!.getBoundingClientRect()
  const fraction = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width))
  return fraction * props.timeline.durationMs
}

function apply(kind: Drag['kind'], ms: number) {
  if (kind === 'start') {
    const r = snapRangeStart(props.timeline, ms, props.range)
    if (r.first !== props.range.first) emit('update:range', r)
    emit('seek', r.first)
  } else if (kind === 'end') {
    const r = snapRangeEnd(props.timeline, ms, props.range)
    if (r.last !== props.range.last) emit('update:range', r)
    emit('seek', r.last)
  } else {
    const frame = frameAtTime(props.timeline, ms)
    emit('seek', Math.min(props.range.last, Math.max(props.range.first, frame)))
  }
}

function begin(ev: PointerEvent, kind: Drag['kind']) {
  if (props.disabled) return
  ;(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId)
  drag = { kind, id: ev.pointerId }
  emit('scrub-start')
  apply(kind, timeAt(ev))
}

function onMove(ev: PointerEvent) {
  if (drag && ev.pointerId === drag.id) apply(drag.kind, timeAt(ev))
}

function onEnd(ev: PointerEvent) {
  if (drag && ev.pointerId === drag.id) {
    drag = null
    emit('scrub-end')
  }
}

function onKey(which: 'start' | 'end', ev: KeyboardEvent) {
  if (props.disabled) return
  const n = frameCount.value
  const step = ev.shiftKey ? 10 : 1
  const delta =
    ev.key === 'ArrowLeft' ? -step : ev.key === 'ArrowRight' ? step : ev.key === 'Home' ? -n : ev.key === 'End' ? n : 0
  if (!delta) return
  ev.preventDefault()
  const r = which === 'start' ? stepRangeStart(props.range, delta) : stepRangeEnd(n, props.range, delta)
  emit('update:range', r)
  emit('seek', which === 'start' ? r.first : r.last)
}
</script>

<template>
  <div
    ref="track"
    class="timeline checker"
    :class="{ disabled }"
    @pointerdown.prevent="begin($event, 'scrub')"
    @pointermove="onMove"
    @pointerup="onEnd"
    @pointercancel="onEnd"
  >
    <canvas ref="canvas" class="tl-thumbs" aria-hidden="true" />
    <div class="tl-dim" :style="dimLeftStyle" />
    <div class="tl-dim" :style="dimRightStyle" />
    <div class="tl-selection" :style="selectionStyle" />
    <div class="tl-playhead" :style="playheadStyle" />
    <div
      class="tl-grip start"
      :style="startGripStyle"
      role="slider"
      tabindex="0"
      aria-label="Range start"
      :aria-valuemin="0"
      :aria-valuemax="frameCount - 1"
      :aria-valuenow="range.first"
      :aria-valuetext="`${seconds(sel.startMs)} s, frame ${range.first + 1}`"
      @pointerdown.stop.prevent="begin($event, 'start')"
      @keydown="onKey('start', $event)"
    />
    <div
      class="tl-grip end"
      :style="endGripStyle"
      role="slider"
      tabindex="0"
      aria-label="Range end"
      :aria-valuemin="0"
      :aria-valuemax="frameCount - 1"
      :aria-valuenow="range.last"
      :aria-valuetext="`${seconds(sel.endMs)} s, frame ${range.last + 1}`"
      @pointerdown.stop.prevent="begin($event, 'end')"
      @keydown="onKey('end', $event)"
    />
  </div>
</template>
