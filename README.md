<div align="center">

# Canvasmith

**Design images, edit video, and caption reels — three editors in one app, in your browser.**

Built on [Fabric.js](http://fabricjs.com/) (MIT) · headless core + optional UI · one port, one deployment

**[Try it live](https://canvasmith.netlify.app)** · **[Documentation](docs/index.html)** · **[Release notes](docs/release-notes.html)**

</div>

![A finished moodboard design tilting into 3D and unpacking into dozens of labelled layers](docs/hero.gif)

<sup>↑ the idea Canvasmith is built around: everything on the board is a live, labelled, editable layer.</sup>

## Three editors, one app

| | Editor | For |
|---|---|---|
| 🖼 | **[Image editor](#-image-editor)** | Posts, ads, thumbnails, retouching — layers, selections, brushes, AI |
| 🎬 | **[Video editor](#-video-editor)** | Reels and promos — multi-track timeline, text, shapes, keyframes, export |
| 💬 | **[Caption studio](#-caption-studio)** | Upload a video, get word-timed captions in 54 styles, Hindi and other Indian languages included |

Open the **logo menu** in the top-left of the image editor to switch between them. They share one theme (light by default, dark one click away) and run from the same address.

### 🖼 Image editor

![Canvasmith image editor: layers on the left, canvas in the middle, properties on the right](docs/readme/image-editor.png)

- **Layers** — groups, blend modes, opacity, lock, drag to reorder; every object stays live and editable
- **Selections** — marquee, lasso, magic wand, *select object* (GrabCut); fill, gradient and feather inside any selection
- **Paint and retouch** — brush, pencil, eraser, clone, heal, dodge/burn, sponge, red-eye
- **Vector and text** — Figma-style pen tool, shapes, boolean ops, borders and dashes, rich text, a font and icon browser
- **Photo adjustments** — tone, colour, geometry, shadows; non-destructive adjustment layers
- **AI** — remove background (offline), convert a flat image to editable layers, magic edit, generate; bring your own provider
- **Everything else** — frames, multiple canvases, canvas alignment and distribute, voice control, autosave, `.canvasmith` project files, PNG/JPG/WebP export

### 🎬 Video editor

![Capstudio video editor: media and tools on the left, preview in the middle, a multi-track timeline below](docs/readme/video-editor.png)

- **Start fast** — pick a canvas (9:16, 4:5, 1:1, 16:9, 4K, cinematic or custom), then a template: scroll-stopper, product launch, quote card, sale promo, top-3 list, talking head
- **Timeline** — add as many video and audio tracks as you need; split, snap, ripple, zoom, keyboard shortcuts
- **Layers** — video, images, text, shapes; transitions, effects and animation presets
- **Keyframes** — animate position, scale, rotation and opacity
- **Captions inside the editor** — one click from the same word-timed engine
- **Private** — projects and media stay in your browser until you export

### 💬 Caption studio

![Capstudio caption studio: upload a video and get word-timed captions styled for reels](docs/readme/caption-studio.png)

- **Word-level timing** in English and Indian languages (Hindi, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam)
- **54 caption styles** — kinetic typography, trending looks and brand kits, with fine-tuning for text, effects, motion and layout
- **Script convert** — write Hindi in Devanagari or romanised English
- **Safe zones** for Instagram Reels, and export at the quality you uploaded
- **Adobe panel** — caption inside Premiere Pro and After Effects
- Powered by Groq: set `GROQ_API_KEY` on the server, or each visitor adds their own free key with the **Groq key** button (kept in their browser, never stored on the server)

### Made with Canvasmith

| Field notes, a 1800×1200 collage | An Instagram story, 1080×1920 |
|---|---|
| <img src="docs/gallery/field-notes.jpg" alt="Field Notes — a collage of polaroid-style photos on lined paper" width="560"> | <img src="docs/gallery/flat10-story.jpg" alt="An Instagram story designed in Canvasmith" width="200"> |

## Image tools, shown working

| | |
|---|---|
| **Magic wand** — one click traces the region's real silhouette ![Wand selection: a dashed outline hugging the candle and flame](docs/f-selection.png) | **Fill** — the bucket pours colour only inside the live selection ![Bucket fill: violet poured into the wand-selected wall, candle untouched](docs/f-fill.png) |
| **Gradient** — clipped by any selection, here an ellipse marquee ![Linear lime-to-violet gradient rendered inside a dashed ellipse selection](docs/f-gradient.png) | **Crop** — scrim, rule-of-thirds guides, zoom-aware handles ![Crop tool: darkened surround, thirds grid, lime corner and edge handles](docs/f-crop.png) |
| **Colour** — eyedropper samples the flame, the brush paints with it ![A warm stroke painted in the exact colour sampled from the flame; the toolbar swatch shows it](docs/f-color.png) | |

## Quick start — complete tool (no build)

```html
<div id="editor" style="height:100vh"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/fabric.js/5.3.0/fabric.min.js"></script>
<script src="path/to/@canvasmith/react/dist/standalone.js"></script>
<script>Canvasmith.mount('#editor', { width: 1080, height: 1080 });</script>
```

## Quick start — headless (your UI)

```js
import { Editor, GeminiProvider } from '@canvasmith/core';

const ed = new Editor({ fabric, canvasEl: myCanvas, width: 1080, height: 1080 });
ed.setTool('brush');
ed.setToolOptions({ size: 40, color: '#ff5722' });
ed.on('history', ({ past, future }) => renderUndoButtons(past, future));
ed.ai.register(new GeminiProvider());        // or your own backend provider
const png = ed.exportPNG();
```

The vanilla demo (`apps/demo/`) is exactly this — every control is one public API call.

## React

```jsx
import { CanvasmithEditor } from '@canvasmith/react';
<CanvasmithEditor width={1080} height={1080} image={someURL} onExport={saveToMyApp} />
```

## AI providers

The editor never talks to a model directly. Implement any subset of
`magicEdit / generateImage / removeBackground / detectRegions / describe` and register it:

```js
ed.ai.register({ async magicEdit(dataURL, instruction) { return myBackend(dataURL, instruction); } });
```

No provider → AI buttons report themselves unavailable; nothing breaks. SaaS hosts should keep
keys server-side (see `adapters/ditto` for a real example); individuals can use the bundled
`GeminiProvider` with their free key, stored only in their own browser.

## Repository layout

| Path | What |
|---|---|
| `packages/core` | headless engine — zero dependencies beyond peer `fabric` |
| `packages/react` | drop-in UI + framework-free `mount()` (standalone bundle includes React) |
| `apps/demo` | vanilla-JS shell over the core: `npm run dev` → localhost:8901/ |
| `apps/demo/capstudio` | CapStudio: Video editor + Caption studio, entirely in the browser (static pages served together with the editor) |
| `plugins/bookmarklet` | "Edit in Canvasmith" from any site (works on auth-gated images) |
| `plugins/browser-extension` | MV3 right-click → edit |
| `plugins/claude-extension` | Claude Desktop Extension (`.mcpb`): the editor rendered inside the Claude conversation (MCP App) |
| `plugins/gemini-extension` | Gemini CLI extension: the editor in a browser tab, with exports handed back to Gemini over MCP |
| `plugins/chatgpt-app` | ChatGPT app: a remote MCP server (Streamable HTTP) that renders the editor inside the ChatGPT conversation, with exports as download links |
| `plugins/integrations` | per-platform recipes (Midjourney, ChatGPT, SD-WebUI, ComfyUI…) |
| `adapters/ditto` | reference: plugging a SaaS backend in as the AI provider |

## Develop

```bash
npm install         # dev deps (react, for the standalone bundle)
npm test            # unit tests (node:test, no browser needed): core, and CapStudio's Groq/transcription code
npm run build       # packages/react/dist/{index.js, standalone.js}
npm run dev         # the WHOLE app on one port: http://localhost:8901/  (editor, Video editor, Caption studio)
npm run demo        # the editor alone, static (no CapStudio): http://localhost:8901/apps/demo/index.html
```

`npm run dev` serves the same files, laid out the same way, as the deployed site (`scripts/serve-site.mjs`): plain static files, so there is nothing to install beyond `npm install`. Needs only Node and a modern browser; no Python, no ffmpeg, no server code. Captions are made by Groq, called straight from the page with each visitor's own free key (the **Groq key** button; kept in that browser, sent only to Groq). Pick another port with `PORT=9000 npm run dev`.

## Deploy

The whole site is static, so any static host works. On Netlify, `netlify.toml` runs `scripts/netlify-build.mjs`, which assembles `netlify-dist`:

| Path | What |
|---|---|
| `/` | Canvasmith editor (`apps/demo`, straight off `packages/core/src` — no build) |
| `/index.html` | Caption studio (CapStudio, `apps/demo/capstudio`) |
| `/edit` | Video editor (CapStudio) |
| `/fonts/`, `/panel/` | CapStudio's caption fonts, and the Premiere Pro / After Effects panel (its zip and install lines carry the site's own address: set `SITE_URL` if the host doesn't provide `URL`) |

There is no server and no environment variable to set: every visitor adds their own free Groq key, so nothing secret is hosted.

## License

MIT — see [LICENSE](LICENSE). Fabric.js is MIT, © its contributors.
