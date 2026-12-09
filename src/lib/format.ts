/** Human-readable numbers for the info panels. */

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDuration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = (ms - minutes * 60_000) / 1000
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`
}

/** A colour count, with a "≥" when counting stopped early. */
export function formatColorCount(count: number, approximate = false): string {
  return `${approximate ? '≥ ' : ''}${count.toLocaleString('en-US')}`
}

/**
 * Average frame rate. `null` means a single frame ("still image"); `variable` marks GIFs whose
 * frames have different delays, where the average is only an approximation.
 */
export function formatFps(fps: number | null, variable = false): string {
  if (fps === null) return 'still image'
  const text = Math.abs(fps - Math.round(fps)) < 0.05 ? String(Math.round(fps)) : fps.toFixed(1)
  return `${variable ? '≈ ' : ''}${text} fps`
}
