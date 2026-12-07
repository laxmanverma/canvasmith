# Fonts

These are open-source fonts from Google Fonts and the Noto project, all under the SIL Open Font License 1.1. They're committed, so the site serves them itself.

- **The catalogue** the app reads is `fonts.json` (names, weights, which scripts each font covers, sizing numbers), built from these files by `npm run fonts` (`node scripts/build-fonts.mjs`; add `--check` to see if it's stale; `npm test` does).
- **Categories** (sans, display, serif, script, mono…) come from `families.json`.
- **To add a font:** drop its static `.ttf` here (a variable font must be split into one file per weight first, with fontTools' `instancer` or Google's own static files), name its family in `families.json`, and run `npm run fonts`.
