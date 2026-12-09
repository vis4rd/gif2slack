<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watchPostEffect } from 'vue'
import type { Rect } from '@/lib/crop'

/**
 * Draws one preview frame onto a canvas that fills its container. `view` is the part of the source
 * GIF to show, in source pixels, and may reach beyond the GIF (that part stays transparent). The
 * stage uses the whole editing area, the result previews use the crop square.
 */
const props = defineProps<{
  bitmaps: ImageBitmap[]
  /** Which frame to show; clamped to the frames decoded so far. */
  index: number
  srcWidth: number
  srcHeight: number
  view: Rect
  /**
   * Draw at exactly this many pixels per side and let CSS scale the canvas to its box. Used to show
   * the real output resolution enlarged; without it the canvas is drawn crisply at screen resolution.
   */
  pixels?: number
}>()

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
  const dpr = Math.min(3, window.devicePixelRatio || 1)
  const w = props.pixels ?? Math.max(1, Math.round(cssSize.value.w * dpr))
  const h = props.pixels ?? Math.max(1, Math.round(cssSize.value.h * dpr))
  if (el.width !== w || el.height !== h) {
    el.width = w // resizing clears the canvas
    el.height = h
  }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, w, h)

  const bitmap = props.bitmaps[Math.min(props.index, props.bitmaps.length - 1)]
  if (!bitmap) return
  const kx = w / props.view.w
  const ky = h / props.view.h
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  try {
    // The whole GIF, placed and scaled so that `view` exactly fills the canvas.
    ctx.drawImage(
      bitmap,
      0,
      0,
      bitmap.width,
      bitmap.height,
      -props.view.x * kx,
      -props.view.y * ky,
      props.srcWidth * kx,
      props.srcHeight * ky,
    )
  } catch {
    // The bitmap was freed because a new GIF replaced this one; the next redraw uses the new frames.
  }
})
</script>

<template>
  <canvas ref="canvas" class="frame-canvas" aria-hidden="true" />
</template>
