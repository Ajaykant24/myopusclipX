// ── VIDEO REPURPOSING DASHBOARD: Repurpose.jsx ──
// - Purpose: This page allows users to upload widescreen videos and configure layouts for mobile publishing.
// - Features: 
//   1. Drag-and-drop file upload area.
//   2. Background formatting selectors (solid colors, custom colors, blurred borders).
//   3. Responsive crop presets (9:16 vertical, 1:1 square, etc.).
//   4. Asynchronous FormData queries uploading raw video streams to Python.
// - Editing Tip: To change form labels or instructions, edit the text inside the `<h1>`, `<p>`, and section label fields below.

import { useState, useRef, useMemo, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  api,
  scopedKey,
  DEFAULT_LOGO_SENTINEL,
  loadDefaultLogo,
  saveDefaultLogo,
  shrinkLogoDataUrl,
  clearDefaultLogo as clearDefaultLogoStorage,
  collapseDuplicateDefaultLogoCaches,
  loadDefaultBg,
  saveDefaultBg,
  loadDefaultWatermark,
  WATERMARK_ENABLED,
  saveDefaultWatermark,
  loadDefaultRatio,
  loadDefaultCaptionsEnabled,
  loadDefaultDetectTextEnabled,
  loadDefaultTextSize,
  loadDefaultVariation,
  loadDefaultFormat,
  loadDefaultCanvas,
  loadRedditDefaults,
  loadFormatLook,
  saveRedditDefaults,
  loadBgColorPresets,
  saveBgColorPresets,
  ensureAccountSettingsSynced,
  setLocalItem,
  SETTINGS_SYNCED_EVENT,
  refreshDefaultLogoFromServer,
} from './lib/client'
import { VARIATION_LEVELS } from './editPresets'
import { SELECTABLE_FORMATS, formatById } from './formats'
import {
  DEFAULT_OVERLAY_FONT,
  OVERLAY_FONTS,
  OVERLAY_FONT_FALLBACKS,
  normalizeFontKey,
} from './overlayFonts'

// ── CANVAS BACKGROUND OPTIONS PRESETS ──
const BG_OPTS = [
  { id: 'black',  label: 'Black',  preview: '#0a0a0f' },
  { id: 'white',  label: 'White',  preview: '#ffffff' },
  { id: 'blur',   label: 'Blur',   preview: 'linear-gradient(135deg,#0a0a0f,#ff4d2e)' }, // Blur uses a gradient representation in settings page
  { id: 'custom', label: 'Custom', preview: null }, // Displays active color picker Hex on select
]

// ── CURATED BACKGROUND COLOR SWATCHES ──
// Matches editor.jsx BACKGROUND_COLORS so the Create page and editor offer the same
// tasteful palette. Shown as tappable circles instead of the phone's native color dialog.
const BACKGROUND_SWATCHES = [
  { label: 'Black',    value: '#0f1116' },
  { label: 'White',    value: '#ffffff' },
  { label: 'Midnight', value: '#111827' },
  { label: 'Charcoal', value: '#22252c' },
  { label: 'Graphite', value: '#3b3f46' },
  { label: 'Lime',     value: '#a0d83e' },
  { label: 'Aqua',     value: '#5ce1e6' },
  { label: 'Orange',   value: '#ff9700' },
  { label: 'Red',      value: '#ff3b30' },
  { label: 'Blue',     value: '#2f80ed' },
]

// ── ASPECT RATIO ──
// Every clip is generated "Exact" (the smart crop as-is). A default ratio picked in
// Profile is applied the way the editor applies one — to that cropped clip, as the
// clip's starting editor ratio — so it can still be changed per clip in the editor.

// ── LOGO: PRE-SEED THE EDITOR'S OWN LOGO OVERLAY, DON'T BURN ONE IN SERVER-SIDE ──
// The logo image itself never goes to the generate request — that would burn a
// second, separately-positioned logo into the clip's pixels ahead of the one the
// editor draws. The backend instead records "use my default logo" on the clip
// (server-side, unless skip_default_logo), and this also writes it under the exact key editor.jsx's
// loadCachedEdits() reads for a fresh clip, so it shows immediately on this device.
// clip_id is deterministic from the job id the upload response returns (backend
// builds it as `repurposed_v2_${jobId}` — see repurpose_v2_router.js) so this can be
// written immediately, before the clip finishes generating.
const MAX_LOGO_FILE_BYTES = 2 * 1024 * 1024

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// ── SAVED DEFAULT LOGO ──
// A logo picked here is used on this upload only; holding "Hold to save as default" also
// makes it the account's default, applied to every new clip unless "Skip this time" is pressed.

// `usingDefaultLogo` is true when the saved default applies to this upload — only the small
// DEFAULT_LOGO_SENTINEL is cached, never a full copy of the image (see its definition in
// lib/client.js for why: a full copy per clip used to fill up localStorage's quota after a
// handful of uploads, silently breaking pre-seeding for every clip after that).
//
// `captionsEnabled` also rides along here — same reasoning as the logo: it lives in
// editor_payload, which the backend only ever sets once the clip is exported from the
// editor, so a fresh clip's default has nowhere else to go but this same pre-seeded
// cache. Only written when it's OFF (false); the app's own fallback already gives the
// "on" behavior for free when nothing's cached at all. Also sets captionsUserSet: true
// alongside it — editor.jsx/Projects.jsx only honor a saved `false` when that flag is
// set (added so clips saved under the OLD implicit default of false didn't get stuck
// off forever); the Profile default being off is a genuine, deliberate user choice, so
// it needs that same flag to actually take effect instead of being silently forced on.
function preseedEditorLogo(jobId, usingDefaultLogo, captionsEnabled, ratio) {
  const hasRatio = Boolean(ratio) && ratio !== 'original'
  if (!jobId || (!usingDefaultLogo && captionsEnabled && !hasRatio)) return
  const payload = {}
  if (usingDefaultLogo) payload.logo = DEFAULT_LOGO_SENTINEL
  // Same field the editor saves a ratio choice under; the server sets it too.
  if (hasRatio) payload.ratio = ratio
  if (!captionsEnabled) {
    payload.enableCaptions = false
    payload.captionsUserSet = true
  }
  // Not fatal if it can't be stored: the logo choice is also saved on the clip server-side.
  setLocalItem(`rc_edits_repurposed_v2_${jobId}`, JSON.stringify(payload))
}

// ── SAVED DEFAULT BACKGROUND ──
// Long-pressing a background option (or setting it from the Profile page) saves it
// as this device's default, applied automatically on every new clip. DEFAULT_BG_KEY
// and loadDefaultBg are shared from lib/client.js so Profile.jsx reads/writes the
// exact same value.

// ── SAVED DEFAULT WATERMARK/BRAND NAME ──
// Holding the "save as default" button for ~½ second (or setting it from the Profile
// page) saves the current watermark text/color/size as this device's permanent
// default, auto-filled on every new clip. DEFAULT_WATERMARK_KEY and
// loadDefaultWatermark are shared from lib/client.js for the same reason as above.

// ── SAVED DEFAULT OVERLAY FONT ──
// Long-pressing a font option pins it as this device's default, applied to every
// new clip. Read back through normalizeFontKey so a stale key left over from a
// removed font can never render as a system fallback.
const DEFAULT_FONT_KEY = 'rc_default_font'

function loadDefaultFont() {
  try {
    return normalizeFontKey(localStorage.getItem(scopedKey(DEFAULT_FONT_KEY)))
  } catch {
    return DEFAULT_OVERLAY_FONT
  }
}

const DEFAULT_CAPTION2_KEY = 'rc_default_caption2'
const WATERMARK_COLORS = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6']
const CAPTION2_COLORS = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6']

function loadDefaultCaption2() {
  // fontSize is only the saved default's when it was chosen (fontSizeSet); otherwise Profile's text size.
  const fallback = { align: 'left', alignSet: false, color: '#ffffff', style: 'plain', fontSize: loadDefaultTextSize(), fontSizeSet: false }
  try {
    const raw = localStorage.getItem(scopedKey(DEFAULT_CAPTION2_KEY))
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return {
      // Left by default, like the text on screen. A saved centre counts only when it was chosen
      // (alignSet); left and right were never a default, so they always count.
      align: (parsed.alignSet && ['left', 'center', 'right'].includes(parsed.align)) || ['left', 'right'].includes(parsed.align) ? parsed.align : 'left',
      alignSet: Boolean(parsed.alignSet),
      color: /^#[0-9a-fA-F]{6}$/.test(parsed.color || '') ? parsed.color : '#ffffff',
      style: ['plain', 'box'].includes(parsed.style) ? parsed.style : 'plain',
      fontSize: parsed.fontSizeSet && Number(parsed.fontSize) > 0 ? Math.max(14, Math.min(40, Number(parsed.fontSize))) : loadDefaultTextSize(),
      fontSizeSet: Boolean(parsed.fontSizeSet && Number(parsed.fontSize) > 0),
    }
  } catch {
    return fallback
  }
}

// HELPER: is a hex color light enough that overlay text should be black on it?
function isLightColor(hex) {
  const h = String(hex || '').replace('#', '')
  const r = parseInt(h.slice(0, 2), 16) || 0
  const g = parseInt(h.slice(2, 4), 16) || 0
  const b = parseInt(h.slice(4, 6), 16) || 0
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6
}

// ── INTENSITY MODIFIERS ──
// - Determines how copyright-safe / heavily formatted the smart crop is.
const DEFAULT_INTENSITY = 'medium'

// ── DESIGN SYSTEM THEME TOKENS ──
// Palette aliases → the app-wide design tokens in index.css. Keeping the D.*
// shape lets every inline style below stay unchanged while the actual colors
// come from ONE source of truth shared with every other page.
const D = {
  card:       'var(--bg-card)',
  cardBorder: 'var(--border)',
  cardHover:  'var(--bg-hover)',
  text:       'var(--text-primary)',
  textSoft:   'var(--text-secondary)',
  textMuted:  'var(--text-muted)',
  accent:     'var(--accent)',
  accentGlow: 'var(--accent-glow)',
  accentBorder:'var(--accent-border)',
  success:    'var(--teal)',
  radius:     'var(--radius-btn)',
}

// ── AUTO OVERLAY DETECTION (OCR) ──
// - Purpose: when a clip is selected, read the big on-screen overlay text straight from the
//   video frames (in the browser, via tesseract.js) so clippers don't have to retype it.
// - Best-effort: any failure just leaves the input empty and the clipper types as before.

// Draws the video frame at `time` (seconds) onto a canvas sized for OCR speed.
function grabVideoFrame(video, time) {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      try {
        const scale = Math.min(1, 960 / (video.videoWidth || 960))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
        resolve(canvas)
      } catch (err) { reject(err) }
    }
    video.addEventListener('seeked', onSeeked, { once: true })
    video.addEventListener('error', () => reject(new Error('seek failed')), { once: true })
    video.currentTime = time
  })
}

// Keeps only OCR lines that look like real words (drops noise like stray symbols).
function cleanOcrText(raw) {
  const lines = String(raw || '').split('\n').map(l => l.trim()).filter(Boolean)
  const good = lines.filter(line => {
    const letters = (line.match(/[a-z0-9]/gi) || []).length
    return line.length >= 3 && letters / line.length >= 0.5
  })
  return good.join(' ').replace(/\s+/g, ' ').trim()
}

// Builds a Tesseract worker that loads its engine + language model from OUR OWN
// origin (/tesseract/*), not a third-party CDN. The CDN fetch was the silent
// failure point on flaky/restrictive networks — self-hosting makes OCR reliable
// (and the service worker caches it after first use). LSTM-only (oem 1) matches
// the shipped -lstm cores and the 4.0.0_best_int language data.
async function createOcrWorker() {
  const { createWorker } = await import('tesseract.js')
  return createWorker('eng', 1, {
    workerPath: '/tesseract/worker.min.js',
    corePath: '/tesseract/',
    langPath: '/tesseract/lang',
  })
}

