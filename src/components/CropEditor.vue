<script setup lang="ts">
import { computed, ref } from 'vue'
import FramePreview from './FramePreview.vue'
import type { FramesStatus } from '@/composables/useFrames'
import {
  fillCrop,
  fitCrop,
  moveCrop,
  resizeCrop,
  stageBounds,
  stagePercent,
  zoomCrop,
  clampCrop,
  type Corner,
  type Crop,
  type Rect,
} from '@/lib/crop'

const props = defineProps<{
  /** Decoded preview frames and which one to show (see `useFrames` / `usePlayer`). */
  bitmaps: ImageBitmap[]
  index: number
  playing: boolean
  framesStatus: FramesStatus
  framesError: string | null
  /** Total frames in the GIF, for the counter. */
  frameCount: number
  width: number
  height: number
  /** Output side in px: the "Result" preview is drawn at exactly this size. */
  outSize: number
  /** Lock the editor while a conversion is running. */
  disabled?: boolean
}>()

const emit = defineEmits<{ 'toggle-play': [] }>()

/** The "Result" preview always occupies this many CSS pixels; smaller outputs are shown enlarged. */
const PREVIEW_PX = 128

const crop = defineModel<Crop>({ required: true })

const stage = ref<HTMLElement | null>(null)
const bounds = computed(() => stageBounds(props.width, props.height))

const stageStyle = computed(() => ({ '--ratio': String(bounds.value.w / bounds.value.h) }))
/** Outline of the GIF itself inside the (larger) stage. */
const gifOutlineStyle = computed(() => {
  const b = bounds.value
  return {
    left: `${(-b.x / b.w) * 100}%`,
    top: `${(-b.y / b.h) * 100}%`,
    width: `${(props.width / b.w) * 100}%`,
    height: `${(props.height / b.h) * 100}%`,
  }
})
const boxStyle = computed(() => {
  const p = stagePercent(crop.value, props.width, props.height)
  return { left: `${p.left}%`, top: `${p.top}%`, width: `${p.width}%`, height: `${p.height}%` }
})

/** The part of the GIF the result will contain (what the preview canvases show). */
const cropView = computed<Rect>(() => ({
  x: crop.value.x,
  y: crop.value.y,
  w: crop.value.size,
  h: crop.value.size,
}))
const shownFrame = computed(() => Math.min(props.index, Math.max(0, props.bitmaps.length - 1)) + 1)

// --- pointer interaction -------------------------------------------------------------------

type Drag =
  | { kind: 'move'; start: Crop; x: number; y: number; id: number }
  | { kind: 'resize'; corner: Corner; start: Crop; id: number }
let drag: Drag | null = null

/** Source pixels per CSS pixel of the stage. */
const worldPerPx = () => bounds.value.w / stage.value!.getBoundingClientRect().width

function toWorld(clientX: number, clientY: number) {
  const r = stage.value!.getBoundingClientRect()
  const k = bounds.value.w / r.width
  return { x: bounds.value.x + (clientX - r.left) * k, y: bounds.value.y + (clientY - r.top) * k }
}

function startMove(ev: PointerEvent) {
  if (props.disabled) return
  ;(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId)
  drag = { kind: 'move', start: { ...crop.value }, x: ev.clientX, y: ev.clientY, id: ev.pointerId }
}

function startResize(ev: PointerEvent, corner: Corner) {
  if (props.disabled) return
  ;(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId)
  drag = { kind: 'resize', corner, start: { ...crop.value }, id: ev.pointerId }
}

function onPointerMove(ev: PointerEvent) {
  if (!drag || ev.pointerId !== drag.id) return
  if (drag.kind === 'move') {
    const k = worldPerPx()
    crop.value = clampCrop(
      {
        x: drag.start.x + (ev.clientX - drag.x) * k,
        y: drag.start.y + (ev.clientY - drag.y) * k,
        size: drag.start.size,
      },
      props.width,
      props.height,
    )
  } else {
    const p = toWorld(ev.clientX, ev.clientY)
    crop.value = resizeCrop(drag.start, drag.corner, p.x, p.y, props.width, props.height)
  }
}

function endDrag(ev: PointerEvent) {
  if (drag && ev.pointerId === drag.id) drag = null
}

