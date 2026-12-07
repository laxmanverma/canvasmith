# Tests

**Unit tests** run from the repo root (`npm test`): `test/capstudio.test.mjs` covers the Groq client, transcription (chunking, retries, tidying), script conversion, emoji picks, Roman script and spelling against a fake Groq, and `test/core.test.mjs` checks that `fonts/fonts.json` matches the font files.

**Browser tests.** These need Node with Playwright and ffmpeg (only to make the synthetic test videos and to check exported files). They serve the site themselves (`scripts/serve-site.mjs`, with a few test-only pages) and stand in for Groq inside the browser (`harness.mjs`), so nothing else has to run and no key is needed:

```bash
test/capstudio/make_media.sh                      # synthetic test videos in test/capstudio/media
cd tests && npm install && npx playwright install chromium
node e2e.mjs                             # open → captions → style → export → download, the editor, formats, the panel
node parity.mjs                          # preview vs export, pixel comparison
node panel_host.mjs                      # the panel's ExtendScript, against stand-in Premiere and After Effects
node ae_script.mjs                       # the After Effects script, against a stand-in After Effects
node editor_model.mjs                    # the video editor's edits (no browser needed)
```

Set `BASE_URL` to test a site that's already running (it needs the test-only pages: start it with `CAPSTUDIO_TEST=1 node scripts/serve-site.mjs`).

- **`e2e.mjs`** exports videos in the browser (VP9 + AAC sources, one rotated), checking size, frame count, AAC audio, the file name and that captions (and the watermark) are in the picture, plus the transparent-caption `.mov`; then the first-page style showcase, review of doubtful words, script changes, autosave and resume, emojis and keywords, the video editor, every format with safe zones, the batch queue, and the Adobe panel against stand-in Premiere Pro and After Effects. Playwright's Chromium has no H.264 encoder (or decoder), so the test asks for VP9 through `window.__exportCodecs`; the pipeline is the same.
- **`parity.mjs`** draws a caption frame with the live preview, burns the same frame with ffmpeg/libass (checking the styled `.ass` file), and draws it with the canvas renderer used by exports made in the browser, then compares each with the preview around the caption (PSNR: 20 dB for libass, 22 dB for canvas; the canvas differs only by sub-pixel antialiasing at letter edges). The cases are every library template plus feature cases in `parity_cases.mjs`. Images land in `$PARITY_OUT` (default: a temp folder).
- **`harness.mjs`** starts the site and answers Groq's API inside the browser (words for transcription, text-model replies for script and emoji picks).

Transcription *accuracy* is not covered here. It needs the real speech service and real recordings.
