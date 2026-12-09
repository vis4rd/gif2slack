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

  // A different range: keep the frame on screen if it is still inside (no jump while a handle is
  // being dragged), otherwise start again from the beginning of the new range.
  watch(
    () => [sources.range()?.first, sources.range()?.last],
    () => {
      const tl = sources.timeline()
      const range = sources.range()
      if (!tl || !range) return
      if (index.value >= range.first && index.value <= range.last) {
        position = tl.starts[index.value]! - tl.starts[range.first]!
      } else {
        position = 0
        index.value = range.first
      }
      last = performance.now()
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

  // While the user drags something on the timeline the animation holds still, then carries on
  // (only if it was playing before).
  let resumeAfterScrub = false
  function beginScrub() {
    resumeAfterScrub = playing.value
    playing.value = false
  }
  function endScrub() {
    if (resumeAfterScrub) playing.value = true
    resumeAfterScrub = false
  }

  onScopeDispose(stopLoop)

  return { index, playing, seek, toggle, beginScrub, endScrub }
}