function onWheel(ev: WheelEvent) {
  if (props.disabled) return
  // wheel up = zoom in on the picture = smaller square
  crop.value = zoomCrop(crop.value, Math.exp(ev.deltaY * 0.0015), props.width, props.height)
}

function onKey(ev: KeyboardEvent) {
  if (props.disabled) return
  const step = crop.value.size * (ev.shiftKey ? 0.1 : 0.02)
  const arrows: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  }
  const move = arrows[ev.key]
  if (move) {
    crop.value = moveCrop(crop.value, move[0], move[1], props.width, props.height)
  } else if (ev.key === '+' || ev.key === '=') {
    crop.value = zoomCrop(crop.value, 0.95, props.width, props.height)
  } else if (ev.key === '-' || ev.key === '_') {
    crop.value = zoomCrop(crop.value, 1 / 0.95, props.width, props.height)
  } else {
    return
  }
  ev.preventDefault()
}

const corners: Corner[] = ['nw', 'ne', 'sw', 'se']
const size = computed(() => Math.round(crop.value.size))
</script>

<template>
  <div class="editor" :class="{ disabled }">
    <div class="presets">
      <button type="button" :disabled="disabled" @click="crop = fitCrop(width, height)">
        Fit <small>whole GIF</small>
      </button>
      <button type="button" :disabled="disabled" @click="crop = fillCrop(width, height)">
        Fill <small>crop to square</small>
      </button>
      <button
        type="button"
        class="play"
        :disabled="!bitmaps.length || frameCount < 2"
        @click="emit('toggle-play')"
      >
        {{ playing ? 'Pause' : 'Play' }}
      </button>
      <span
        class="counter"
        :class="{ status: framesStatus === 'decoding' }"
        data-test="frame-counter"
        :role="framesStatus === 'decoding' ? 'status' : undefined"
      >
        <template v-if="framesStatus === 'decoding'">
          Decoding… {{ bitmaps.length }} / {{ frameCount }}
        </template>
        <template v-else>Frame {{ shownFrame }} / {{ frameCount }}</template>
      </span>
      <span class="readout">
        {{ size }} × {{ size }} px → {{ outSize }} × {{ outSize }}
      </span>
    </div>

    <div class="editor-body">
      <div class="stage-col" :style="stageStyle">
        <div ref="stage" class="stage checker" @wheel.prevent="onWheel">
          <FramePreview
            class="stage-canvas"
            :bitmaps="bitmaps"
            :index="index"
            :src-width="width"
            :src-height="height"
            :view="bounds"
          />
          <div class="stage-outline" :style="gifOutlineStyle" />
          <p v-if="!bitmaps.length && framesStatus !== 'failed'" class="stage-note">Decoding frames…</p>
          <div
            class="crop-box"
            :style="boxStyle"
            tabindex="0"
            role="group"
            aria-label="Emoji crop area. Arrow keys move it, plus and minus resize it."
            @pointerdown.prevent="startMove"
            @pointermove="onPointerMove"
            @pointerup="endDrag"
            @pointercancel="endDrag"
            @keydown="onKey"
          >
            <span
              v-for="c in corners"
              :key="c"
              class="handle"
              :class="c"
              @pointerdown.stop.prevent="startResize($event, c)"
            />
          </div>
        </div>
        <slot name="under-stage" />
      </div>

      <div class="side">
        <div class="previews">
          <figure>
            <div class="preview checker" :style="{ width: `${PREVIEW_PX}px`, height: `${PREVIEW_PX}px` }">
              <FramePreview
                :bitmaps="bitmaps"
                :index="index"
                :src-width="width"
                :src-height="height"
                :view="cropView"
                :pixels="outSize"
              />
            </div>
            <figcaption>Result · {{ outSize }} px</figcaption>
          </figure>
          <figure>
            <div class="preview checker" style="width: 32px; height: 32px">
              <FramePreview
                :bitmaps="bitmaps"
                :index="index"
                :src-width="width"
                :src-height="height"
                :view="cropView"
              />
            </div>
            <figcaption>In chat</figcaption>
          </figure>
        </div>
        <slot name="side" />
      </div>
    </div>

    <p v-if="framesStatus === 'failed'" class="error" role="alert">
      Couldn't decode the preview: {{ framesError }}
    </p>

    <p class="hint">
      Drag the square to move it, drag a corner to resize, scroll to zoom. It can hang over the edge:
      the part outside the GIF becomes transparent.
    </p>
  </div>
</template>
