import { onScopeDispose, ref, watch } from 'vue'
import { frameAtElapsed, type FrameRange, type Timeline } from '@/lib/timeline'

export interface PlayerSources {
  timeline: () => Timeline | null
  /** The frames to loop over. */
  range: () => FrameRange | null
  /** All frames are available. Until then the player shows the first one and doesn't run. */
  ready: () => boolean
}

/**
 * Plays frames in real time, looping inside the range, using each frame's own delay. Exposes the
 * index of the frame to show; drawing it is up to the caller. The loop only runs while there is
 * something to animate (playing, ready, more than one frame).
 */
export function usePlayer(sources: PlayerSources) {
  const index = ref(0)
  const playing = ref(true)
  /** Playback position in ms from the start of the range. */
  let position = 0
  let raf = 0
  let last = 0

  function show(elapsed: number) {
    const tl = sources.timeline()
    const range = sources.range()
    if (!tl || !range) return
    const i = frameAtElapsed(tl, range, elapsed)
    if (i !== index.value) index.value = i
  }

  function tick(now: number) {
    // Cap the step so a long pause (e.g. a background tab) doesn't matter, then loop.
    position += Math.min(now - last, 1000)
    last = now
    show(position)
    raf = requestAnimationFrame(tick)
  }

  function stopLoop() {
    cancelAnimationFrame(raf)
    raf = 0
  }

  const animated = () => {
    const range = sources.range()
    return playing.value && sources.ready() && !!sources.timeline() && !!range && range.last > range.first
  }
  watch(
    animated,
    (run) => {
      if (!run) return stopLoop()
      if (!raf) {
        last = performance.now()
        raf = requestAnimationFrame(tick)
      }
    },
    { immediate: true },
  )

  // A different GIF (new timeline) starts from the beginning and plays.
  watch(
    () => sources.timeline(),
    () => {
      position = 0
      index.value = sources.range()?.first ?? 0
      playing.value = true
    },
  )

  /** Jump to the start of frame `frame` (an absolute frame index inside the range). */
  function seek(frame: number) {
    const tl = sources.timeline()
    const range = sources.range()
    if (!tl || !range) return
    const clamped = Math.min(range.last, Math.max(range.first, frame))
    position = tl.starts[clamped]! - tl.starts[range.first]!
    last = performance.now()
    index.value = clamped
  }

  const toggle = () => (playing.value = !playing.value)

  onScopeDispose(stopLoop)

  return { index, playing, seek, toggle }
}
