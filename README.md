# 7tv2slack

Turn a GIF link into a Slack emoji. Paste a link, frame a square, download a **128 × 128 px GIF under 128 KB**
(the tool aims for 120 KB so Slack has headroom). Everything runs in your browser: the only network requests are the
download of the GIF you asked for and, for 7TV emotes, of its WebP version (7TV's GIFs can have wrong frame timing,
so the timing is taken from the WebP). There is no server, so it can be hosted on GitHub Pages.

## Using it

1. **Pick a GIF**: paste a direct `.gif` link, a 7TV emote page (`7tv.app/emotes/<id>`) or a Giphy page link, or drop /
   paste / browse a file.
2. **Frame it**: drag the square, drag a corner (or press `+` / `-`) to resize, arrow keys to nudge.
   While you move the square it snaps onto the GIF's edges and centre lines (pink guide lines show which), a nearly
   straight drag stays straight, and a dashed "ghost" marks where the square started until you let go. Both helpers
   have a switch on the stage, and holding Alt or Ctrl while dragging turns them off.
   The square may hang over the edge of the GIF; the part outside becomes transparent. **Fit** shows the whole GIF
   (letterboxed), **Fill** crops to the largest centred square.
   The panel above the editor shows the original GIF's resolution, frames, duration, frame rate, colour count and file size.
   Under the preview, drag the handles on the frame strip (or type exact start / end times in the *Time range* box)
   to use only part of the animation. Fewer frames means a higher frame rate and more colours fit in the size limit.
   Times snap to frame boundaries; the previews loop just the selected range.
3. Choose an **output size** (128, 96, 80, 64, 48 or 32 px). Smaller sizes leave room for more frames and colours
   within the file-size limit. Then **Make emoji**. The result card has an **Output** panel with the finished file's own
   resolution, frames, duration, frame rate, colours and size, read back from the file itself, so you can compare it with
   the **Original** panel. Download it, then add it in Slack under *Customize workspace → Emoji*.

Reporting a bug? The faint **debug: txt zip** links in the footer download a text report comparing the original and
output files (settings, link, per-frame timing); the zip adds both GIFs.

If a host doesn't allow cross-origin downloads (CORS), the link can't be fetched from a web page. Save the GIF and drop
the file instead. There is deliberately no CORS proxy: it would mean a server and a third party seeing your links.

## How it fits the size limit

The output is always an exact square of the chosen size (128 × 128 by default; 96, 80, 64, 48 and 32 are offered too).
Larger crops are downscaled in 2× steps (avoids aliasing), smaller ones are smoothly upscaled.

Slack allows at most **50 frames** per emoji, so a longer selection is thinned to 50 frames spread evenly over it (the
dropped frames' delays are added to the frame before, so the animation keeps its duration). To reach the size target the
encoder then tries each palette size from 256 down to 16 colours and, for each, binary-searches the largest number of
frames that still fits in 120 KB. Of those combinations it keeps the one that scores best (`qualityCost` in
`src/lib/encode.ts`): smooth motion counts for more than a big palette, and a palette below about 24 colours is only
chosen when it rescues the frame rate. Each trial encode also tries an inter-frame "unchanged pixels become
transparent" variant and keeps the smaller file.

Long or busy GIFs can't keep every frame under the limits; the result card tells you what was reduced. A smaller output
size or a shorter time range leaves more room, so more frames and colours survive.

## Development

Needs Node.js 22.18+ (or 24.12+).

```sh
npm install
npm run dev        # dev server
npm test           # unit tests (Vitest, plain Node)
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ locally
```

| Path | What |
|---|---|
| `src/lib/seventv.ts` | Fixes the frame timing of 7TV GIFs using their WebP version |
| `src/lib/crop.ts` | Pure crop geometry: stage margin, clamping, resize/zoom, presets, preview layout |
| `src/lib/url.ts` | Link normalisation, CORS-aware fetch with size cap, GIF sniffing, emoji names |
| `src/lib/decode.ts` | omggif wrapper that composites frames honouring disposal and transparency |
| `src/lib/render.ts` | Canvas: crop + resample each frame to 128 × 128 (browser only) |
| `src/lib/encode.ts` | gifenc wrapper: palette, frame decimation, diff optimisation, quality ladder, size search |
| `src/lib/gif.worker.ts` | Runs decode → render → encode, and colour counting, off the UI thread |
| `src/lib/gifinfo.ts` | Frames, duration, fps, file size and exact colour count of a GIF |
| `src/lib/debug.ts` | The text report of the debug dump |
| `src/lib/zip.ts` | Minimal ZIP writer (stored, no compression) for the debug dump |
| `src/lib/timeline.ts` | Frame start times, time → frame lookup, looping playback, range snapping, which frames to render |
| `src/lib/preview.ts` | How far to shrink the decoded preview frames to stay within a memory budget |
| `src/composables/` | `useSource` (loading), `useConverter` (worker lifecycle), `useGifInfo` (info + colour count), `useFrames` (decoded preview frames), `usePlayer` (animation clock) |
| `src/components/` | `SourceInput`, `GifInfoPanel`, `CropEditor`, `FramePreview` (canvas), `TimelineStrip`, `TimeRangeFields`, `SizeSelect`, `ResultCard`, `DebugDump` |

Everything except `render.ts` is plain typed-array code and is covered by tests. `render.ts` and the UI were exercised end to end in
headless Firefox (real link and file loading, crop dragging, conversion, and pixel checks of the output).

## Deploying to GitHub Pages

`.github/workflows/pages.yml` tests, builds and publishes `dist/` on every push to `main`. One-time setup in the
repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**. The build uses a relative base
(`base: './'`), so it works under any repository name.

## Known limitations

- Only GIF input (no WebP / APNG / video).
- gifenc has no dithering or lossy compression; very busy GIFs end up with few colours and a lower frame rate.
- omggif's reader lets a frame that has no graphic-control block inherit the previous frame's delay and disposal
  (the GIF spec says to reset them). Real-world encoders write that block for every animated frame, so this is rare.
