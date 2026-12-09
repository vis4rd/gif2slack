// gifenc ships no type definitions. This covers the parts we use (see node_modules/gifenc/src/index.js).
declare module 'gifenc' {
  export type RGB = [number, number, number]
  export type RGBA = [number, number, number, number]
  export type Palette = Array<RGB | RGBA>
  export type PaletteFormat = 'rgb565' | 'rgb444' | 'rgba4444'

  export interface QuantizeOptions {
    format?: PaletteFormat
    clearAlpha?: boolean
    clearAlphaColor?: number
    clearAlphaThreshold?: number
    /** `true` or an alpha threshold (default 127): alpha becomes 0 or 255. Needs `format: 'rgba4444'`. */
    oneBitAlpha?: boolean | number
    useSqrt?: boolean
  }

  /**
   * NOTE: reads `rgba.buffer` as a Uint32Array and ignores `byteOffset`, so `rgba` must own its
   * whole buffer (not be a subarray view).
   */
  export function quantize(
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: QuantizeOptions,
  ): Palette

  /** Same buffer-ownership caveat as {@link quantize}. `format` must match the palette. */
  export function applyPalette(
    rgba: Uint8Array | Uint8ClampedArray,
    palette: Palette,
    format?: PaletteFormat,
  ): Uint8Array

  export interface WriteFrameOptions {
    /** Required on the first frame (becomes the global table); later frames get a local table. */
    palette?: Palette | null
    /** Milliseconds (stored in 1/100 s). */
    delay?: number
    /** -1 = play once, 0 = forever, n = n times. Only used on the first frame. */
    repeat?: number
    transparent?: boolean
    transparentIndex?: number
    /** LZW minimum code size / colour resolution; default 8. */
    colorDepth?: number
    /** GIF disposal method 0-3; -1 = automatic. */
    dispose?: number
    first?: boolean
  }

  export interface GIFEncoderOptions {
    initialCapacity?: number
    auto?: boolean
  }

  export interface GIFEncoderInstance {
    reset(): void
    finish(): void
    bytes(): Uint8Array
    bytesView(): Uint8Array
    writeFrame(index: Uint8Array, width: number, height: number, options?: WriteFrameOptions): void
  }

  export function GIFEncoder(options?: GIFEncoderOptions): GIFEncoderInstance
}
