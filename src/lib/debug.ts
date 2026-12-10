/** The text part of the debug dump: everything about the input and output, side by side. */

import { GifReader } from 'omggif'
import type { Crop } from './crop'
import { formatBytes, formatDuration, formatFps } from './format'
import { readGifInfo, type ColorCount, type GifInfo } from './gifinfo'
import { buildTimeline, clampRange, summarizeRange, type FrameRange } from './timeline'

/** Where the original GIF came from. */
export type SourceOrigin =
  /** `retimedFrames`: frames of the original whose delay we replaced (see `seventv.ts`). */
  | { kind: 'url'; input: string; url: string; retimedFrames?: number }
  | { kind: 'file'; fileName: string }

export interface DebugMedia {
  bytes: Uint8Array
  /** `null` if the colours couldn't be counted. */
  colors: ColorCount | null
}

/**
 * The parts of the converter's `ConvertReport` the dump shows. Declared here so this module doesn't
 * pull in `protocol.ts`, which needs browser types and so wouldn't type-check under the tests.
 */
export interface DebugConversion {
  colors: number
  colorsReduced: boolean
  frames: number
  sourceFrames: number
  durationMs: number
  overBudget: boolean
  attempts: number
}

export interface DebugInput {
  origin: SourceOrigin
  original: DebugMedia
  /** `null` while there is no finished emoji (not made yet, or the conversion failed). */
  output: (DebugMedia & { report: DebugConversion }) | null
  settings: { crop: Crop; range: FrameRange; outSize: number }
  convertError: string | null
}

/** One GIF as read from its file, including the raw per-frame values the info panels don't show. */
interface Inspection {
  info: GifInfo
  version: string
  /** Entries in the global palette; 0 if there is none. */
  globalPalette: number
  /** `null` if the file has no looping block (it plays once). */
  loopCount: number | null
  frames: ReturnType<GifReader['frameInfo']>[]
}

type Result = Inspection | { error: string }

function inspect(bytes: Uint8Array): Result {
  try {
    const info = readGifInfo(bytes)
    const reader = new GifReader(bytes)
    const packed = bytes[10]!
    return {
      info,
      version: String.fromCharCode(...bytes.subarray(0, 6)),
      globalPalette: packed & 0x80 ? 2 << (packed & 7) : 0,
      loopCount: reader.loopCount() as number | null,
      frames: Array.from({ length: reader.numFrames() }, (_, i) => reader.frameInfo(i)),
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no')
const exactBytes = (n: number) => `${n} B (${formatBytes(n)})`

/** Aligned plain-text columns. */
function table(rows: string[][]): string[] {
  const widths: number[] = []
  for (const row of rows) {
    row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)))
  }
  return rows.map((row) => `  ${row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ')}`.trimEnd())
}

/** The comparison table's rows: a label and how to read the value from one side. */
const FACTS: [string, (g: Inspection, colors: ColorCount | null) => string][] = [
  ['Format', (g) => g.version],
  ['Resolution', (g) => `${g.info.width} x ${g.info.height}`],
  ['Frames', (g) => String(g.info.frames)],
  ['Duration (as shown)', (g) => `${g.info.durationMs} ms (${formatDuration(g.info.durationMs)})`],
  ['Duration (as stored)', (g) => `${g.frames.reduce((sum, f) => sum + f.delay * 10, 0)} ms`],
  ['Frame rate', (g) => formatFps(g.info.fps, g.info.variableDelay)],
  ['Colours', (_, c) => (c ? `${c.approximate ? '>= ' : ''}${c.count}` : 'unknown')],
  ['Transparent pixels', (_, c) => (c ? yesNo(c.transparent) : 'unknown')],
  ['Global palette', (g) => (g.globalPalette ? `${g.globalPalette} entries` : 'none')],
  ['Local palettes', (g) => `${g.frames.filter((f) => f.has_local_palette).length} frames`],
  [
    'Loop count',
    (g) => (g.loopCount === null ? 'none (plays once)' : g.loopCount === 0 ? 'forever' : String(g.loopCount)),
  ],
  ['File size', (g) => exactBytes(g.info.fileBytes)],
]

