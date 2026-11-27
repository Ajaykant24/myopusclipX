# Auto-Edit

Adds a hand-edited finish to a clip when it is downloaded: sound effects on the right words, background music under the voice,
punch-in zooms / shakes / flashes (reaction stickers are switched off: `STICKERS_ENABLED` in `edl.js`). **Switched off at the owner's request (R169).**

## Switch it on (it is OFF)
1. In `deploy.env` (the server): `AUTOEDIT_ENABLED=1`
2. `docker compose up -d --force-recreate reclipper-backend` (a plain restart does not re-read `deploy.env`)

While on, Profile shows an "Auto-Edit" section and the editor an "Auto-Edit" tab. New clips (and new Clipper clips) get an edit list;
   "Regenerate" in the editor makes a new one for an existing clip.
While it is off nothing here runs and every download is exactly as before.

Optional on a machine with an NVIDIA card: `AUTOEDIT_ENCODER=nvenc` (the CPU server uses x264).

## How it works
`moments.js` (ffmpeg: loud moments, cuts, voice loudness) -> `plan.js` (ONE text-only Gemini call, numbers not seconds; rule-based fallback)
-> `rules.js` (exact times, spacing, presets, sticker placement) -> **edit list** (`editor_payload.autoEdit`) -> `render.js` (one ffmpeg pass:
zoom/shake/flash on the picture; voice + ducked music + SFX, two-pass loudnorm to -14 LUFS).
`qa.js` measures sync, loudness, music level, sticker zones, density on real renders (`tests/autoedit.test.js`, `tools/make_samples.js`).

## Assets (`assets/`, catalogs `catalog.*.json`, licences in `LICENSES.md`)
Made by us (reproducible): `tools/make_sfx.py`, `make_music.py`, `make_stickers.mjs`; your own files via `import_owner_audio.py`.
Run `python3 tools/build_catalog.py` after changing any of them (it refuses files without a licence).
`node tools/fetch_autoedit_assets.js` (on a machine with internet) adds Fluent 3D emoji (MIT), Noto animated emoji (CC BY, credit needed) and Kenney audio (CC0).
