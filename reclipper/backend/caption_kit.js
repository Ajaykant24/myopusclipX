// The Caption Kit (backend/caption-kit): the only subtitle renderer. It turns word timings into an
// .ass file in which every word is placed and animated on its own (Python, caption_engine); ffmpeg's
// `ass` filter (libass) burns it in with the kit's fonts. This file runs the engine, checks what the
// page sends, and builds the ffmpeg filter.
const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const KIT_DIR = path.join(__dirname, 'caption-kit')
const FONTS_DIR = path.join(KIT_DIR, 'fonts')
// A pruned fontTools lives in caption-kit/vendor (the engine needs nothing else), so a server updated with
// `git pull` + `docker restart` works without rebuilding the image.
const PYTHON = process.env.CAPTION_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')

const MODES = ['word', 'two', 'three', 'line', 'sentence']
const DEFAULT_TEMPLATE = 'karaoke-pop'

// The old subtitle styles (editor.jsx CAPTION_TEMPLATES) -> the closest Caption Kit template.
const LEGACY_TEMPLATES = {
  mc_glow: 'karaoke-pop',
  mc_abdaal: 'vibrant-yellow-box',
  mc_shadow: 'minimal-shadow',
  mc_clean: 'clean-subtitle',
  mc_aqua: 'vibrant-cyan',
  mc_dark_box: 'modern-box',
  mc_red: 'vibrant-red',
}
// The old timing modes -> the kit's "words on screen".
const LEGACY_MODES = { '1_word': 'word', one_word: 'word', '2_word': 'two', two_word: 'two', phrase: 'line' }

function engineEnv() {
  return {
    ...process.env,
    PYTHONPATH: [path.join(KIT_DIR, 'vendor'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONIOENCODING: 'utf-8',
  }
}

function runEngine(args, { timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(PYTHON, ['-m', 'caption_engine', ...args], { cwd: KIT_DIR, env: engineEnv(), timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`Caption engine failed: ${String(stderr || error.message).trim().split('\n').slice(-3).join(' | ')}`))
      else resolve(stdout)
    })
  })
}

// The template list (id, name, description, default mode, tags), straight from the engine. Read once.
let catalogPromise = null
function catalog() {
  if (!catalogPromise) {
    catalogPromise = runEngine(['list']).then(out => JSON.parse(out)).catch(error => { catalogPromise = null; throw error })
  }
  return catalogPromise
}

// ffmpeg must be built with libass (it has the `ass` filter); without it the subtitles can't be drawn.
let assCheck = null
function ensureAssFilter() {
  if (!assCheck) {
    assCheck = new Promise((resolve, reject) => {
      execFile('ffmpeg', ['-hide_banner', '-filters'], { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (!error && /\bass\b\s+V->V/.test(String(stdout))) resolve(true)
        else reject(new Error('This server\'s ffmpeg has no "ass" filter (libass), so the Caption Kit subtitles can\'t be drawn. Install an ffmpeg build with libass.'))
      })
    }).catch(error => { assCheck = null; throw error })
  }
  return assCheck
}

const HEX6 = /^#?([0-9a-fA-F]{6})$/
const hex6 = value => (HEX6.test(String(value || '')) ? String(value).replace('#', '').toUpperCase() : null)
const num = (value, min, max) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null
}

// What the page may send: { template, mode, overrides: { x, y, size, color, active: { color, box: { color } } } }.
// Anything else is dropped, a bad value is ignored, an unknown template becomes the default.
async function normalizeKit(input, { legacy } = {}) {
  const known = new Set((await catalog()).map(item => item.id))
  const source = input && typeof input === 'object' ? input : {}
  let template = String(source.template || '')
  if (LEGACY_TEMPLATES[template]) template = LEGACY_TEMPLATES[template]
  if (!known.has(template)) template = known.has(legacy?.template) ? legacy.template : DEFAULT_TEMPLATE
  let mode = String(source.mode || '')
  if (LEGACY_MODES[mode]) mode = LEGACY_MODES[mode]
  if (!MODES.includes(mode)) mode = MODES.includes(legacy?.mode) ? legacy.mode : null
  const raw = source.overrides && typeof source.overrides === 'object' ? source.overrides : {}
  const overrides = {}
  const y = num(raw.y, 0.05, 0.95)
  if (y != null) overrides.y = Number(y.toFixed(3))
  const size = num(raw.size, 0.03, 0.3)
  if (size != null) overrides.size = Number(size.toFixed(3))
  // Sideways position (R141): where the text's centre sits, a fraction of the width (0.5 = the middle).
  const x = num(raw.x, 0.05, 0.95)
  if (x != null) overrides.x = Number(x.toFixed(3))
  const color = hex6(raw.color)
  if (color) overrides.color = color
  const active = {}
  const activeColor = hex6(raw.active?.color)
  if (activeColor) active.color = activeColor
  const boxColor = hex6(raw.active?.box?.color)
  if (boxColor) active.box = { color: boxColor }
  if (Object.keys(active).length) overrides.active = active
  // Two switches (R149): the key word slammed huge on screen, and automatic emoji pictures above the captions.
  if (raw.slam === true || raw.slam?.on === true) overrides.slam = { on: true }
  if (raw.emoji === true || raw.emoji?.on === true) overrides.emoji = { on: true }
  return { template, mode, overrides }
}