function comparison(original: Result, output: Result | null, input: DebugInput): string[] {
  const cell = (side: Result | null, colors: ColorCount | null, read: (typeof FACTS)[number][1]) =>
    !side ? '-' : 'error' in side ? '?' : read(side, colors)
  return table([
    ['', 'Original', 'Output'],
    ...FACTS.map(([label, read]) => [
      label,
      cell(original, input.original.colors, read),
      cell(output, input.output?.colors ?? null, read),
    ]),
  ])
}

function frameTable(g: Result): string[] {
  if ('error' in g) return [`  Couldn't read: ${g.error}`]
  return table([
    ['#', 'stored (1/100 s)', 'shown (ms)', 'x,y', 'size', 'disposal', 'transparent', 'local palette'],
    ...g.frames.map((f, i) => [
      String(i + 1),
      String(f.delay),
      String(g.info.delaysMs[i]),
      `${f.x},${f.y}`,
      `${f.width}x${f.height}`,
      String(f.disposal),
      f.transparent_index === null ? '-' : String(f.transparent_index),
      f.has_local_palette ? String(f.palette_size) : '-',
    ]),
  ])
}

function sourceLines(origin: SourceOrigin): string[] {
  if (origin.kind === 'file') return [`  File: ${origin.fileName} (loaded from this computer, no link)`]
  const lines = [`  Link: ${origin.url}`]
  if (origin.input !== origin.url) lines.push(`  Typed or pasted: ${origin.input}`)
  if (origin.retimedFrames) {
    lines.push(`  Delays taken from the WebP version: ${origin.retimedFrames} frame(s) of the original`)
  }
  return lines
}

function settingsLines({ crop, range, outSize }: DebugInput['settings'], original: Result): string[] {
  const lines = [`  Crop: x=${crop.x} y=${crop.y} size=${crop.size} (source px)`]
  if (!('error' in original)) {
    const tl = buildTimeline(original.info.delaysMs)
    const r = clampRange(original.info.frames, range)
    const { startMs, endMs } = summarizeRange(tl, r)
    lines.push(
      `  Time range: frames ${r.first + 1}-${r.last + 1} of ${original.info.frames} (${startMs}-${endMs} ms)`,
    )
  }
  lines.push(`  Output size: ${outSize} px`)
  return lines
}

function conversionLines({ output, convertError }: DebugInput): string[] {
  if (convertError) return [`  Failed: ${convertError}`]
  if (!output) return ['  No emoji has been made with these settings.']
  const r = output.report
  return [
    `  Palette colours: ${r.colors}${r.colorsReduced ? ' (reduced to fit)' : ''}`,
    `  Frames: ${r.frames} of ${r.sourceFrames} selected`,
    `  Duration: ${r.durationMs} ms`,
    `  Over budget: ${yesNo(r.overBudget)}`,
    `  Trial encodes: ${r.attempts}`,
  ]
}

export function buildDebugReport(input: DebugInput, generatedAt: Date, userAgent: string): string {
  const original = inspect(input.original.bytes)
  const output = input.output ? inspect(input.output.bytes) : null

  const section = (title: string, lines: string[]) => ['', title, ...lines]
  return [
    'gif2slack debug info',
    `Generated: ${generatedAt.toISOString()}`,
    `Browser: ${userAgent}`,
    ...section('SOURCE', sourceLines(input.origin)),
    ...section('SETTINGS', settingsLines(input.settings, original)),
    ...section('CONVERSION', conversionLines(input)),
    ...section('COMPARISON', [
      ...comparison(original, output, input),
      ...('error' in original ? [`  Couldn't read the original: ${original.error}`] : []),
      ...(output && 'error' in output ? [`  Couldn't read the output: ${output.error}`] : []),
    ]),
    ...section('ORIGINAL FRAMES', frameTable(original)),
    ...(output ? section('OUTPUT FRAMES', frameTable(output)) : []),
    '',
  ].join('\n')
}
