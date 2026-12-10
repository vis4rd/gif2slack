# gif2slack

Turn a GIF into a Slack emoji, entirely in your browser (no server required).

> [!WARNING]
> This entire project is vibe-coded. Use at your own risk.

## Features

- Load a 7TV, Giphy or direct `.gif` link, or drop, paste or browse a file
- Crop to a square, with snapping; areas outside the GIF become transparent
- Trim the time range
- Choose an output size: 128, 96, 80, 64, 48 or 32 px
- Fits Slack's limits automatically: aims for under 120 KB (limit 128 KB) by reducing colours and frames
- Compare the original and output details (resolution, frames, duration, colours, file size)
- No server: the only network requests download your GIF (and its WebP version for 7TV)

## Limitations

- GIF input only
- At most 50 frames (Slack's limit); longer animations are thinned evenly, keeping their duration
- Links from hosts that block cross-origin downloads don't work: save the GIF and drop the file instead

## Development

Needs Node.js 22.18+ (or 24.12+).

```sh
npm install
npm run dev        # dev server
npm test           # unit tests
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ locally
```

### Stack

- [Vue 3](https://vuejs.org/) + [TypeScript](https://www.typescriptlang.org/)
- [Vite](https://vite.dev/) for building, [Vitest](https://vitest.dev/) for testing
- [omggif](https://github.com/deanm/omggif) for GIF decoding, [gifenc](https://github.com/mattdesl/gifenc) for encoding
- Web Workers and OffscreenCanvas for processing off the UI thread

## License

MIT License. See [LICENSE](LICENSE.md) for details.