// An older request/clip (before the kit) had caption_settings.timing_mode and no template.
function legacyKit(settings) {
  const mode = LEGACY_MODES[String(settings?.timing_mode || '')]
  return mode ? { mode } : null
}

// Writes the clip's .ass (built at width x height, the size it is burned at) into dir and returns its path.
async function buildAssFile({ words, kit, width, height, dir }) {
  const folder = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'))
  const wordsFile = path.join(folder, 'words.json')
  const assFile = path.join(folder, 'captions.ass')
  fs.writeFileSync(wordsFile, JSON.stringify(words.map(item => ({
    text: item.word,
    start: item.start,
    end: item.end,
    ...(item.sentence_end ? { sentence_end: true } : {}),
  }))))
  const args = ['ass', '--words', wordsFile, '--template', kit.template, '--size', `${width}x${height}`, '--out', assFile]
  if (kit.mode) args.push('--mode', kit.mode)
  if (kit.overrides && Object.keys(kit.overrides).length) args.push('--overrides', JSON.stringify(kit.overrides))
  await runEngine(args)
  return assFile
}

function writeWords(words, folder) {
  const wordsFile = path.join(folder, 'words.json')
  fs.writeFileSync(wordsFile, JSON.stringify(words.map(item => ({ text: item.word, start: item.start, end: item.end, ...(item.sentence_end ? { sentence_end: true } : {}) }))))
  return wordsFile
}

// The automatic emoji pictures for this clip and look: [{ file, x, y, size, start, end }] in pixels of a width x height frame ([] when off).
async function buildEmojiOverlays({ words, kit, width, height, dir }) {
  if (!kit?.overrides?.emoji) return []
  const folder = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'))
  const out = path.join(folder, 'emoji.json')
  const args = ['emoji', '--words', writeWords(words, folder), '--template', kit.template, '--size', `${width}x${height}`, '--out', out,
    '--overrides', JSON.stringify(kit.overrides)]
  if (kit.mode) args.push('--mode', kit.mode)
  await runEngine(args)
  const list = JSON.parse(fs.readFileSync(out, 'utf8'))
  return Array.isArray(list) ? list.filter(item => /^[a-z0-9_]+\.png$/.test(String(item.file))) : []
}

const EMOJI_DIR = path.join(KIT_DIR, 'emoji')
const emojiPath = file => path.join(EMOJI_DIR, String(file))

// The ffmpeg filter chain that lays the emoji pictures over `label` (before the subtitles are burned in): each one fades in with a small
// rise and fades out. `inputs` is the export's -i list; the pictures are appended to it. Returns { filter (starts with ';'), label }.
function emojiStage({ overlays, inputs, label }) {
  const f3 = n => Number(n).toFixed(3)
  const steps = []
  let current = label
  overlays.slice(0, 8).forEach((item, i) => {
    const index = inputs.filter(arg => arg === '-i').length
    const dur = item.end - item.start
    inputs.push('-loop', '1', '-framerate', '30', '-t', f3(dur + 0.2), '-i', emojiPath(item.file))
    const size = Math.round(item.size / 2) * 2
    steps.push(`[${index}:v]format=rgba,scale=${size}:-2,fade=t=in:st=0:d=0.1:alpha=1,fade=t=out:st=${f3(Math.max(0.2, dur - 0.15))}:d=0.15:alpha=1,setpts=PTS+${f3(item.start)}/TB[emj${i}]`)
    const out = `[emo${i}]`
    steps.push(`${current}[emj${i}]overlay=x=${item.x}-w/2:y=${item.y}-h/2+${Math.round(size * 0.18)}*max(0\\,1-(t-${f3(item.start)})/0.15):enable='between(t,${f3(item.start)},${f3(item.end)})':eof_action=pass:format=auto${out}`)
    current = out
  })
  return steps.length ? { filter: `;${steps.join(';')}`, label: current } : null
}

// The ffmpeg -vf fragment that burns the .ass in with the kit's fonts. Same escaping as the engine's
// ffmpeg_filter: backslashes become /, and : and ' are escaped (so a Windows C: path and a quote work);
// the path is quoted, so spaces are fine.
function escapeFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}
function assFilter(assPath, fontsDir = FONTS_DIR) {
  return `ass='${escapeFilterPath(assPath)}':fontsdir='${escapeFilterPath(fontsDir)}'`
}

module.exports = {
  KIT_DIR, FONTS_DIR, MODES, DEFAULT_TEMPLATE, LEGACY_TEMPLATES, LEGACY_MODES,
  catalog, ensureAssFilter, normalizeKit, legacyKit, buildAssFile, assFilter, escapeFilterPath,
  buildEmojiOverlays, emojiStage, emojiPath, EMOJI_DIR,
}