// Reads the on-screen text from a selected video file. Checks an early frame first
// (overlays usually show from the very start) and falls back to a later one.
async function detectOverlayTextFromVideo(file) {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  let worker = null
  try {
    video.src = url
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true })
      video.addEventListener('error', () => reject(new Error('could not load video')), { once: true })
    })
    const duration = Number.isFinite(video.duration) ? video.duration : 1
    const times = [Math.min(0.6, duration / 2), Math.min(2.5, Math.max(0.1, duration - 0.2))]
    worker = await createOcrWorker() // one worker, reused for every sampled frame
    let best = ''
    for (const t of times) {
      const frame = await grabVideoFrame(video, t)
      const { data } = await worker.recognize(frame)
      const text = cleanOcrText(data && data.text)
      if (text.length > best.length) best = text
      if (best.length >= 8) break // early frame already gave a solid read
    }
    return best
  } finally {
    URL.revokeObjectURL(url)
    if (worker) { try { await worker.terminate() } catch { /* ignore */ } }
  }
}

// Captures 1-2 frames from the given file as base64 JPEG strings (no data: URL
// prefix) for the opt-in "Detect with AI" button — same sample timestamps as
// the free OCR pass above, but returns raw JPEG bytes for Gemini instead of
// running tesseract on them.
async function captureFramesForGeminiDetect(file) {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  try {
    video.src = url
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true })
      video.addEventListener('error', () => reject(new Error('could not load video')), { once: true })
    })
    const duration = Number.isFinite(video.duration) ? video.duration : 1
    const times = [Math.min(0.6, duration / 2), Math.min(2.5, Math.max(0.1, duration - 0.2))]
    const frames = []
    for (const t of times) {
      const canvas = await grabVideoFrame(video, t)
      frames.push(canvas.toDataURL('image/jpeg', 0.85).split(',')[1])
    }
    return frames
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function RepurposePage() {
  const nav = useNavigate()
  const fileRef = useRef(null) // Pointer to trigger click actions on hidden HTML input element

  // ── STATE VARIABLES ──
  // - phase: Controls the wizard layout view ('input' upload screen -> 'settings' customizer -> 'queued' success banner)
  // Edit variation for this upload's clips: starts at Profile's default (Low unless changed there).
  const [variation, setVariation] = useState(loadDefaultVariation)
  const [phase, setPhase] = useState('input')   
  const [file, setFile] = useState(null)          // Stores the raw uploaded video object
  const [dragOver, setDragOver] = useState(false) // Tracks if user is holding a drag-file over upload zone
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false) // Blocks clicks during pending uploads
  const [uploadPct, setUploadPct] = useState(0)       // Real upload progress (0-100)
  const [uploadNote, setUploadNote] = useState('')    // Retry/status note under the progress bar
  const [who, setWho] = useState('')                  // R161: who is in the video, as the clipper knows it: the text on screen may name them

  // Object URL for the uploaded file, so the settings screen can show the actual
  // video in a playable box (not just its name). Revoked when the file changes/unmounts.
  const [fileUrl, setFileUrl] = useState('')
  useEffect(() => {
    if (!file) { setFileUrl(''); return }
    const url = URL.createObjectURL(file)
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  // The format of this upload's clips (formats.js): starts at Profile's default. Meme is the classic
  // layout; Reddit has its own background / text style / alignment / size (Profile's Reddit defaults).
  const [format, setFormat] = useState(loadDefaultFormat)
  // R168: every format starts from its own saved look (Profile → Format defaults), else the older global defaults.
  const [redditStyle, setRedditStyle] = useState(() => loadFormatLook(loadDefaultFormat()).text.style)
  const [redditAlign, setRedditAlign] = useState(() => loadFormatLook(loadDefaultFormat()).text.align)
  const [redditSize, setRedditSize] = useState(() => loadFormatLook(loadDefaultFormat()).text.size)
  const [redditSavedMsg, setRedditSavedMsg] = useState('')
  const isReddit = format === 'reddit'
  const isSpeaker = format === 'speaker' || format === 'split2' || format === 'auto' || format === 'twitch'   // R150: Speaker follow / Podcast split fill the screen; text look like Reddit's, no background or logo
  const redditLook = isReddit || isSpeaker
  const [canvas, setCanvas] = useState(() => (loadDefaultFormat() === 'meme' ? loadDefaultCanvas() : (loadFormatLook(loadDefaultFormat()).canvas || loadDefaultCanvas())))     // R150 (default from Profile, R157, per format R168): the output size (canvas.js)
  const [twitchLayout, setTwitchLayout] = useState(() => (loadDefaultFormat() === 'twitch' ? loadFormatLook('twitch').saved.layout || '' : ''))   // R170: '' = the output size decides
  const canCanvas = format !== 'meme'     // Meme is always a full 9:16 picture; every other format takes any output size (R160)

  // Settings customizer states — seeded from the saved default background (if any),
  // so every new clip starts with the clipper's own preferred canvas.
  // The starting background is the chosen format's own default: Reddit's from its saved defaults, Meme's from
  // the saved default background.
  const startBg = id => loadFormatLook(id === 'reddit' ? 'reddit' : 'meme').bg
  const [bgType, setBgType] = useState(() => startBg(loadDefaultFormat()).type)
  const [bgCustomColor, setBgCustomColor] = useState(() => startBg(loadDefaultFormat()).color || '#111827')
  const [blurOpacity, setBlurOpacity] = useState(() => loadDefaultBg()?.blurOpacity ?? 0.5)
  // Which option is marked as default (shows the ★ badge); long-press to change.
  const [defaultBgType, setDefaultBgType] = useState(() => startBg(loadDefaultFormat()).type)
  const [defaultSavedMsg, setDefaultSavedMsg] = useState('')
  const longPressRef = useRef({ timer: null, fired: false })

  // Long-press handling on background options: hold ~½ second to save as default.
  const startBgLongPress = opt => {
    longPressRef.current.fired = false
    clearTimeout(longPressRef.current.timer)
    longPressRef.current.timer = setTimeout(() => {
      longPressRef.current.fired = true
      const payload = { type: opt.id }
      if (opt.id === 'custom') payload.color = bgCustomColor
      if (opt.id === 'blur') payload.blurOpacity = blurOpacity
      // Each format keeps its own default background: Reddit's is saved with its other defaults.
      if (isReddit) saveRedditDefaults({ bgType: opt.id, ...(opt.id === 'custom' ? { bgColor: bgCustomColor } : {}) })
      else saveDefaultBg(payload)
      setDefaultBgType(opt.id)
      setBgType(opt.id)
      setDefaultSavedMsg(`${opt.label} saved as your default ${formatById(format).name} background`)
      setTimeout(() => setDefaultSavedMsg(''), 2400)
      if (navigator.vibrate) navigator.vibrate(30) // small haptic tick on phones
    }, 550)
  }
  const cancelBgLongPress = () => clearTimeout(longPressRef.current.timer)
  // Switching format swaps in that format's own starting look; nothing from the other format carries over.
  const chooseFormat = id => {
    if (id === format) return
    setFormat(id)
    const look = loadFormatLook(id)
    if (id === 'twitch') setTwitchLayout(look.saved.layout || '')
    if (id !== 'meme') {
      setRedditStyle(look.text.style); setRedditAlign(look.text.align); setRedditSize(look.text.size)
      setCanvas(look.canvas || loadDefaultCanvas())
    } else {
      setTextAlign(look.text.align)
    }
    if (look.bg && (id === 'reddit' || id === 'meme')) {
      setBgType(look.bg.type); setDefaultBgType(look.bg.type); setBgCustomColor(look.bg.color || '#111827')
    }
    // a font saved for this format wins over the device's pinned default font
    setFontKey(look.saved.text?.font || defaultFontKey)
  }
  // Overlay text font, seeded from the saved default. Tap picks it for this
  // upload; holding ~1/2 second pins it as the default for every new clip.
  const [fontKey, setFontKey] = useState(() => loadFormatLook(loadDefaultFormat()).saved.text?.font || loadDefaultFont())
  const [defaultFontKey, setDefaultFontKey] = useState(loadDefaultFont)
  const [fontSavedMsg, setFontSavedMsg] = useState('')
  const fontLongPressRef = useRef({ timer: null, fired: false })

  const startFontLongPress = key => {
    fontLongPressRef.current.fired = false
    clearTimeout(fontLongPressRef.current.timer)
    fontLongPressRef.current.timer = setTimeout(() => {
      fontLongPressRef.current.fired = true
      try { localStorage.setItem(scopedKey(DEFAULT_FONT_KEY), key) } catch { /* storage full/blocked */ }
      setDefaultFontKey(key)
      setFontKey(key)
      setFontSavedMsg(`${OVERLAY_FONTS[key].label} saved as your default font`)
      setTimeout(() => setFontSavedMsg(''), 2400)
      if (navigator.vibrate) navigator.vibrate(30) // small haptic tick on phones
    }, 550)
  }
  const cancelFontLongPress = () => clearTimeout(fontLongPressRef.current.timer)

  const [overlayMode, setOverlayMode] = useState('generated')
  const [originalOverlay, setOriginalOverlay] = useState('')
  const [textAlign, setTextAlign] = useState(() => (loadDefaultFormat() === 'meme' ? loadFormatLook('meme').text.align : 'left'))

  // Bottom-center brand/name watermark, seeded from the saved default (if any).
  const [watermarkText, setWatermarkText] = useState(() => loadDefaultWatermark().text)
  const [watermarkColor, setWatermarkColor] = useState(() => loadDefaultWatermark().color)
  const [watermarkScale, setWatermarkScale] = useState(() => loadDefaultWatermark().scale)
  const [watermarkSavedMsg, setWatermarkSavedMsg] = useState('')
  const watermarkLongPressRef = useRef({ timer: null, fired: false })

  // Hold the save button ~½ second to make the current text/color/size this
  // device's permanent default watermark (still editable per-clip afterwards).
  const startWatermarkLongPress = () => {
    watermarkLongPressRef.current.fired = false
    clearTimeout(watermarkLongPressRef.current.timer)
    watermarkLongPressRef.current.timer = setTimeout(() => {
      watermarkLongPressRef.current.fired = true
      saveDefaultWatermark({ text: watermarkText.trim(), color: watermarkColor, scale: watermarkScale })
      setWatermarkSavedMsg(watermarkText.trim() ? 'Saved as your default watermark' : 'Default watermark cleared')
      setTimeout(() => setWatermarkSavedMsg(''), 2400)
      if (navigator.vibrate) navigator.vibrate(30)
    }, 550)
  }
  const cancelWatermarkLongPress = () => clearTimeout(watermarkLongPressRef.current.timer)

  // Brand logo. A logo picked here applies to THIS upload's clip (sent with the
  // upload and stored on the clip server-side). It only becomes the account's
  // default when the user holds "Hold to save as default" (or sets one in
  // Profile / holds in the editor).
  const logoInputRef = useRef(null)
  // The picked logo for this upload, already shrunk to a data URL.
  const [pickedLogo, setPickedLogo] = useState('')
  const [defaultLogo, setDefaultLogo] = useState(loadDefaultLogo)
  // Re-read once the account settings arrive from the server, in case this page
  // opened before they did (new device, or this browser lost its local copy).
  useEffect(() => {
    const refresh = () => setDefaultLogo(loadDefaultLogo())
    window.addEventListener(SETTINGS_SYNCED_EVENT, refresh)
    ensureAccountSettingsSynced().then(refresh)
    refreshDefaultLogoFromServer().then(refresh)
    return () => window.removeEventListener(SETTINGS_SYNCED_EVENT, refresh)
  }, [])
  // One-time cleanup of old per-clip caches that hold a full copy of the default logo
  // (from before it was cached as a sentinel) — frees the quota space they took up, so a
  // device that's already hit the limit recovers without the user clearing their browser
  // storage. Cheap and a no-op once migrated, so it's fine to run on every mount.
  useEffect(() => { collapseDuplicateDefaultLogoCaches() }, [])
  const [skipDefaultLogo, setSkipDefaultLogo] = useState(false)
  // Stays on screen (no auto-clear) until the logo changes, so a save is never
  // mistaken for nothing having happened.
  const [logoSavedMsg, setLogoSavedMsg] = useState('')
  const activeDefaultLogo = !pickedLogo && !skipDefaultLogo ? defaultLogo : ''
  const pickedIsDefault = Boolean(pickedLogo) && pickedLogo === defaultLogo

  const pickLogo = async file => {
    if (file.size > MAX_LOGO_FILE_BYTES) { setLogoSavedMsg('Logo is too large (max 2 MB)'); return }
    try {
      setPickedLogo(await shrinkLogoDataUrl(await readFileAsDataUrl(file)))
      setLogoSavedMsg('')
    } catch { setLogoSavedMsg('Could not read that image') }
  }

  // Hold ~½ second to also keep the picked logo as the permanent default.
  const logoLongPressRef = useRef({ timer: null })
  const startLogoLongPress = () => {
    clearTimeout(logoLongPressRef.current.timer)
    logoLongPressRef.current.timer = setTimeout(async () => {
      if (!pickedLogo) return
      if (navigator.vibrate) navigator.vibrate(30)
      setLogoSavedMsg('Saving…')
      const result = await saveDefaultLogo(pickedLogo)
      if (result.ok) {
        setDefaultLogo(pickedLogo)
        setLogoSavedMsg('Saved as your default logo ✓ — used on every new upload')
      } else {
        setLogoSavedMsg(result.error)
      }
    }, 550)
  }
  const cancelLogoLongPress = () => clearTimeout(logoLongPressRef.current.timer)
  const clearDefaultLogo = () => {
    clearDefaultLogoStorage()
    setDefaultLogo('')
  }

  // Second text overlay (caption2) — optional text positioned below video, above watermark.
  // Empty by default, like the text on screen: the AI writes the bottom text. A bottom text typed
  // here wins over the AI's for this upload. The saved default only holds the look.
  const [caption2Text, setCaption2Text] = useState('')
  const [caption2Align, setCaption2Align] = useState(() => loadDefaultCaption2().align)
  const [caption2AlignSet, setCaption2AlignSet] = useState(() => loadDefaultCaption2().alignSet)
  const [caption2Color, setCaption2Color] = useState(() => loadDefaultCaption2().color)
  const [caption2Style, setCaption2Style] = useState(() => loadDefaultCaption2().style)
  // The bottom text's own size: Profile's text size, unless chosen here or saved with the default.
  const [caption2FontSize, setCaption2FontSize] = useState(() => loadDefaultCaption2().fontSize)
  const [caption2FontSizeSet, setCaption2FontSizeSet] = useState(() => loadDefaultCaption2().fontSizeSet)
  const [caption2SavedMsg, setCaption2SavedMsg] = useState('')
  const caption2LongPressRef = useRef({ timer: null, fired: false })

  const startCaption2LongPress = () => {
    caption2LongPressRef.current.fired = false
    clearTimeout(caption2LongPressRef.current.timer)
    caption2LongPressRef.current.timer = setTimeout(() => {
      caption2LongPressRef.current.fired = true
      try {
        // Only the look is saved, never the words: like the text on screen, the bottom text is
        // the AI's for every clip unless the clipper types one for that upload.
        localStorage.setItem(scopedKey(DEFAULT_CAPTION2_KEY), JSON.stringify({
          align: caption2Align, ...(caption2AlignSet ? { alignSet: true } : {}), color: caption2Color, style: caption2Style,
          ...(caption2FontSizeSet ? { fontSize: caption2FontSize, fontSizeSet: true } : {}),
        }))
      } catch { /* storage full/blocked */ }
      setCaption2SavedMsg('Saved this look as your default for the bottom text')
      setTimeout(() => setCaption2SavedMsg(''), 2400)
      if (navigator.vibrate) navigator.vibrate(30)
    }, 550)
  }
  const cancelCaption2LongPress = () => clearTimeout(caption2LongPressRef.current.timer)

  // Auto overlay detection (OCR) state. ocrJobRef versions each detection run so a
  // stale result (from a replaced/removed file) can never fill the input late.
  // The free OCR result doesn't auto-fill the textarea — it's held here for the
  // "Automatic" fallback button — since the Gemini detection below auto-fills the
  // box directly and is more accurate (catches emoji OCR misses).
  const [ocrStatus, setOcrStatus] = useState('')
  const [detectedOriginalOverlay, setDetectedOriginalOverlay] = useState('')
  const ocrJobRef = useRef(0)
  const overlayValRef = useRef('')
  overlayValRef.current = originalOverlay

  // "Detect with AI" — auto-runs on every file select (see handleFileSelect) so the
  // most-accurate on-screen text is the default with no tap needed; the button below
  // stays available to manually re-trigger it. geminiDetectJobRef guards the same way
  // ocrJobRef does: a slow response from a since-replaced file can never land in the
  // textarea late.
  const [detectingWithAI, setDetectingWithAI] = useState(false)
  const [aiDetectError, setAiDetectError] = useState('')
  const geminiDetectJobRef = useRef(0)

  // "Shuffle" reword of whatever is currently in the overlay textarea.
  const [rewordingOverlay, setRewordingOverlay] = useState(false)
  const [rewordError, setRewordError] = useState('')
  // Whether a fresh clip should open with auto-captions on, per the user's Profile default.
  const [defaultCaptionsEnabled] = useState(loadDefaultCaptionsEnabled)
  const intensity = DEFAULT_INTENSITY

  // Color picker state
  const colorInputRef = useRef(null)
  const [showColorPicker, setShowColorPicker] = useState(false)
  const [pickerHue, setPickerHue] = useState(0)
  const colorPickerRef = useRef(null)

  // Preset color management
  const [savedPresets, setSavedPresets] = useState(loadBgColorPresets)
  const [presetName, setPresetName] = useState('')

  const savePreset = () => {
    if (!presetName.trim() || !bgCustomColor) return
    const newPreset = { name: presetName.trim(), color: bgCustomColor, id: Date.now() }
    const updated = [...savedPresets, newPreset]
    setSavedPresets(updated)
    saveBgColorPresets(updated)
    setPresetName('')
  }

  const deletePreset = (id) => {
    const updated = savedPresets.filter(p => p.id !== id)
    setSavedPresets(updated)
    saveBgColorPresets(updated)
  }

  // Color picker helpers
  const hexToHsv = (hex) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255
    const g = parseInt(hex.slice(3, 5), 16) / 255
    const b = parseInt(hex.slice(5, 7), 16) / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const v = max
    const s = max === 0 ? 0 : (max - min) / max
    let h = 0
    if (max !== min) {
      const d = max - min
      h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6
    }
    return { h: h * 360, s, v }
  }

  const hsvToHex = (h, s, v) => {
    h = h / 360
    const i = Math.floor(h * 6)
    const f = h * 6 - i
    const p = v * (1 - s)
    const q = v * (1 - f * s)
    const t = v * (1 - (1 - f) * s)
    let r, g, b
    switch (i % 6) {
      case 0: [r, g, b] = [v, t, p]; break
      case 1: [r, g, b] = [q, v, p]; break
      case 2: [r, g, b] = [p, v, t]; break
      case 3: [r, g, b] = [p, q, v]; break
      case 4: [r, g, b] = [t, p, v]; break
      default: [r, g, b] = [v, p, q]
    }
    const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, '0')
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`
  }

  // Set the color from a pointer position on the square (shared by click + drag).
  const applyColorFromPointer = (clientX, clientY) => {
    if (!colorPickerRef.current) return
    const rect = colorPickerRef.current.getBoundingClientRect()
    const x = (clientX - rect.left) / rect.width
    const y = (clientY - rect.top) / rect.height
    const s = Math.max(0, Math.min(1, x))
    const v = Math.max(0, Math.min(1, 1 - y))
    setBgCustomColor(hsvToHex(pickerHue, s, v))
  }

  // Press-and-drag on the square: update the color continuously while dragging so
  // the marker follows the finger/cursor to the exact color (no more blind clicking).
  const handleColorSquarePointerDown = (e) => {
    e.preventDefault()
    applyColorFromPointer(e.clientX, e.clientY)
    const move = ev => applyColorFromPointer(ev.clientX, ev.clientY)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ── WORKFLOW LOGIC ──

  const handleFileSelect = f => {
    // Purpose: Invoked when a file is checked or dropped. Caches file and opens settings page.
    if (!f) return
    // Reject over-limit files up front (the server caps uploads at 500MB) instead of
    // letting a phone upload for an hour and then fail.
    if (f.size > 500 * 1024 * 1024) {
      setError('This video is over 500MB. Trim or compress it first, then upload again.')
      return
    }
    setError('')
    setFile(f)
    setPhase('settings')
    autoDetectOverlay(f) // free fallback: OCR-detects text, held for the "Automatic" button
    // Gemini's exact-text detection fills the box by itself, unless switched off in Profile
    // (then the box stays empty and the AI writes new text on screen; the button still works).
    if (loadDefaultDetectTextEnabled()) detectOverlayTextWithAI(f)
  }

  // OCR now runs in a Web Worker (off the UI thread) and its engine/model are
  // self-hosted, so the old ≤4-core / ≤4GB gates (which excluded most budget
  // phones) are no longer needed — the 20s timeout below is the safety net for slow
  // devices. We still skip only genuinely huge files, where seeking/decoding frames
  // is the real cost.
  const shouldSkipAutoOcr = f => f.size > 300 * 1024 * 1024

  const autoDetectOverlay = async f => {
    // Purpose: OCR the selected video in the browser and hold the result for the
    // "Automatic" fallback button, in case the Gemini auto-detect (below) fails,
    // is slow, or the clipper prefers the free OCR reading instead.
    if (shouldSkipAutoOcr(f)) { setOcrStatus('none'); return }
    const jobId = ++ocrJobRef.current
    setOcrStatus('reading')
    setDetectedOriginalOverlay('')
    try {
      // Hard 20s ceiling — OCR must never hang the create flow on a slow device.
      const text = await Promise.race([
        detectOverlayTextFromVideo(f),
        new Promise((_, reject) => setTimeout(() => reject(new Error('ocr timeout')), 20000)),
      ])
      if (ocrJobRef.current !== jobId) return // a newer file was picked — drop this result
      if (text) {
        setDetectedOriginalOverlay(text)
        setOcrStatus('found')
      } else {
        // Ran fine but found no readable on-screen text — tell the user so the empty
        // field isn't mistaken for "still reading".
        setOcrStatus('none')
      }
      return
    } catch {
      // Failed/timed out (bad frame, slow device, blocked worker) — surface it so the
      // clipper knows to type the overlay manually instead of waiting on empty.
      if (ocrJobRef.current === jobId) setOcrStatus('none')
      return
    }
  }

  // "Automatic" opt-in: pastes the OCR-detected original on-screen text into the
  // overlay field and switches to original-overlay mode. Until clicked, the field
  // (and overlayMode) stay on Gemini-generated overlays by default.
  const applyDetectedOverlay = () => {
    if (!detectedOriginalOverlay.trim()) return
    setOriginalOverlay(detectedOriginalOverlay)
    setOverlayMode('original')
  }

  // Auto-runs on every file select (see handleFileSelect) and can also be manually
  // re-triggered from the button below. Reads the exact on-screen text (including
  // emoji, which the free OCR above can't), then immediately rewords it — the clipper
  // can't post the exact original text as-is, so a same-meaning reworded variant is
  // the default, not the raw detected text. Accepts an explicit file so it can run
  // immediately on selection, before the `file` state has committed.
  const detectOverlayTextWithAI = async (fileArg) => {
    const f = fileArg || file
    if (!f || detectingWithAI) return
    const jobId = ++geminiDetectJobRef.current
    setDetectingWithAI(true)
    setAiDetectError('')
    try {
      const frames = await captureFramesForGeminiDetect(f)
      const { data } = await api.post('/api/v2/repurpose/detect-overlay-text', { frames })
      if (geminiDetectJobRef.current !== jobId) return // a newer file was picked — drop this result
      const exactText = String(data?.text || '').trim()
      if (!exactText) {
        setAiDetectError('No on-screen text detected in this video.')
        return
      }
      try {
        const { data: rewordData } = await api.post('/api/v2/repurpose/reword-overlay', { text: exactText })
        if (geminiDetectJobRef.current !== jobId) return
        const reworded = String(rewordData?.text || '').trim()
        setOriginalOverlay(reworded || exactText)
        setOverlayMode('original')
      } catch (rewordErr) {
        if (geminiDetectJobRef.current !== jobId) return
        // Rewording failed — fall back to the exact detected text so the box isn't
        // left empty; the clipper can still tap the shuffle icon to retry rewording.
        setOriginalOverlay(exactText)
        setOverlayMode('original')
        const reason = rewordErr?.response?.data?.detail || rewordErr?.message || String(rewordErr)
        setAiDetectError(`Detected text but couldn't reword it: ${reason}`)
      }
    } catch (err) {
      // Surfaces the real error (not just a generic message) since this runs on
      // devices where checking the browser console isn't realistic — the exact
      // reason needs to be readable right here to diagnose a future failure.
      if (geminiDetectJobRef.current === jobId) {
        const reason = err?.response?.data?.detail || err?.message || String(err)
        setAiDetectError(`Could not detect text: ${reason}`)
      }
    } finally {
      if (geminiDetectJobRef.current === jobId) setDetectingWithAI(false)
    }
  }

  // "Shuffle": rewords whatever is CURRENTLY in the textarea (not re-read from
  // the video). Fills the box directly — no separate preview/apply step.
  const shuffleRewordOverlay = async () => {
    const current = originalOverlay.trim()
    if (!current || rewordingOverlay) return
    setRewordingOverlay(true)
    setRewordError('')
    try {
      const { data } = await api.post('/api/v2/repurpose/reword-overlay', { text: current })
      const reworded = String(data?.text || '').trim()
      if (reworded) {
        setOriginalOverlay(reworded)
        setOverlayMode('original')
      } else {
        setRewordError('Could not reword — try again.')
      }
    } catch (err) {
      // Same reasoning as detectOverlayTextWithAI's catch — surface the real
      // error since checking the browser console isn't realistic here.
      const reason = err?.response?.data?.detail || err?.message || String(err)
      setRewordError(`Could not reword: ${reason}`)
    } finally {
      setRewordingOverlay(false)
    }
  }

  const startProcessing = async () => {
    // Purpose: packages layout selections into a Multipart Form request and posts to the backend.
    // The job only exists on the server AFTER the whole video finishes uploading, so the UI
    // must keep the user on the page (with real progress) until the request returns.
    setError('')
    setSubmitting(true)
    setUploadPct(0)
    setUploadNote('')

    // The logo/captions/ratio defaults used below were seeded from localStorage
    // synchronously at mount, before the cross-device settings sync (which may
    // still be in flight on a fresh login/device) has had a chance to land, so
    // wait for it and re-read fresh.
    await ensureAccountSettingsSynced()
    const effectiveRatio = loadDefaultRatio()
    // For the local pre-seed below only; the backend decides from its own copy.
    const effectiveHasDefaultLogo = !pickedLogo && !skipDefaultLogo && Boolean(loadDefaultLogo())

    // Builds raw form parameters
    const fd = new FormData()
    fd.append('video', file)
    fd.append('background_type', bgType)
    fd.append('background_color', bgCustomColor)
    fd.append('blur_opacity', String(blurOpacity))
    // Always "Exact": the default ratio is applied afterwards on the cropped clip,
    // like the editor does (the server sets it on the clip from the account).
    fd.append('output_ratio', 'original')
    fd.append('intensity', intensity)
    // A logo picked for this upload is stored on the clip server-side, so it
    // shows on every device. Named overlay_logo, NOT logo: a "logo" file field
    // would be burned into the video pixels by the old pipeline path, under the
    // editable overlay. Otherwise the backend applies the account's saved
    // default (its own copy) unless "Skip this time" was pressed.
    if (pickedLogo) fd.append('overlay_logo', pickedLogo)
    fd.append('skip_default_logo', String(skipDefaultLogo))
    fd.append('overlay_mode', overlayMode)
    fd.append('original_overlay', originalOverlay.trim())
    fd.append('text_align', textAlign)
    fd.append('font_key', fontKey)
    fd.append('watermark_text', WATERMARK_ENABLED ? watermarkText.trim() : '')
    fd.append('watermark_color', watermarkColor)
    fd.append('watermark_size', String(watermarkScale))
    fd.append('variation', variation)
    fd.append('format', format)
    if (who.trim()) fd.append('who', who.trim())
    if (format === 'twitch' && twitchLayout) fd.append('twitch_layout', twitchLayout)
    if (canCanvas) fd.append('canvas', canvas)     // always sent (R168): the server fills the format's own default size only when none was chosen
    if (redditLook) {
      fd.append('reddit_text_style', redditStyle)
      fd.append('reddit_text_align', redditAlign)
      fd.append('reddit_text_size', String(redditSize))
    }
    // R153: the second (bottom) text exists only in the Meme format.
    if (format === 'meme') {
      fd.append('caption2_text', caption2Text.trim())
      fd.append('caption2_align', caption2Align)
      fd.append('caption2_color', caption2Color)
      fd.append('caption2_style', caption2Style)
      // Sent only when a size was chosen, so a clip otherwise follows Profile's text size.
      if (caption2FontSizeSet) fd.append('caption2_font_size', String(caption2FontSize))
    }

    // Slow/flaky mobile networks drop connections mid-upload; a failed upload never created
    // a job, so retrying is always safe. Weak devices on spotty connections may not survive a
    // full re-upload on the first couple of tries, so we allow more attempts with growing gaps
    // (exponential + jitter) between them — giving the connection real time to recover instead
    // of hammering it every couple seconds.
    const MAX_ATTEMPTS = 6
    const retryDelayMs = attempt => Math.min(20000, 1500 * 2 ** (attempt - 1)) + Math.random() * 1000
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let progressed = false
      try {
        setUploadPct(0) // reset so a retry never shows the previous attempt's stale percent
        const response = await api.post('/api/v2/repurpose', fd, {
          onUploadProgress: evt => {
            if (evt.total) {
              progressed = true
              setUploadPct(Math.min(99, Math.round((evt.loaded / evt.total) * 100)))
            }
          },
        })
        setUploadPct(100)
        // Same staleness risk as above, for captions — checked fresh
        // here rather than trusting whatever was true at mount.
        const effectiveCaptionsEnabled = loadDefaultCaptionsEnabled()
        preseedEditorLogo(response?.data?.job_id, effectiveHasDefaultLogo, effectiveCaptionsEnabled, effectiveRatio)
        // Projects.jsx scrolls to whatever project_id is saved under this key (left over
        // from a previous "back from editor" visit) as soon as it mounts. Left in place,
        // that stale target — not this brand-new upload — is where the page would jump
        // to, landing on some unrelated project instead of the one just submitted.
        try { sessionStorage.removeItem('rc_last_project') } catch { /* storage blocked */ }
        setPhase('queued') // Show success checkmarks — NOW it's safe to leave
        setTimeout(() => {
          // React Router doesn't reset scroll position on navigation. Without this, Projects
          // opens at whatever scrollY this (long, settings-heavy) page was left at, which can
          // land anywhere in the new list instead of at the top — where the just-submitted
          // job's progress card actually renders.
          window.scrollTo(0, 0)
          nav('/projects')
        }, 2800)
        return
      } catch (e) {
        const serverDetail = e?.response?.data?.detail || e?.response?.data?.error
        const isNetworkFailure = !e?.response // no HTTP response = connection-level problem
        if (isNetworkFailure && attempt < MAX_ATTEMPTS) {
          setUploadNote(`Connection dropped — retrying (attempt ${attempt + 1}/${MAX_ATTEMPTS})… re-sending your video, this can take a bit on a slow connection.`)
          await new Promise(r => setTimeout(r, retryDelayMs(attempt)))
          continue
        }
        // Honest error messages: a mid-upload drop is the user's network, not a dead backend.
        if (isNetworkFailure && progressed) {
          setError('Upload interrupted — your internet connection dropped. No clips were created. Check your connection and hit Generate again.')
        } else if (isNetworkFailure) {
          // Never got a single byte through. On the vast majority of devices the upload
          // works, so a total connection failure here is almost always the device itself —
          // most often an older phone that doesn't trust the server's security certificate.
          setError("Couldn't reach the server from this device. This usually means an older phone/browser that can't open a secure connection. Try updating the browser, using a newer device, or a different network.")
        } else {
          setError(serverDetail || e.message)
        }
        setSubmitting(false)
        setUploadPct(0)
        setUploadNote('')
        return
      }
    }
  }

  const reset = () => {
    // Restores original blank upload form state
    setPhase('input')
    setFile(null)
    setError('')
    setSubmitting(false)
    ocrJobRef.current++ // invalidate any in-flight overlay detection
    setOcrStatus('')
  }

  // ── INLINE ACCENT STYLINGS GENERATORS ──

  const darkCard = (extra = {}) => ({
    background: D.card,
    border: `1px solid ${D.cardBorder}`,
    borderRadius: D.radius,
    ...extra,
  })

  const sectionLabel = {
    fontSize: 10, fontWeight: 700, letterSpacing: '0.09em',
    textTransform: 'uppercase', color: D.textMuted, marginBottom: 12,
  }

  const optBtn = (active, extra = {}) => ({
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '10px 14px', borderRadius: 9, cursor: 'pointer',
    fontWeight: 600, fontSize: 13, transition: 'all 0.18s',
    border: active ? `1.5px solid ${D.accentBorder}` : `1px solid ${D.cardBorder}`,
    background: active ? D.accentGlow : D.card,
    color: active ? D.accent : D.textSoft,
    outline: 'none',
    ...extra,
  })

  const iconBtn = (active) => ({
    padding: 14, borderRadius: 8, cursor: 'pointer',
    textAlign: 'center', transition: 'all 0.18s',
    border: active ? `1.5px solid ${D.accentBorder}` : `1px solid ${D.cardBorder}`,
    background: active ? D.accentGlow : D.card,
    outline: 'none',
    minWidth: 0,
  })


  // ── VIEW A: QUEUED SUCCESS REDIRECT STATE (phase === 'queued') ──
  // - Purpose: Shows dynamic success checkmarks, instructions, and pulsing meters when upload successfully completes.

  if (phase === 'queued') return (
    <div className="dk-content anim-fade-up mobile-page mobile-tool-page mobile-queued-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '70vh' }}>
      <div style={{ ...darkCard({ padding: 52, textAlign: 'center', maxWidth: 520, width: '100%' }) }}>

        {/* Pulsing circular checkmark banner */}
        <div style={{
          width: 84, height: 84, borderRadius: '50%', margin: '0 auto 28px',
          background: 'rgba(45,212,191,0.12)', border: '1.5px solid rgba(45,212,191,0.32)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          animation: 'rp-pulse 2s ease-in-out infinite',
        }}>
          <span className="material-symbols-outlined" style={{ fontSize: 42, color: D.success, fontVariationSettings: "'FILL' 1" }}>check_circle</span>
        </div>

        <h2 style={{ margin: '0 0 10px', fontSize: 24, fontWeight: 800, color: D.text, letterSpacing: 0 }}>
          Clips are being generated
        </h2>
        <p style={{ margin: '0 0 8px', fontSize: 15, color: D.textSoft, lineHeight: 1.75 }}>
          Your video is processing in the background.<br />
          <strong style={{ color: D.text }}>You can safely leave — no need to wait!</strong>
        </p>
        <p style={{ margin: '0 0 28px', fontSize: 13, color: D.textMuted }}>
          Head to <strong style={{ color: D.textSoft }}>Projects</strong> — clips appear there when ready.
        </p>

        {/* Sliding rainbow progress loader bar */}
        <div style={{ height: 4, background: 'rgb(var(--fg-rgb) / 0.1)', borderRadius: 99, overflow: 'hidden', marginBottom: 28 }}>
          <div style={{
            height: '100%', width: '42%', borderRadius: 99,
            background: `linear-gradient(90deg, ${D.accent}, ${D.success})`,
            animation: 'rp-slide 1.8s ease-in-out infinite',
          }} />
        </div>

        <p style={{ margin: '0 0 24px', fontSize: 12, color: D.textMuted }}>Redirecting you to Projects…</p>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className="dk-action-btn" onClick={() => nav('/projects')}>
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>folder_open</span>
            Go to Projects Now
          </button>
          <button onClick={reset} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '8px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700,
            border: `1px solid ${D.cardBorder}`, background: D.card, color: D.textSoft,
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>add</span>
            Upload Another
          </button>
        </div>
      </div>

      {/* inductions animation keyframes */}
      <style>{`
        @keyframes rp-pulse {
          0%,100% { box-shadow: 0 0 0 0 rgba(45,212,191,.2); }
          50%      { box-shadow: 0 0 0 16px rgba(45,212,191,0); }
        }
        @keyframes rp-slide {
          0%   { transform: translateX(-130%); }
          100% { transform: translateX(320%); }
        }
      `}</style>
    </div>
  )


  // ── VIEW B: INITIAL UPLOAD / DRAG ZONE STATE (phase === 'input') ──
  // - Purpose: Shows files upload zone boxes, drag indicators, file format labels, and benefit highlight grids.

  if (phase === 'input') return (
    <div className="dk-content anim-fade-up mobile-page mobile-tool-page">
      <div className="proj-page mobile-tool-inner">

        {/* Section title */}
        <div className="proj-header mobile-page-hero">
          <div>
            <h1 className="proj-heading">Long to Short</h1>
            <p className="proj-subheading">Turn any video into viral short-form clips. Once the upload finishes, everything renders in the background.</p>
          </div>
        </div>

        {/* Error Alert Box */}
        {error && (
          <div style={{ padding: '11px 16px', borderRadius: 8, background: 'rgba(255,90,61,0.1)', border: '1px solid rgba(255,90,61,0.32)', color: D.accent, fontSize: 13, fontWeight: 600 }}>
            {error}
          </div>
        )}

        {/* Hidden input element (Accepts MP4, MOV, WEBM) */}
        <input
          ref={fileRef} type="file"
          accept="video/mp4,video/mov,video/webm,.mp4,.mov,.webm"
          style={{ display: 'none' }}
          onChange={e => handleFileSelect(e.target.files?.[0])}
        />

        {/* 
          DRAG-AND-DROP UPLOAD ZONE PANEL:
          - Trigger: Clicks open system file checkers.
          - Drag events: dragOver expands size, glows the border color (.accentBorder in index.css), and changes background to red glow.
          - Drop event: Reads the raw video stream file on drop and triggers layout phase.
        */}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={e => { e.preventDefault(); setDragOver(false); handleFileSelect(e.dataTransfer.files?.[0]) }}
          style={{
            width: '100%', minHeight: 260,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18,
            cursor: 'pointer', outline: 'none', border: 'none', borderRadius: 8,
            background: dragOver ? D.accentGlow : D.card,
            border: `2px dashed ${dragOver ? D.accentBorder : D.cardBorder}`,
            transition: 'all 0.22s',
            marginBottom: 20
          }}
        >
          {/* Cloud upload central circle icon */}
          <div style={{
            width: 70, height: 70, borderRadius: '50%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: dragOver ? D.accentGlow : 'rgba(32,26,20,0.04)',
            border: `1px solid ${dragOver ? D.accentBorder : D.cardBorder}`,
            transition: 'all 0.22s',
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: 34, color: dragOver ? D.accent : D.textSoft, fontVariationSettings: "'FILL' 1" }}>cloud_upload</span>
          </div>

          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 17, color: D.text, marginBottom: 6 }}>
              {dragOver ? 'Drop to upload' : 'Click or drag your video here'}
            </div>
            <div style={{ fontSize: 13, color: D.textMuted }}>MP4 · MOV · WEBM — Any file size</div>
          </div>

          {/* Glowing CTA Selection Button */}
          <span className="dk-action-btn" style={{ pointerEvents: 'none' }}>
            <span className="material-symbols-outlined" style={{ fontSize: 15 }}>upload_file</span>
            Select Video
          </span>
        </button>

        {/* Feature benefits list cards — 2 columns on desktop, stacked on phones
            (side-by-side at 390px squeezed text to 1-2 words per line) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          {/* Item 1: Background rendering description */}
          <div style={{ ...darkCard({ padding: '14px 18px' }), display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <div style={{
              width: 36, height: 36, borderRadius: 8, flexShrink: 0,
              background: 'rgba(45,212,191,0.12)', border: '1px solid rgba(45,212,191,0.28)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <span className="material-symbols-outlined" style={{ fontSize: 18, color: D.success, fontVariationSettings: "'FILL' 1" }}>cloud_done</span>
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, color: D.text, marginBottom: 3 }}>Background Processing</div>
              <div style={{ fontSize: 12, color: D.textSoft, lineHeight: 1.55 }}>Upload &amp; leave. Clips are generated while you do other things.</div>
            </div>
          </div>
          
          {/* Item 2: AI Hooks description */}
          <div style={{ ...darkCard({ padding: '14px 18px' }), display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <div style={{
              width: 36, height: 36, borderRadius: 8, flexShrink: 0,
              background: 'rgba(255,90,61,0.11)', border: '1px solid rgba(255,90,61,0.28)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <span className="material-symbols-outlined" style={{ fontSize: 18, color: D.accent, fontVariationSettings: "'FILL' 1" }}>auto_awesome</span>
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, color: D.text, marginBottom: 3 }}>AI-Powered Clips</div>
              <div style={{ fontSize: 12, color: D.textSoft, lineHeight: 1.55 }}>Gemini analyzes your video and generates 20 unique overlay hooks.</div>
            </div>
          </div>
        </div>

      </div>
    </div>
  )


  // ── VIEW C: SETTINGS CONFIGURATION CUSTOMIZER (phase === 'settings') ──
  // - Purpose: Customize layout and render variables. Shows file details, background builders, aspect toggles, intensity sliders.

  if (phase === 'settings') return (
    <div className="dk-content anim-fade-up mobile-page mobile-tool-page">
      <div className="proj-page mobile-tool-inner">

        {/* Settings header titles */}
        <div className="proj-header mobile-page-hero">
          <div>
            <h1 className="proj-heading">Configure Output</h1>
            <p className="proj-subheading">Choose your format, then hit Generate. Keep the app open while it uploads — after that, you can leave.</p>
          </div>
          {/* Change video back-button */}
          <button onClick={reset} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '8px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700,
            border: `1px solid ${D.cardBorder}`, background: D.card, color: D.textSoft, outline: 'none',
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>arrow_back</span>
            Change Video
          </button>
        </div>

        {/* Uploaded video preview: the actual clip you selected, in a playable box —
            so you can confirm it's the right video (not just read a file name). */}
        <div style={{ ...darkCard({ padding: 0 }), overflow: 'hidden', marginBottom: 10 }}>
          {fileUrl ? (
            /* 9:16 vertical frame — shows the exact mobile shape you'll get, with the
               video center-cropped to fill it (approximates the smart-crop output). */
            <div style={{
              position: 'relative', width: '100%', maxWidth: 300, margin: '0 auto',
              aspectRatio: '9 / 16', background: '#000',
            }}>
              <video
                src={fileUrl}
                controls
                playsInline
                preload="metadata"
                style={{
                  position: 'absolute', inset: 0, width: '100%', height: '100%',
                  display: 'block', background: '#000', objectFit: 'cover',
                }}
              />
            </div>
          ) : null}
          {/* File name + size caption under the player */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderTop: `1px solid ${D.cardBorder}` }}>
            <span className="material-symbols-outlined" style={{ fontSize: 18, color: D.success, fontVariationSettings: "'FILL' 1", flexShrink: 0 }}>check_circle</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: D.text, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file?.name}</span>
            <span style={{ fontSize: 12, color: D.textMuted, flexShrink: 0 }}>
              {file?.size ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : ''}
            </span>
          </div>
        </div>

        {/* Fire & forget safety alert box */}
        <div style={{
          ...darkCard({ padding: '10px 18px', borderColor: 'rgba(255,90,61,0.28)', background: 'rgba(255,90,61,0.08)' }),
          display: 'flex', alignItems: 'center', gap: 12,
          marginBottom: 20
        }}>
          <span className="material-symbols-outlined" style={{ fontSize: 17, color: D.accent, fontVariationSettings: "'FILL' 1", flexShrink: 0 }}>rocket_launch</span>
          <span style={{ fontSize: 13, color: D.textSoft }}>
            <strong style={{ color: D.text }}>Heads up:</strong> stay on this page until the upload finishes — then you can close the app. Clips appear in Projects when ready.
          </span>
        </div>

        {/* Error box */}
        {error && (
          <div style={{ padding: '11px 16px', borderRadius: 8, background: 'rgba(255,90,61,0.1)', border: '1px solid rgba(255,90,61,0.32)', color: D.accent, fontSize: 13, fontWeight: 600, marginBottom: 20 }}>
            {error}
          </div>
        )}

        {/* Main configuration panels block */}
        <div style={darkCard({ padding: 28 })}>

          {/* 0. FORMAT: each format has its own layout and edits (formats.js); Profile sets the default */}
          <div style={{ marginBottom: 28 }}>
            <div style={sectionLabel}>Format</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              {SELECTABLE_FORMATS.map(item => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={format === item.id}
                  onClick={() => chooseFormat(item.id)}
                  style={optBtn(format === item.id, { justifyContent: 'center', fontSize: 14 })}
                >
                  {item.name}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 12, color: D.textMuted, paddingTop: 8 }}>{formatById(format).hint}</div>
            {canCanvas ? (
              <div style={{ marginTop: 14 }}>
                <div style={sectionLabel}>Size</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {[['9:16', '9:16 Reels'], ['4:5', '4:5 Feed'], ['3:4', '3:4'], ['1:1', '1:1 Square'], ['16:9', '16:9 Wide']].map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={canvas === id} onClick={() => setCanvas(id)} style={optBtn(canvas === id, { justifyContent: 'center', fontSize: 13 })}>{label}</button>
                  ))}
                </div>
                {format === 'twitch' ? (
                  <div style={{ marginTop: 14 }}>
                    <div style={sectionLabel}>Layout</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {[['', 'Automatic'], ['stack', 'Stack'], ['side', 'Side by side'], ['circle', 'Circle'], ['rounded', 'Rounded box']].map(([id, label]) => (
                        <button key={id || 'auto'} type="button" aria-pressed={twitchLayout === id} onClick={() => setTwitchLayout(id)} style={optBtn(twitchLayout === id, { justifyContent: 'center', fontSize: 13 })}>{label}</button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 1. BACKGROUND SELECT BLOCK (the Speaker format fills the screen, so it has none) */}
          <div style={{ marginBottom: 28, display: isSpeaker ? 'none' : undefined }}>
            <div style={sectionLabel}>Canvas &amp; Background</div>
            
            {/* Background Style options loops */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', gap: 8 }}>
              {BG_OPTS.map(o => {
                const preview = o.id === 'custom' ? bgCustomColor : o.preview
                const isDefault = defaultBgType === o.id
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      // A completed long-press must not ALSO fire the tap action.
                      if (longPressRef.current.fired) { longPressRef.current.fired = false; return }
                      setBgType(o.id)
                    }}
                    onMouseDown={() => startBgLongPress(o)}
                    onMouseUp={cancelBgLongPress}
                    onMouseLeave={cancelBgLongPress}
                    onTouchStart={() => startBgLongPress(o)}
                    onTouchEnd={cancelBgLongPress}
                    onTouchMove={cancelBgLongPress}
                    onContextMenu={e => e.preventDefault()}
                    style={{ ...optBtn(bgType === o.id), position: 'relative' }}
                  >
                    {/* Small rounded preview box colored dynamically */}
                    <span style={{
                      width: 18, height: 18, borderRadius: 5, flexShrink: 0,
                      background: preview, border: `1px solid ${D.cardBorder}`, display: 'inline-block',
                    }} />
                    {o.label}
                    {/* ★ marks the saved default background */}
                    {isDefault ? (
                      <span style={{
                        position: 'absolute', top: -7, right: -7,
                        width: 18, height: 18, borderRadius: '50%',
                        background: D.accent, color: '#fff',
                        fontSize: 11, lineHeight: '18px', textAlign: 'center',
                        boxShadow: '0 1px 4px rgba(60,45,30,0.3)',
                      }}>★</span>
                    ) : null}
                  </button>
                )
              })}
            </div>

            {/* Long-press hint + save confirmation */}
            <div style={{ fontSize: 12, color: defaultSavedMsg ? D.success : D.textMuted, paddingTop: 8 }}>
              {defaultSavedMsg || 'Hold any option for a second to make it your default for every new clip.'}
            </div>

            {/* Custom color panel (Only visible when Custom background is checked).
                Tasteful in-app swatch circles + hex input — no native OS color dialog. */}
            {bgType === 'custom' && (
              <div style={{ marginTop: 12, padding: 14, borderRadius: 8, background: 'rgb(var(--fg-rgb) / 0.04)', border: `1px solid ${D.cardBorder}` }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: D.text, marginBottom: 10 }}>Canvas color</div>

                {/* Curated background-color circles */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                  {BACKGROUND_SWATCHES.map(sw => {
                    const active = bgCustomColor.toLowerCase() === sw.value.toLowerCase()
                    return (
                      <button
                        key={sw.value}
                        type="button"
                        title={sw.label}
                        aria-label={sw.label}
                        onClick={() => setBgCustomColor(sw.value)}
                        style={{
                          width: 34, height: 34, borderRadius: '50%', flexShrink: 0, cursor: 'pointer',
                          background: sw.value,
                          border: active ? `2px solid ${D.accent}` : `1px solid ${D.cardBorder}`,
                          boxShadow: active ? `0 0 0 3px ${D.accentGlow}` : 'none',
                          padding: 0,
                        }}
                      />
                    )
                  })}
                </div>

                {/* Color picker toggle button */}
                <button
                  type="button"
                  onClick={() => { setShowColorPicker(!showColorPicker); setPickerHue(hexToHsv(bgCustomColor).h) }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 12px',
                    marginBottom: 14, borderRadius: 8, background: 'rgb(var(--fg-rgb) / 0.04)', border: `1px solid ${D.cardBorder}`,
                    cursor: 'pointer', color: D.text, fontSize: 12, fontWeight: 600,
                  }}
                >
                  <div style={{ width: 28, height: 28, borderRadius: 6, background: bgCustomColor, border: `1px solid ${D.cardBorder}` }} />
                  <span style={{ flex: 1, textAlign: 'left' }}>Click to pick color</span>
                  <span style={{ fontSize: 14 }}>{showColorPicker ? '▼' : '▶'}</span>
                </button>

                {/* Custom color picker */}
                {showColorPicker && (
                  <div style={{ marginBottom: 14, padding: 12, borderRadius: 8, background: 'rgb(var(--fg-rgb) / 0.03)', border: `1px solid ${D.cardBorder}` }}>
                    {/* Color square */}
                    <div
                      ref={colorPickerRef}
                      onPointerDown={handleColorSquarePointerDown}
                      style={{
                        width: '100%', height: 200, marginBottom: 12, borderRadius: 6, cursor: 'crosshair',
                        // Layer order matters: the black fade must be the FIRST layer (painted on
                        // top) or the opaque white→hue layer hides it and the bottom looks white.
                        background: `linear-gradient(to top, black, transparent),
                                    linear-gradient(to right, white, hsl(${pickerHue}, 100%, 50%))`,
                        border: `1px solid ${D.cardBorder}`, position: 'relative',
                        touchAction: 'none', userSelect: 'none',
                      }}
                    >
                      {/* Draggable marker showing the exact selected color's position */}
                      {(() => {
                        const hsv = hexToHsv(bgCustomColor)
                        return (
                          <div style={{
                            position: 'absolute',
                            left: `${hsv.s * 100}%`,
                            top: `${(1 - hsv.v) * 100}%`,
                            width: 18, height: 18, marginLeft: -9, marginTop: -9,
                            borderRadius: '50%',
                            background: bgCustomColor,
                            border: '2px solid #fff',
                            boxShadow: '0 0 0 1px rgba(0,0,0,0.55), 0 1px 4px rgba(0,0,0,0.45)',
                            pointerEvents: 'none',
                          }} />
                        )
                      })()}
                    </div>

                    {/* Hue slider */}
                    <div style={{ marginBottom: 12 }}>
                      <input
                        type="range"
                        min="0"
                        max="360"
                        value={pickerHue}
                        onChange={e => setPickerHue(Number(e.target.value))}
                        style={{
                          width: '100%', height: 20, borderRadius: 10, cursor: 'pointer', padding: 0, margin: 0,
                          appearance: 'none', background: `linear-gradient(to right,
                            red, yellow, lime, cyan, blue, magenta, red)`,
                          WebkitAppearance: 'none',
                        }}
                      />
                      <style>{`
                        input[type=range]::-webkit-slider-thumb {
                          -webkit-appearance: none; appearance: none;
                          width: 18px; height: 18px; border-radius: 50%;
                          background: #fff; border: 3px solid var(--accent); cursor: pointer;
                          box-shadow: 0 1px 4px rgba(0,0,0,0.4);
                        }
                        input[type=range]::-moz-range-thumb {
                          width: 18px; height: 18px; border-radius: 50%;
                          background: #fff; border: 3px solid var(--accent); cursor: pointer;
                          box-shadow: 0 1px 4px rgba(0,0,0,0.4);
                        }
                      `}</style>
                    </div>

                    {/* Hex input */}
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <input
                        type="text"
                        value={bgCustomColor}
                        onChange={e => { if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) setBgCustomColor(e.target.value) }}
                        maxLength={7}
                        placeholder="#111827"
                        style={{ flex: 1, fontSize: 12, fontFamily: 'monospace', color: D.text, background: 'transparent', border: `1px solid ${D.cardBorder}`, borderRadius: 6, padding: '6px 8px', outline: 'none' }}
                      />
                      <span style={{ fontSize: 12, color: D.textMuted }}>Hex</span>
                    </div>
                  </div>
                )}

                {/* Save current color as preset */}
                <div style={{ display: 'flex', gap: 8, marginBottom: savedPresets.length > 0 ? 14 : 0 }}>
                  <input
                    type="text"
                    value={presetName}
                    onChange={e => setPresetName(e.target.value)}
                    onKeyPress={e => e.key === 'Enter' && savePreset()}
                    placeholder="Preset name..."
                    style={{ flex: 1, fontSize: 12, color: D.text, background: 'transparent', border: `1px solid ${D.cardBorder}`, borderRadius: 6, padding: '6px 8px', outline: 'none' }}
                  />
                  <button
                    type="button"
                    onClick={savePreset}
                    disabled={!presetName.trim()}
                    style={{
                      fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 6,
                      background: presetName.trim() ? D.accent : 'rgba(255,255,255,0.05)',
                      color: presetName.trim() ? '#000' : D.textMuted,
                      border: `1px solid ${D.cardBorder}`, cursor: presetName.trim() ? 'pointer' : 'default',
                      opacity: presetName.trim() ? 1 : 0.5,
                    }}
                  >
                    Save
                  </button>
                </div>

                {/* Show saved presets */}
                {savedPresets.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8 }}>Your saved presets</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {savedPresets.map(preset => (
                        <div
                          key={preset.id}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px',
                            borderRadius: 6, background: 'rgb(var(--fg-rgb) / 0.04)', border: `1px solid ${D.cardBorder}`,
                            fontSize: 11,
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => setBgCustomColor(preset.color)}
                            title={preset.color}
                            style={{
                              width: 18, height: 18, borderRadius: 4, flexShrink: 0, cursor: 'pointer',
                              background: preset.color, border: `1px solid ${D.cardBorder}`, padding: 0,
                            }}
                          />
                          <span style={{ color: D.text, maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis' }}>{preset.name}</span>
                          <button
                            type="button"
                            onClick={() => deletePreset(preset.id)}
                            style={{
                              fontSize: 10, fontWeight: 700, color: D.textMuted, background: 'none', border: 'none',
                              cursor: 'pointer', padding: '0 4px',
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Blurred strength range slider input (Only visible when Blur background is checked) */}
            {bgType === 'blur' && (
              <div style={{ marginTop: 12, padding: 14, borderRadius: 8, background: 'rgb(var(--fg-rgb) / 0.04)', border: `1px solid ${D.cardBorder}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: D.textMuted, marginBottom: 8 }}>
                  <span>Blur strength</span>
                  <span style={{ color: D.accent }}>{Math.round(blurOpacity * 100)}%</span>
                </div>
                {/* Slider input adjusts blur opacity between 15% and 100% */}
                <input 
                  type="range" 
                  min="0.15" 
                  max="1" 
                  step="0.05" 
                  value={blurOpacity}
                  onChange={e => setBlurOpacity(Number(e.target.value))}
                  style={{ width: '100%', accentColor: D.accent }} 
                />
              </div>
            )}
          </div>

          {/* WHO IS IN THE VIDEO (R161): names the AI may use in the text on screen; nothing is worked out from anyone's face */}
          <div style={{ marginBottom: 20 }}>
            <div style={sectionLabel}>
              Who is in this video
              <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6 }}>(optional)</span>
            </div>
            <input
              type="text"
              value={who}
              onChange={event => setWho(event.target.value.slice(0, 200))}
              placeholder="Example: IShowSpeed and Kai Cenat"
              aria-label="Who is in this video"
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: `1px solid ${D.cardBorder}`, background: D.card, color: D.text, fontSize: 14 }}
            />
            <div style={{ fontSize: 12, color: D.textMuted, marginTop: 6 }}>The text on screen can name these people. The AI never works out who someone is from how they look, so tell it here.</div>
          </div>

          {/* 2. OVERLAY TEXT */}
          <div style={{ marginBottom: 28 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
              <div style={{ ...sectionLabel, marginBottom: 0 }}>
                Custom Overlay Text
                <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6 }}>(optional)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {/* Fallback: pastes the free OCR-detected text instead, in case the auto-run
                    Gemini detection (button to the right) missed or misread the video. */}
                <button
                  type="button"
                  onClick={applyDetectedOverlay}
                  disabled={!detectedOriginalOverlay.trim()}
                  title={detectedOriginalOverlay.trim() ? 'Use the original on-screen text detected from your video' : 'No on-screen text detected yet'}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, flex: '0 0 auto',
                    fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
                    border: `1px solid ${detectedOriginalOverlay.trim() ? D.accent : D.cardBorder}`,
                    background: 'transparent',
                    color: detectedOriginalOverlay.trim() ? D.accent : D.textMuted,
                    cursor: detectedOriginalOverlay.trim() ? 'pointer' : 'not-allowed',
                    opacity: detectedOriginalOverlay.trim() ? 1 : 0.5,
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 14 }}>auto_awesome</span>
                  Automatic
                </button>

                {/* Runs automatically on file select (default); tap to manually re-trigger.
                    Asks Gemini to read the exact on-screen text (including emoji, which the
                    free OCR above can't), then rewords it into a usable, similar-meaning variant. */}
                <button
                  type="button"
                  onClick={() => detectOverlayTextWithAI()}
                  disabled={!file || detectingWithAI}
                  title="AI-detect your video's on-screen text and reword it as a usable variant"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, flex: '0 0 auto',
                    fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
                    border: `1px solid ${!file || detectingWithAI ? D.cardBorder : D.accent}`,
                    background: 'transparent',
                    color: !file || detectingWithAI ? D.textMuted : D.accent,
                    cursor: !file || detectingWithAI ? 'not-allowed' : 'pointer',
                    opacity: !file ? 0.5 : 1,
                  }}
                >
                  <span className={`material-symbols-outlined${detectingWithAI ? ' anim-spin' : ''}`} style={{ fontSize: 14 }}>
                    {detectingWithAI ? 'progress_activity' : 'search'}
                  </span>
                  {detectingWithAI ? 'Detecting…' : 'Detect with AI'}
                </button>
              </div>
            </div>
            {aiDetectError && (
              <div style={{ fontSize: 11, color: D.accent, marginTop: -6, marginBottom: 8 }}>{aiDetectError}</div>
            )}
            <div style={{ position: 'relative' }}>
              <textarea
                rows={2}
                value={originalOverlay}
                onChange={e => {
                  setOriginalOverlay(e.target.value)
                  setOverlayMode(e.target.value.trim() ? 'original' : 'generated')
                }}
                placeholder="Leave blank for AI-generated overlays (recommended)"
                style={{
                  width: '100%', boxSizing: 'border-box', resize: 'none',
                  background: D.card, border: `1px solid ${D.cardBorder}`, borderRadius: 8,
                  color: D.text, fontSize: 13, padding: '10px 40px 10px 12px', outline: 'none',
                  fontFamily: 'inherit', lineHeight: 1.5,
                }}
              />
              {originalOverlay.trim() && (
                <button
                  type="button"
                  onClick={shuffleRewordOverlay}
                  disabled={rewordingOverlay}
                  title="Reword this text — same meaning, different phrasing"
                  style={{
                    position: 'absolute', top: 6, right: 6,
                    width: 26, height: 26, borderRadius: '50%',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: `1px solid ${D.cardBorder}`, background: D.card,
                    color: rewordingOverlay ? D.textMuted : D.accent,
                    cursor: rewordingOverlay ? 'not-allowed' : 'pointer',
                  }}
                >
                  <span className={`material-symbols-outlined${rewordingOverlay ? ' anim-spin' : ''}`} style={{ fontSize: 15 }}>
                    {rewordingOverlay ? 'progress_activity' : 'refresh'}
                  </span>
                </button>
              )}
            </div>
            {rewordError && (
              <div style={{ fontSize: 11, color: D.accent, marginTop: 4 }}>{rewordError}</div>
            )}
            <div style={{ fontSize: 12, color: D.textMuted, paddingTop: 6, marginBottom: 14 }}>
              {ocrStatus === 'reading' && !originalOverlay.trim()
                ? 'Reading on-screen text from your video…'
                : originalOverlay.trim()
                  ? 'Your text will be applied to the video. AI overlays are also available in the editor.'
                  : ocrStatus === 'found'
                    ? 'Original on-screen text detected — tap "Automatic" above to use it, or leave blank for the AI-generated overlay.'
                    : ocrStatus === 'none'
                      ? "Couldn't read on-screen text automatically — type your overlay above if your video has one, or leave blank for AI overlays."
                      : 'AI will pick the most relatable hook from the generated overlays as default.'}
            </div>

            {/* Overlay text alignment — applies to the generated clip; can still be changed later in the editor.
                Reddit has its own alignment (Reddit text look below). */}
            {!redditLook ? (<>
            <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Text Alignment
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {[
                { id: 'left', icon: 'format_align_left' },
                { id: 'center', icon: 'format_align_center' },
                { id: 'right', icon: 'format_align_right' },
              ].map(o => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setTextAlign(o.id)}
                  style={iconBtn(textAlign === o.id)}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 20, color: textAlign === o.id ? D.accent : D.textSoft }}>{o.icon}</span>
                </button>
              ))}
            </div>
            </>) : null}

            {/* Overlay text font — carries into the generated clip and can still be
                changed per-clip in the editor. Each option renders in its own face
                so the difference is visible before committing to it. */}
            <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, margin: '18px 0 8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Text Font
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', gap: 8 }}>
              {Object.entries(OVERLAY_FONTS).map(([key, font]) => {
                const isDefault = defaultFontKey === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      // A completed long-press must not ALSO fire the tap action.
                      if (fontLongPressRef.current.fired) { fontLongPressRef.current.fired = false; return }
                      setFontKey(key)
                    }}
                    onMouseDown={() => startFontLongPress(key)}
                    onMouseUp={cancelFontLongPress}
                    onMouseLeave={cancelFontLongPress}
                    onTouchStart={() => startFontLongPress(key)}
                    onTouchEnd={cancelFontLongPress}
                    onTouchMove={cancelFontLongPress}
                    onContextMenu={e => e.preventDefault()}
                    style={{
                      ...optBtn(fontKey === key),
                      position: 'relative',
                      justifyContent: 'center',
                      fontFamily: font.family + ', ' + OVERLAY_FONT_FALLBACKS,
                      fontWeight: font.weight,
                      fontSize: 16,
                    }}
                  >
                    {font.label}
                    {/* * marks the saved default font */}
                    {isDefault ? (
                      <span style={{
                        position: 'absolute', top: -7, right: -7,
                        width: 18, height: 18, borderRadius: '50%',
                        background: D.accent, color: '#fff',
                        fontSize: 11, lineHeight: '18px', textAlign: 'center',
                        boxShadow: '0 1px 4px rgba(60,45,30,0.3)',
                      }}>★</span>
                    ) : null}
                  </button>
                )
              })}
            </div>

            {/* Long-press hint + save confirmation */}
            <div style={{ fontSize: 12, color: fontSavedMsg ? D.success : D.textMuted, paddingTop: 8 }}>
              {fontSavedMsg || 'Hold a font for a second to make it your default for every new clip.'}
            </div>
          </div>

          {/* 2a. REDDIT TEXT LOOK: style, alignment and size of the Reddit format's text on screen */}
          {redditLook ? (
          <div style={{ marginBottom: 28 }}>
            <div style={sectionLabel}>{formatById(format).name} text look</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              {[['floating', 'Floating'], ['plain', 'Plain'], ['box', 'Box']].map(([id, label]) => (
                <button key={id} type="button" aria-pressed={redditStyle === id} onClick={() => setRedditStyle(id)} style={optBtn(redditStyle === id, { padding: '8px 16px' })}>{label}</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              {[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([id, label]) => (
                <button key={id} type="button" aria-pressed={redditAlign === id} onClick={() => setRedditAlign(id)} style={optBtn(redditAlign === id, { padding: '8px 16px' })}>{label}</button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: D.textMuted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Size</span>
              <input type="range" min="10" max="29" value={redditSize} onChange={e => setRedditSize(Number(e.target.value))} style={{ flex: 1 }} />
              <span style={{ fontSize: 13, color: D.accent, minWidth: 36 }}>{redditSize}px</span>
            </div>
            <button
              type="button"
              onClick={() => { saveRedditDefaults({ textStyle: redditStyle, textAlign: redditAlign, textSize: redditSize }); setRedditSavedMsg('Saved as your Reddit text default'); setTimeout(() => setRedditSavedMsg(''), 2400) }}
              style={{ fontSize: 12, fontWeight: 700, color: D.textMuted, background: 'none', border: `1px solid ${D.cardBorder}`, borderRadius: 6, padding: '6px 10px', cursor: 'pointer' }}
            >
              Save as my Reddit text default
            </button>
            <div style={{ fontSize: 12, color: redditSavedMsg ? D.success : D.textMuted, paddingTop: 8 }}>
              {redditSavedMsg || 'On a white background, Plain text is black and Box is a black box with white text. On Blur, Box is a solid white box with black text.'}
            </div>
          </div>
          ) : null}

          {/* 2b. WATERMARK / BRAND NAME — hidden while WATERMARK_ENABLED is off (lib/client.js) */}
          {WATERMARK_ENABLED ? (
          <div style={{ marginBottom: 28 }}>
            <div style={sectionLabel}>
              Watermark / Brand Name
              <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6 }}>(optional)</span>
            </div>
            <input
              type="text"
              maxLength={60}
              value={watermarkText}
              onChange={e => setWatermarkText(e.target.value)}
              placeholder="e.g. your @handle — shown small at the bottom of the video"
              style={{
                width: '100%', boxSizing: 'border-box',
                background: D.card, border: `1px solid ${D.cardBorder}`, borderRadius: 8,
                color: D.text, fontSize: 13, padding: '10px 12px', outline: 'none',
                fontFamily: 'inherit',
              }}
            />

            {/* Color + size controls — default color is white. */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12 }}>
              {WATERMARK_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setWatermarkColor(c)}
                  aria-label={c}
                  title={c}
                  style={{
                    width: 24, height: 24, borderRadius: '50%', background: c, cursor: 'pointer',
                    border: watermarkColor.toLowerCase() === c ? `2px solid ${D.accent}` : `1px solid ${D.cardBorder}`,
                    boxShadow: watermarkColor.toLowerCase() === c ? `0 0 0 2px ${D.accentGlow}` : 'none',
                  }}
                />
              ))}
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 4 }}>
                <span style={{
                  width: 20, height: 20, borderRadius: '50%', display: 'inline-block',
                  background: watermarkColor, border: `1px solid ${D.cardBorder}`,
                }} />
                <input
                  type="text"
                  value={watermarkColor}
                  maxLength={7}
                  onChange={e => { if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) setWatermarkColor(e.target.value) }}
                  style={{
                    width: 68, background: D.card, border: `1px solid ${D.cardBorder}`, borderRadius: 6,
                    color: D.text, fontSize: 12, padding: '4px 6px', outline: 'none', fontFamily: 'inherit',
                  }}
                />
              </label>
            </div>

            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: D.textMuted, marginBottom: 6 }}>
                <span>Size</span>
                <span style={{ color: D.accent }}>{Math.round(watermarkScale * 100)}%</span>
              </div>
              <input
                type="range"
                min="0.7"
                max="1.6"
                step="0.05"
                value={watermarkScale}
                onChange={e => setWatermarkScale(Number(e.target.value))}
                style={{ width: '100%', accentColor: D.accent }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
              <button
                type="button"
                onClick={() => {
                  if (watermarkLongPressRef.current.fired) { watermarkLongPressRef.current.fired = false; return }
                }}
                onMouseDown={startWatermarkLongPress}
                onMouseUp={cancelWatermarkLongPress}
                onMouseLeave={cancelWatermarkLongPress}
                onTouchStart={startWatermarkLongPress}
                onTouchEnd={cancelWatermarkLongPress}
                onTouchMove={cancelWatermarkLongPress}
                onContextMenu={e => e.preventDefault()}
                style={{
                  fontSize: 12, fontWeight: 700, color: D.textMuted,
                  background: 'none', border: `1px solid ${D.cardBorder}`, borderRadius: 6,
                  padding: '6px 10px', cursor: 'pointer',
                }}
              >
                Hold to save as default
              </button>
              <span style={{ fontSize: 12, color: watermarkSavedMsg ? D.success : D.textMuted }}>
                {watermarkSavedMsg || 'Applied permanently to the video; still editable per-clip in the editor.'}
              </span>
            </div>
          </div>
          ) : null}

          {/* 2b-2. BRAND LOGO IMAGE (Meme only: the Reddit format has no logo) */}
          {!redditLook ? (<>
          <div style={{ marginBottom: 28 }}>
            <div style={sectionLabel}>
              Logo
              <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6 }}>(optional)</span>
            </div>

            <input
              ref={logoInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = '' // lets picking the same file again re-fire onChange
                if (file) pickLogo(file)
              }}
            />

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                style={{
                  fontSize: 12, fontWeight: 700, color: D.textMuted,
                  background: 'none', border: `1px solid ${D.cardBorder}`, borderRadius: 6,
                  padding: '8px 12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>upload</span>
                {pickedLogo ? 'Replace logo' : 'Upload logo'}
              </button>

              {pickedLogo ? (
                <>
                  <img
                    src={pickedLogo}
                    alt="Logo for this upload"
                    style={{ width: 40, height: 40, objectFit: 'contain', border: `1px solid ${D.cardBorder}`, borderRadius: 6, background: '#fff' }}
                  />
                  <span style={{ fontSize: 12, color: D.textMuted }}>Used on this upload.</span>
                  <button
                    type="button"
                    onClick={() => { setPickedLogo(''); setLogoSavedMsg('') }}
                    style={{ fontSize: 12, fontWeight: 700, color: D.accent, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                  >
                    Remove
                  </button>
                </>
              ) : activeDefaultLogo ? (
                <>
                  <img
                    src={activeDefaultLogo}
                    alt="Default logo"
                    style={{ width: 40, height: 40, objectFit: 'contain', border: `1px solid ${D.cardBorder}`, borderRadius: 6, background: '#fff' }}
                  />
                  <span style={{ fontSize: 12, color: D.textMuted }}>Your default logo — used on this upload.</span>
                  <button type="button" onClick={() => setSkipDefaultLogo(true)} style={{ fontSize: 12, fontWeight: 700, color: D.accent, background: 'none', border: 'none', cursor: 'pointer', padding: 0, }}>
                    Skip this time
                  </button>
                  <button type="button" onClick={clearDefaultLogo} style={{ fontSize: 12, fontWeight: 700, color: D.accent, background: 'none', border: 'none', cursor: 'pointer', padding: 0, }}>
                    Remove default
                  </button>
                </>
              ) : defaultLogo ? (
                <>
                  <span style={{ fontSize: 12, color: D.textMuted }}>Default logo skipped for this upload.</span>
                  <button type="button" onClick={() => setSkipDefaultLogo(false)} style={{ fontSize: 12, fontWeight: 700, color: D.accent, background: 'none', border: 'none', cursor: 'pointer', padding: 0, }}>
                    Use default logo
                  </button>
                </>
              ) : (
                <span style={{ fontSize: 12, color: D.textMuted }}>Sits above the overlay text by default — drag it in the editor to adjust.</span>
              )}
            </div>

            {pickedLogo ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                {pickedIsDefault ? (
                  <span style={{ fontSize: 12, fontWeight: 700, color: D.success }}>✓ This is your default logo</span>
                ) : (
                  <button
                    type="button"
                    onMouseDown={startLogoLongPress}
                    onMouseUp={cancelLogoLongPress}
                    onMouseLeave={cancelLogoLongPress}
                    onTouchStart={startLogoLongPress}
                    onTouchEnd={cancelLogoLongPress}
                    onTouchMove={cancelLogoLongPress}
                    onContextMenu={e => e.preventDefault()}
                    style={{
                      fontSize: 12, fontWeight: 700, color: D.textMuted,
                      background: 'none', border: `1px solid ${D.cardBorder}`, borderRadius: 6,
                      padding: '6px 10px', cursor: 'pointer',
                    }}
                  >
                    Hold to save as default
                  </button>
                )}
              </div>
            ) : null}

            {logoSavedMsg ? (
              <div style={{ fontSize: 12, marginTop: 8, color: logoSavedMsg === 'Saving…' ? D.textMuted : logoSavedMsg.startsWith('Saved') ? D.success : 'var(--danger, #ff5a5a)' }}>
                {logoSavedMsg}
              </div>
            ) : null}
          </div>

          </>) : null}

          {/* 2c. SECOND TEXT OVERLAY / CAPTION 2 (R153: Meme only) */}
          {format === 'meme' ? (<div style={{ marginBottom: 28 }}>
            <div style={sectionLabel}>
              Second Text / Caption
              <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6 }}>(optional)</span>
            </div>
            <textarea
              value={caption2Text}
              onChange={e => setCaption2Text(e.target.value)}
              maxLength={200}
              rows={2}
              placeholder="Optional second text overlay — positioned below video, above watermark"
              style={{
                width: '100%', boxSizing: 'border-box',
                background: D.card, border: `1px solid ${D.cardBorder}`, borderRadius: 8,
                color: D.text, fontSize: 13, padding: '10px 12px', outline: 'none',
                fontFamily: 'inherit', lineHeight: 1.5, resize: 'none', minHeight: 52,
              }}
            />

            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Bottom text size (your text or the AI's)
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="range"
                  min="14"
                  max="40"
                  value={caption2FontSize}
                  onChange={e => { setCaption2FontSize(Number(e.target.value)); setCaption2FontSizeSet(true) }}
                  style={{ flex: 1, accentColor: D.accent }}
                />
                <span style={{ fontSize: 12, color: D.accent, fontWeight: 700, minWidth: 30 }}>{caption2FontSize}px</span>
              </div>
            </div>

            {caption2Text.trim() && (
              <>
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Alignment
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {[
                      { id: 'left', icon: 'format_align_left' },
                      { id: 'center', icon: 'format_align_center' },
                      { id: 'right', icon: 'format_align_right' },
                    ].map(o => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => { setCaption2Align(o.id); setCaption2AlignSet(true) }}
                        style={iconBtn(caption2Align === o.id)}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 20, color: caption2Align === o.id ? D.accent : D.textSoft }}>{o.icon}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Color
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {CAPTION2_COLORS.map(c => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCaption2Color(c)}
                        aria-label={c}
                        title={c}
                        style={{
                          width: 24, height: 24, borderRadius: '50%', background: c, cursor: 'pointer',
                          border: caption2Color.toLowerCase() === c ? `2px solid ${D.accent}` : `1px solid ${D.cardBorder}`,
                          boxShadow: caption2Color.toLowerCase() === c ? `0 0 0 2px ${D.accentGlow}` : 'none',
                        }}
                      />
                    ))}
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 4 }}>
                      <span style={{
                        width: 20, height: 20, borderRadius: '50%', display: 'inline-block',
                        background: caption2Color, border: `1px solid ${D.cardBorder}`,
                      }} />
                      <input
                        type="text"
                        value={caption2Color}
                        maxLength={7}
                        onChange={e => { if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) setCaption2Color(e.target.value) }}
                        style={{
                          width: 68, background: D.card, border: `1px solid ${D.cardBorder}`, borderRadius: 6,
                          color: D.text, fontSize: 12, padding: '4px 6px', outline: 'none', fontFamily: 'inherit',
                        }}
                      />
                    </label>
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Style
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {['plain', 'box'].map(s => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setCaption2Style(s)}
                        style={{
                          flex: 1, padding: '8px 12px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer',
                          border: `1px solid ${caption2Style === s ? D.accentBorder : D.cardBorder}`,
                          background: caption2Style === s ? D.accent : D.card,
                          color: caption2Style === s ? '#0a0a0f' : D.text, transition: 'all 0.2s',
                        }}
                      >
                        {s.charAt(0).toUpperCase() + s.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14 }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (caption2LongPressRef.current.fired) { caption2LongPressRef.current.fired = false; return }
                    }}
                    onMouseDown={startCaption2LongPress}
                    onMouseUp={cancelCaption2LongPress}
                    onMouseLeave={cancelCaption2LongPress}
                    onTouchStart={startCaption2LongPress}
                    onTouchEnd={cancelCaption2LongPress}
                    onTouchMove={cancelCaption2LongPress}
                    onContextMenu={e => e.preventDefault()}
                    style={{
                      fontSize: 12, fontWeight: 700, color: D.textMuted,
                      background: 'none', border: `1px solid ${D.cardBorder}`, borderRadius: 6,
                      padding: '6px 10px', cursor: 'pointer',
                    }}
                  >
                    Hold to save this look as default
                  </button>
                  <span style={{ fontSize: 12, color: caption2SavedMsg ? D.success : D.textMuted }}>
                    {caption2SavedMsg || 'Saves alignment, colour, style and size, not the words.'}
                  </span>
                </div>
              </>
            )}
          </div>) : null}


          {/* Edit variation: small changes to the downloaded file, picked per upload (Profile has the default) */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: D.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Edit variation
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {VARIATION_LEVELS.map(level => (
                <button
                  key={level.id}
                  type="button"
                  aria-pressed={variation === level.id}
                  onClick={() => setVariation(level.id)}
                  style={{
                    background: variation === level.id ? D.accent : 'transparent',
                    color: variation === level.id ? '#0a0a0f' : D.text,
                    border: `1px solid ${variation === level.id ? D.accentBorder : D.cardBorder}`,
                    borderRadius: 8, padding: '7px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer',
                  }}
                >
                  {level.label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 12, color: D.textMuted, marginTop: 6 }}>
              {(VARIATION_LEVELS.find(level => level.id === variation) || VARIATION_LEVELS[1]).hint} Applied on the download; changeable later in the editor.
            </div>
          </div>

          {/* 3. PRIMARY GENERATE CLIPS SUBMIT BUTTON */}
          <button
            type="button"
            onClick={startProcessing}
            disabled={submitting}
            style={{
              width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: '15px 24px', borderRadius: 8, cursor: submitting ? 'not-allowed' : 'pointer',
              fontSize: 15, fontWeight: 800, letterSpacing: 0,
              border: `1px solid ${D.accentBorder}`,
              background: submitting ? 'rgba(255,90,61,0.12)' : D.accent,
              color: '#0a0a0f',
              boxShadow: 'none',
              opacity: submitting ? 0.75 : 1,
              transition: 'all 0.2s',
              outline: 'none',
            }}
          >
            {submitting ? (
              <><span className="material-symbols-outlined anim-spin" style={{ fontSize: 20 }}>progress_activity</span> Uploading {uploadPct}% — keep the app open</>
            ) : (
              <><span className="material-symbols-outlined" style={{ fontSize: 20 }}>rocket_launch</span> Generate Clips →</>
            )}
          </button>

          {/* Live upload progress bar + retry note — visible only while uploading */}
          {submitting ? (
            <div style={{ marginTop: 12 }}>
              <div style={{ height: 6, borderRadius: 99, background: 'rgb(var(--fg-rgb) / 0.1)', overflow: 'hidden' }}>
                <div style={{
                  height: '100%', width: `${uploadPct}%`, borderRadius: 99,
                  background: `linear-gradient(90deg, ${D.accent}, ${D.success})`,
                  transition: 'width 0.3s ease',
                }} />
              </div>
              <div style={{ fontSize: 12, color: uploadNote ? D.accent : D.textMuted, paddingTop: 6, textAlign: 'center' }}>
                {uploadNote || 'Stay on this page until the upload finishes — then clips render on the server even if you leave.'}
              </div>
            </div>
          ) : null}
        </div>

      </div>
    </div>
  )

  return null
}
