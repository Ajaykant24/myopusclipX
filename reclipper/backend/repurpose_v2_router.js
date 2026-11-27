const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const express = require('express')
const { assembleCaption, stripHashtags } = require('./caption_credit')
const multer = require('multer')
const {
  RATIO_DIMS,
  composeCanvas,
  probeVideo,
  detectAndCrop,
  renderOverlayText,
  renderWatermarkText,
  applyLogo,
  normalizeHexColor,
  freshenVideo,
} = require('./repurpose_v2_pipeline')
const { runGeminiPipeline, detectOverlayTextGemini, rewordOverlayText, pickRedWords, shuffleClipCaption, autoEditJsonCall } = require('./repurpose_v2_ai')
const autoedit = require('./autoedit')
const twitchLayout = require('./twitch_layout')
const { applyFormatDefaults } = require('./format_defaults')
const { generateThumbnail } = require('./video_processor')
const { FALLBACK_SOUND_EFFECTS, sanitizeSoundEffects } = require('./sfx')
const { DEFAULT_TIP_EMOJI, MOOD_TIP_EMOJI } = require('./overlay_prompt')

// Must match DEFAULT_LOGO_SENTINEL in frontend/lib/client.js — the two can't
// share a module (Node backend vs. React frontend), so this is duplicated by
// hand. Marks a clip's editor_payload.logo as "resolve to whatever the
// account's saved default logo currently is" rather than a literal image, so
// pickFresherEdits/resolveLogoValue (frontend, unchanged) can tell the two
// apart the same way whether the sentinel came from this or a local cache.
const DEFAULT_LOGO_SENTINEL = '__rc_default_logo__'

// Whether a new clip gets the account's default logo. Decided from the server's
// own copy of the account settings, not from the browser's local copy (which
// can be missing, and then no clip ever got the logo). Only an explicit
// skip_default_logo ("Skip this time") turns it off. The older use_default_logo
// field is ignored: its 'false' mostly meant the browser's copy was missing.
function shouldUseDefaultLogo(user, body = {}) {
  const hasDefault = typeof user?.settings?.rc_default_logo === 'string'
    && user.settings.rc_default_logo.startsWith('data:image/')
  return hasDefault && String(body.skip_default_logo || '') !== 'true'
}

// Same cap as an account setting (main.js MAX_SETTINGS_VALUE_BYTES). The
// frontend shrinks logos to a few hundred KB, so this is only a safety net.
const MAX_OVERLAY_LOGO_BYTES = 3 * 1024 * 1024

// The logo a new clip starts with, stored as its editor_payload.logo:
// a logo picked for this upload (overlay_logo, a data URL) wins; otherwise
// the account's default (as the sentinel) unless skipped; otherwise none.
// Stored on the clip server-side so it shows on every device — the same way
// a logo added in the editor is stored.
function initialLogoForClip(user, body = {}) {
  const picked = body.overlay_logo
  if (typeof picked === 'string' && picked.startsWith('data:image/')
    && Buffer.byteLength(picked, 'utf8') <= MAX_OVERLAY_LOGO_BYTES) {
    return picked
  }
  return shouldUseDefaultLogo(user, body) ? DEFAULT_LOGO_SENTINEL : null
}

// The ratio labels editor.jsx offers (RATIOS there; 'original' = Exact = none).
const EDITOR_RATIOS = new Set(['3:2', '9:16', '2:3', '3:4', '16:9', '1:1', '4:5', '4:3', '21:9'])

// A new clip's starting editor_payload, decided from the account's own
// settings on the server (not the uploading device): its logo (above), its
// starting ratio, and subtitles off when Profile's "subtitles" default is off. captionsUserSet
// makes the card, editor and download honour that false (see Projects.jsx
// buildRepurposePreview / editor.jsx). null when there's nothing to set.
function initialEditorPayload(user, body = {}) {
  // Auto framing was removed (R157): an older page that still sends it gets Speaker follow.
  if (body && body.format === 'auto') body = { ...body, format: 'speaker' }
  const payload = {}
  const logo = initialLogoForClip(user, body)
  if (logo) payload.logo = logo
  // Profile's default ratio, saved under the same field as a ratio picked in the
  // editor's Ratio tab, so the card, editor and download apply it the same way.
  const ratio = user?.settings?.rc_default_ratio
  if (EDITOR_RATIOS.has(ratio)) payload.ratio = ratio
  if (user?.settings?.rc_default_captions_enabled === '0') {
    payload.enableCaptions = false
    payload.captionsUserSet = true
  }
  // Sound effects start on unless Profile's "sound effects" default is off. The AI places them
  // either way (see runPipeline), so switching them on in the editor gives its picks.
  payload.sfxEnabled = user?.settings?.rc_default_sfx_enabled !== '0'
  // Auto-Edit's choices (autoedit/index.js; only while the AUTOEDIT_ENABLED flag is on). Stripped before the clip is stored.
  if (autoedit.isEnabled()) payload.autoEditSettings = autoedit.settingsFromUser(user)
  // A progress bar, on unless switched off in Profile (the feature itself is off for now).
  payload.progressBar = user?.settings?.rc_default_progress_enabled !== '0'
  payload.progressBarColor = savedColor(user?.settings?.rc_default_progress_color)
  // New clips start with the Caption Kit's Karaoke Pop in its own "words on screen" mode (caption_kit.js
  // DEFAULT_TEMPLATE). Changeable per clip in the editor's Subtitles tab.
  // The account's saved default style (Subtitles tab "Save as my default") when it has one; the kit's
  // normalizeKit checks it again when the subtitles are drawn.
  let savedKit = null
  try { savedKit = JSON.parse(user?.settings?.rc_default_caption_kit || 'null') } catch { savedKit = null }
  payload.captionKit = savedKit && typeof savedKit.template === 'string'
    ? { template: savedKit.template.slice(0, 40), ...(typeof savedKit.mode === 'string' ? { mode: savedKit.mode.slice(0, 12) } : {}), ...(savedKit.overrides && typeof savedKit.overrides === 'object' ? { overrides: savedKit.overrides } : {}) }
    : { template: 'karaoke-pop' }
  // Profile's "Bottom text": on unless switched off, the AI's bottom line goes under the video.
  // R153: the second (bottom) text exists ONLY in the Meme format (no format sent = Meme, the classic layout). Any other format never gets
  // an AI bottom text and ignores a typed one, so nothing generates, stores or draws it.
  const memeFormat = !body.format || body.format === 'meme'
  payload.aiBottomText = memeFormat && user?.settings?.rc_default_bottom_text !== '0'
  // Profile's "Red key words": on unless switched off, 1–2 words of the text on screen in red.
  payload.aiRedWords = user?.settings?.rc_default_red_words !== '0'
  // The bottom text (second text on screen) typed on the Create page, with its look; the editor
  // and the card download draw it under the video.
  const caption2Text = memeFormat ? String(body.caption2_text || '').trim().slice(0, 300) : ''
  if (caption2Text) {
    payload.caption2Text = caption2Text
    // Left by default, like the text on screen. What the Create page sends is either that default or
    // the clipper's choice, so it counts as chosen (caption2AlignSet).
    payload.caption2Align = ['left', 'center', 'right'].includes(body.caption2_align) ? body.caption2_align : 'left'
    payload.caption2AlignSet = true
    if (/^#[0-9a-f]{6}$/i.test(String(body.caption2_color || ''))) payload.caption2Color = body.caption2_color
    payload.caption2Style = body.caption2_style === 'box' ? 'box' : 'plain'
  }
  // The bottom text's size, sent only when the clipper chose one on the Create page (it applies to
  // the AI's bottom text too). Without it the clip follows Profile's text size.
  const caption2Size = Number(body.caption2_font_size)
  if (memeFormat && body.caption2_font_size != null && body.caption2_font_size !== '' && Number.isFinite(caption2Size) && caption2Size > 0) {
    payload.caption2FontSize = Math.min(64, Math.max(14, Math.round(caption2Size)))
    payload.caption2FontSizeSet = true
  }
  // The format picked on the Create page ('meme' | 'reddit'; frontend formats.js). Meme is the classic
  // layout and needs nothing more here. Reddit starts from its own look: the account's Reddit defaults
  // (Profile), overridden by what the Create page sent: background, text style, alignment and size.
  // Each is stored the way the editor saves its own choice, so the card, editor and download agree.
  if (body.format === 'meme' || body.format === 'reddit' || body.format === 'speaker' || body.format === 'split2' || body.format === 'auto' || body.format === 'twitch') payload.format = body.format
  // The output size picked on the Create page (canvas.js): not for Meme (always a full 9:16 picture, R157).
  { const canvasId = require('./canvas').normalize(body.canvas); if (canvasId !== '9:16' && !memeFormat) payload.canvas = canvasId }
  if (body.format === 'speaker' || body.format === 'split2' || body.format === 'auto') {
    // R150: the Speaker format (a 9:16 crop that follows the face) fills the screen: no background, no logo; its text starts like Reddit's.
    let saved = {}
    try { saved = JSON.parse(user?.settings?.rc_reddit_defaults || '{}') || {} } catch { saved = {} }
    const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
    payload.textStyle = pick(body.reddit_text_style, ['floating', 'plain', 'box'], pick(saved.textStyle, ['floating', 'plain', 'box'], 'floating'))
    payload.textStyleSet = true
    payload.textAlign = pick(body.reddit_text_align, ['left', 'center', 'right'], pick(saved.textAlign, ['left', 'center', 'right'], 'center'))
    payload.textAlignSet = true
    const size = Number(body.reddit_text_size ?? saved.textSize)
    if (Number.isFinite(size) && size > 0) {
      payload.fontSize = Math.min(29, Math.max(10, Math.round(size)))
      payload.fontSizeSet = true
    }
    delete payload.logo
  }
  // R170: Twitch (streamer camera on top, gameplay below, from a landscape clip). Box, centred, 22 until the upload or the account's Twitch defaults say
  // otherwise; no logo, no bottom text. The camera box itself is found in the finished clip (runPipeline) and goes into `payload.twitch`.
  if (body.format === 'twitch') {
    const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
    payload.textStyle = pick(body.reddit_text_style, ['floating', 'plain', 'box'], 'box')
    payload.textStyleSet = true
    payload.textAlign = pick(body.reddit_text_align, ['left', 'center', 'right'], 'center')
    payload.textAlignSet = true
    const size = Number(body.reddit_text_size)
    payload.fontSize = Number.isFinite(size) && size > 0 ? Math.min(30, Math.max(10, Math.round(size))) : 22
    payload.fontSizeSet = true
    const canvasId = require('./canvas').normalize(body.canvas)
    const variant = ['stack', 'side', 'circle', 'rounded'].includes(body.twitch_layout) ? body.twitch_layout : (canvasId === '16:9' ? 'side' : 'stack')
    payload.twitch = variant === 'stack' ? {} : { variant }
    delete payload.logo
  }
  if (body.format === 'reddit') {
    let saved = {}
    try { saved = JSON.parse(user?.settings?.rc_reddit_defaults || '{}') || {} } catch { saved = {} }
    const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
    const bgType = pick(body.background_type, ['blur', 'black', 'white', 'custom'], pick(saved.bgType, ['blur', 'black', 'white', 'custom'], 'blur'))
    payload.bgType = bgType
    const bgColor = /^#[0-9a-f]{6}$/i.test(String(body.background_color || '')) ? body.background_color : (/^#[0-9a-f]{6}$/i.test(String(saved.bgColor || '')) ? saved.bgColor : '#111827')
    payload.bgCustomColor = bgColor
    const opacity = Number.parseFloat(body.blur_opacity)
    if (Number.isFinite(opacity)) payload.blurStrength = Math.round(Math.min(1, Math.max(0, opacity)) * 100)
    payload.textStyle = pick(body.reddit_text_style, ['floating', 'plain', 'box'], pick(saved.textStyle, ['floating', 'plain', 'box'], 'floating'))
    payload.textStyleSet = true
    payload.textAlign = pick(body.reddit_text_align, ['left', 'center', 'right'], pick(saved.textAlign, ['left', 'center', 'right'], 'center'))
    payload.textAlignSet = true
    const size = Number(body.reddit_text_size ?? saved.textSize)
    if (Number.isFinite(size) && size > 0) {
      payload.fontSize = Math.min(29, Math.max(10, Math.round(size)))
      payload.fontSizeSet = true
    }
    // Reddit has no logo: nothing from Profile's logo default. Its bottom text (R142) follows Profile's switch like Meme's.
    delete payload.logo
  }
  // The edit variation preset picked on the Create page ('off' | 'low' | 'medium' | 'high'); without
  // one the clip follows Profile's default. Applied on the download (edit_presets.js).
  if (['off', 'low', 'medium', 'high'].includes(String(body.variation || ''))) payload.variation = String(body.variation)
  // R168: the format's own defaults from Profile (text font / size / style / alignment / colour, subtitle style, background, output size, zoom) for
  // every field this upload did not choose itself. What the Create page sends wins; the older global defaults above are the fallback.
  const chosen = new Set()
  if (body.font_key) chosen.add('font')
  if (body.reddit_text_size != null && body.reddit_text_size !== '') chosen.add('size')
  if (body.reddit_text_style) chosen.add('style')
  if (body.reddit_text_align || body.text_align) chosen.add('align')
  if (body.background_type) chosen.add('bg')
  if (body.canvas) chosen.add('canvas')
  if (body.twitch_layout) chosen.add('layout')
  applyFormatDefaults(payload, user, payload.format || body.format || 'meme', chosen)
  return payload
}

// A colour from Profile, if it's a real #rrggbb, else the default yellow.
function savedColor(value) {
  const hex = String(value || '').trim()
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : '#FFD400'
}

// Watermark / brand name: switched off for now at the owner's request. Flip to true together
// with WATERMARK_ENABLED in frontend/lib/client.js to bring it back.
const WATERMARK_ENABLED = false

const router = express.Router()
const upload = multer({
  storage: multer.diskStorage({
    destination: os.tmpdir(),
    filename: (req, file, cb) => cb(null, `upload_${Date.now()}_${file.fieldname}${path.extname(file.originalname) || '.mp4'}`),
  }),
  // fieldSize: multer's 1MB default for text fields would reject an overlay_logo data URL near that size.
  limits: { fileSize: 500 * 1024 * 1024, fieldSize: 4 * 1024 * 1024 },
})
const JOBS = {}

// ── STARTING A PIPELINE ──
// Every uploaded clip starts immediately, however many are submitted at once.
//
// There used to be a queue here capping whole pipelines at 2 concurrent, with
// the rest sitting at status 'queued'. That counted a clip as busy even while it
// was doing nothing but waiting for a Gemini reply with the cores idle, so a
// batch of five had three clips blocked behind two that weren't computing
// anything — and that wait grew a lot when the overlay prompt did. The cores are
// now protected one level down instead: every ffmpeg pass and the Whisper run
// take a slot from the shared pool in cpu_budget.js, so the CPU stays just as
// bounded while all the network waiting overlaps.
//
// The clips do still take turns for the cores, they just take them in the right
// order. Every clip gets an increasing sequence number, and the CPU pool serves
// the lowest one waiting, so an older clip's last pass beats a newer clip's
// first. Without that ordering the pool hands slots out in request order and
// every clip in a batch finishes at the very end together — which is slower per
// clip than the queue ever was, even though the batch as a whole is not.
const { runWithPriority } = require('./cpu_budget')
let pipelineSequence = 0

function startPipeline(startFn) {
  const priority = pipelineSequence += 1
  Promise.resolve()
    .then(() => runWithPriority(priority, startFn))
    .catch(() => {}) // per-job errors are already handled inside startFn
}

// ── RECENT HOOK MEMORY ──
// Every generation is its own Gemini call with no memory of the previous ones,
// so nothing stops the model opening ten clips in a row the same way. The card's
// default is overlays[0], so that repetition is exactly what the clipper sees.
// Collecting the hooks already used lets the AI layer promote a differently
// opening option when Gemini's own #1 repeats one — its ranking is otherwise
// left alone (see promoteFreshOpener in repurpose_v2_ai.js).
const RECENT_HOOK_LIMIT = 12
const sessionHooks = []

function rememberHook(hook) {
  if (!hook) return
  sessionHooks.unshift(hook)
  if (sessionHooks.length > RECENT_HOOK_LIMIT) sessionHooks.length = RECENT_HOOK_LIMIT
}

function recentHooks(userId) {
  // Hooks picked since this process started come first: clips generated back to
  // back would otherwise all read the same saved list, since none of them is
  // written to projects.json until it finishes.
  const hooks = [...sessionHooks]
  try {
    const { PROJECTS_FILE, readJson } = require('./main')
    // projects.json is newest-first (entries are unshifted on save).
    for (const project of readJson(PROJECTS_FILE, [])) {
      if (hooks.length >= RECENT_HOOK_LIMIT) break
      if (userId && project.user_id !== userId) continue
      const hook = project.clips?.[0]?.hook
      if (hook) hooks.push(hook)
    }
  } catch (error) {
    // Non-fatal: with no history the AI layer simply keeps Gemini's own order.
    console.warn('[repurpose_v2] Could not read recent hooks:', error.message)
  }
  return hooks.slice(0, RECENT_HOOK_LIMIT)
}

const BASE_DIR = __dirname
const STORAGE_DIR = process.env.STORAGE_DIR || BASE_DIR
const OUTPUT_DIR = path.join(STORAGE_DIR, 'repurpose_outputs')
fs.mkdirSync(OUTPUT_DIR, { recursive: true })

function uuidHex(length) {
  return crypto.randomUUID().replace(/-/g, '').slice(0, length)
}

function utcIsoWithoutMilliseconds() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function update(jobId, patch) {
  const { updateJob } = require('./main')
  if (JOBS[jobId]) Object.assign(JOBS[jobId], patch)
  updateJob(jobId, patch)
}

async function runPipeline(
  jobId,
  videoPath,
  workDir,
  backgroundType,
  blurOpacity,
  backgroundColor,
  outputRatio,
  intensity,
  logoPath,
  userId,
  overlayMode = 'generated',
  originalOverlay = '',
  textAlign = 'left',
  fontKey = 'sfpro',
  watermarkText = '',
  watermarkColor = '#ffffff',
  watermarkScale = 1,
  initialPayload = null,
  customPrompts = {},
) {
  const pipelineStartedAt = Date.now()
  try {
    update(jobId, { status: 'probing', progress: 5 })
    const probe = await probeVideo(videoPath)
    if (!probe.success) throw new Error(`Video probe failed: ${probe.error}`)

    const normalizedRatio = String(outputRatio || 'original').trim().toLowerCase()
    const useOriginal = ['', 'original', 'source', 'actual'].includes(normalizedRatio)

    // Kick off the AI (Whisper/Gemini) on the ORIGINAL uploaded video NOW so its
    // network latency overlaps the crop/compose/freshen encodes instead of being
    // added on top of them. It has no dependency on the encoded outputs and is
    // awaited later, right before the clip is assembled. The no-op catch prevents
    // an unhandled-rejection warning; real error handling happens at the await.
    const aiPromise = runGeminiPipeline(
      videoPath, intensity, normalizedRatio, 'relatable', overlayMode, originalOverlay, recentHooks(userId),
      // Each phase reports as it lands rather than all of them at the end: the
      // processing card closes shortly after a job finishes, so timings attached
      // only at the finish were on screen for about a second.
      timings => update(jobId, { timings }),
      customPrompts,
      // Profile's "Bottom text" (on by default): then every top line gets its bottom line.
      {
        wantBottoms: initialPayload ? initialPayload.aiBottomText !== false : true,
        wantHighlights: initialPayload ? initialPayload.aiRedWords !== false : true,
        // For the caption's no-repeat memory (caption_system.js): this account's own recent captions.
        userId,
        identity: initialPayload ? initialPayload.identity : null,
      },
    )
    aiPromise.catch(() => {})

    update(jobId, { status: 'smart_cropping', progress: 15 })
    const smartCropPath = path.join(workDir, 'smart_crop.mp4')
    // The crop isn't encoded into the clip when nothing else is baked into the video here (the clip
    // stays "Exact", no watermark or logo burned in): the download render re-encodes the video
    // anyway and crops it there (main.js /export/preview, `source_crop`), and the editor and card
    // show only the crop box. Re-encoding the whole video just to cut its borders took 2-8 minutes
    // per clip on the slow server. Sideways-stored or non-square-pixel videos still get the old
    // encode, since players show them at a different size than the file's width x height. So does
    // anything that isn't H.264 (an iPhone's HEVC, say): the encode is also what turned it into a
    // format every browser plays, and the clip's file is what the card and editor show.
    const cropLater = useOriginal && !watermarkText.trim() && !logoPath
      && probe.rotation === 0 && probe.square_pixels !== false && probe.codec === 'h264'
    const cropResult = await detectAndCrop(videoPath, smartCropPath, probe, { encode: !cropLater, skip: initialPayload?.format === 'twitch' })   // R162: Speaker follow and the Podcast split are smart-cropped first too (only Twitch keeps the whole frame: its camera box is found on it)
    if (!cropResult.success) throw new Error(`Smart crop failed: ${cropResult.error}`)
    const sourceW = Number.parseInt(probe.width || 0, 10)
    const sourceH = Number.parseInt(probe.height || 0, 10)
    const cropW = Number.parseInt(cropResult.crop_w || sourceW, 10)
    const cropH = Number.parseInt(cropResult.crop_h || sourceH, 10)
    let canvasW = cropW
    let canvasH = cropH
    let workingVideoPath = smartCropPath

    if (!useOriginal) {
      if (!RATIO_DIMS[normalizedRatio]) throw new Error(`Unsupported output_ratio: '${outputRatio}'`)
      update(jobId, { status: 'composing_canvas', progress: 25 })
      const canvasPath = path.join(workDir, 'canvas.mp4')
      const canvasResult = await composeCanvas(
        smartCropPath,
        canvasPath,
        normalizedRatio,
        backgroundType,
        blurOpacity,
        backgroundColor,
      )
      if (!canvasResult.success) throw new Error(`Canvas render failed: ${canvasResult.error}`)
      workingVideoPath = canvasPath
      ;[canvasW, canvasH] = RATIO_DIMS[normalizedRatio]
    }

    if (watermarkText.trim()) {
      update(jobId, { status: 'branding_watermark', progress: 40 })
      // When the canvas is a different aspect ratio than the cropped video, composeCanvas
      // letterboxes/pillarboxes it (scaled-to-fit + centered) — the actual video content's
      // bottom edge sits ABOVE the canvas's own bottom edge by half the leftover padding.
      // Anchor the watermark to that content edge, not the raw canvas edge, or it lands in
      // the background bar instead of on the video (and gets cropped out of previews/exports
      // that crop tight to the video content).
      let contentBottomMargin = 0
      if (!useOriginal) {
        const fitScale = Math.min(canvasW / cropW, canvasH / cropH)
        const contentH = Math.round(cropH * fitScale)
        contentBottomMargin = Math.max(0, Math.round((canvasH - contentH) / 2))
      }
      const watermarkPath = path.join(workDir, 'watermark.mp4')
      const watermarkResult = await renderWatermarkText(
        workingVideoPath,
        watermarkPath,
        watermarkText,
        canvasW,
        canvasH,
        backgroundType,
        backgroundColor,
        contentBottomMargin,
        watermarkColor,
        watermarkScale,
      )
      if (!watermarkResult.success) throw new Error(`Watermark render failed: ${watermarkResult.error}`)
      workingVideoPath = watermarkPath
    }

    if (logoPath) {
      update(jobId, { status: 'branding_logo', progress: 48 })
      const logoOutputPath = path.join(workDir, 'logo_overlay.mp4')
      const logoResult = await applyLogo(workingVideoPath, logoPath, logoOutputPath, canvasW, canvasH)
      if (!logoResult.success) throw new Error(`Logo overlay failed: ${logoResult.error}`)
      workingVideoPath = logoOutputPath
    }

    update(jobId, { status: 'generating_ai', progress: 55 })

    const {
      CLIPS_DIR,
      PROJECTS_FILE,
      readJson,
      writeJson,
    } = require('./main')

    update(jobId, { status: 'finalizing', progress: 88 })
    // Skip freshenVideo during creation to save time—the ~1ms uniqueness delay is not worth
    // the full re-encode pass. Export/download can handle uniqueness if needed.
    const sourceForFinal = workingVideoPath

    // Everything above is the video chain — probe, crop, canvas, watermark, logo.
    // It ran alongside the AI chain, so a clip's wall clock is roughly the LONGER
    // of the two, not their sum. Measuring only the AI half (as this did until
    // now) cannot show which half is actually holding a clip up.
    const videoMs = Date.now() - pipelineStartedAt

    // The AI was started at the top and ran concurrently with the encode passes;
    // collect its result now (resolves instantly if it already finished).
    const ai = await aiPromise
    const overlays = ai.overlays
    // The bottom line (second text, under the video) paired with each top line; '' where none.
    const bottomTexts = overlays.map((_, index) => String(ai.bottomTexts?.[index] || ''))
    // The bottom-line prompt's lines for the default top line, best first (the editor's Caption 2
    // tab lists them); [] when it didn't run.
    const bottomOptions = (Array.isArray(ai.bottomOptions) ? ai.bottomOptions : []).map(String).filter(Boolean).slice(0, 12)
    // Each top line's red key words (highlight.js, lowercase); [] where none.
    const overlayHighlights = overlays.map((_, index) => (Array.isArray(ai.highlights?.[index]) ? ai.highlights[index].map(String).slice(0, 2) : []))
    const caption = ai.caption
    // Record the default this clip ended up with, so the next clip generated in
    // this batch knows not to repeat its opener.
    rememberHook(overlays[0])
    console.log('[repurpose_v2_router] final overlays about to be stored as overlay_texts:', JSON.stringify(overlays, null, 0))

    const timings = { ...(ai.timings || {}), videoMs }
    // aiBottomText is a setting for this step, not part of the saved editor state.
    const { aiBottomText = false, aiRedWords = false, autoEditSettings = null, identity: _identity, ...editorDefaults } = initialPayload || {}
    update(jobId, { status: 'finalizing', progress: 93, timings })
    const finalFilename = `repurposed_v2_${jobId}.mp4`
    const finalPath = path.join(CLIPS_DIR, finalFilename)
    fs.copyFileSync(sourceForFinal, finalPath)

    const baseClipId = `repurposed_v2_${jobId}`
    await generateThumbnail(finalPath, baseClipId)
    // The Twitch format: Shortify's gaming layout finds the streamer's camera, the HUD and the cutscenes in the
    // finished clip (twitch_layout.js). The result marks the clip as Twitch; without it the clip stays a Meme.
    const twitchExtras = {}
    let twitchInfo = null
    if (initialPayload?.format === 'twitch') {
      try {
        const cut = await twitchLayout.plan(finalPath, initialPayload.twitch)
        twitchInfo = twitchLayout.clipInfo(initialPayload.twitch, cut)
        if (cut) twitchExtras.twitch = twitchInfo
      } catch (error) {
        console.warn(`[twitch] ${baseClipId}: Shortify layout skipped (${error.message})`)
      }
    }
    const thumbFilename = `${baseClipId}_thumb.jpg`

    // Set here rather than at the very end: everything after this is a JSON
    // write and cleanup, so this is the clip's real cost including the thumbnail.
    timings.totalMs = Date.now() - pipelineStartedAt

    // Auto-Edit (autoedit/): sound effects on the right words, music, stickers, zooms: one Edit Decision List stored with the clip and
    // rendered on download. Flag AUTOEDIT_ENABLED=1; best effort: any failure just means no Auto-Edit for this clip.
    let autoEdit = null
    if (autoedit.isEnabled()) {
      try {
        const settings = autoEditSettings || autoedit.normalizeSettings({})
        if (settings.enabled) {
          const made = await autoedit.generateForClip({ filePath: finalPath, words: Array.isArray(ai.words) ? ai.words : [], durationSec: Number.parseFloat(probe.duration || 0), format: editorDefaults.format || 'meme', split: editorDefaults.twitch?.split, settings, callJson: autoEditJsonCall() })
          autoEdit = made?.edl || null
        }
      } catch (error) {
        console.warn(`[repurpose_v2] Auto-Edit skipped for ${jobId}:`, error.message)
      }
    }
    const clip = {
      clip_id: baseClipId,
      clip_url: `/clips/${finalFilename}`,
      thumb_url: `/clips/${thumbFilename}`,
      start_time: 0,
      end_time: Number.parseFloat(probe.duration || 0),
      background_type: backgroundType,
      background_color: backgroundColor,
      blur_opacity: blurOpacity,
      crop_ratio: useOriginal ? 'original' : normalizedRatio,
      output_ratio: useOriginal ? 'original' : normalizedRatio,
      // (R162: when the crop was encoded into the file, a Speaker / split clip's file IS the crop, so its size is the crop's; Meme / Reddit keep theirs)
      source_w: cropResult.cropped && cropResult.encoded !== false && ['speaker', 'split2'].includes(initialPayload?.format) ? cropW : sourceW,
      source_h: cropResult.cropped && cropResult.encoded !== false && ['speaker', 'split2'].includes(initialPayload?.format) ? cropH : sourceH,
      crop_w: cropW,
      crop_h: cropH,
      smart_cropped: Boolean(cropResult.cropped),
      // The crop box inside the file, when the crop wasn't encoded into it (see cropLater above).
      ...(cropResult.cropped && cropResult.encoded === false ? {
        source_crop: { x: cropResult.crop_x, y: cropResult.crop_y, w: cropW, h: cropH },
      } : {}),
      // 'cropped' | 'within_tolerance' | 'no_motion' | 'degraded' | 'error' —
      // distinguishes "correctly decided not to crop" from "crop detection was
      // starved of CPU and degraded", which smart_cropped alone can't do.
      crop_detection: cropResult.crop_detection || 'unknown',
      // The Twitch layout Shortify found (twitch_layout.js clipInfo); absent when the clip isn't a streamer / gameplay clip.
      ...(twitchInfo && twitchInfo.found ? { twitch: twitchInfo } : {}),
      canvas_w: canvasW,
      canvas_h: canvasH,
      hook: overlays.length ? overlays[0] : 'Repurposed Clip',
      // R166: whatever way the caption was made, it carries the video credit (after its first paragraph) and the rights line
      clip_caption: assembleCaption({ paragraphs: stripHashtags(String(caption || '')), credit: ai.credit || null, defaultEmoji: '' }),
      credit: ai.credit || null,
      // The caption's format record (for the logs), and the video's breakdown,
      // kept so "Shuffle caption" can write a new caption without watching the video again.
      caption_meta: ai.captionMeta || null,
      analysis_breakdown: String(ai.breakdown || '').slice(0, 6000),
      // Whether this account's Profile campaign prompts were sent for this clip.
      campaign_prompts: ai.campaign || { overlay: false, caption: false },
      overlay_texts: overlays,
      bottom_texts: bottomTexts,
      bottom_options: bottomOptions,
      overlay_highlights: overlayHighlights,
      original_overlay: originalOverlay,
      text_align: textAlign,
      font_key: fontKey,
      watermark_text: watermarkText,
      watermark_color: watermarkColor,
      watermark_scale: watermarkScale,
      has_logo: Boolean(logoPath),
      analysis_source: 'repurpose_v2',
      // The AI phase durations, kept on the clip and not just the job: jobs are
      // pruned and the processing card closes seconds after the clip appears, so
      // this is the only copy that survives long enough to answer "why was that
      // slow" without fetching container logs, which has never been practical.
      timings,
      // The clip's starting logo and subtitles setting (see initialEditorPayload),
      // on the clip itself so the card, editor and Download follow it on any device.
      // Plus the sound effects the AI placed (sfx.js), editable in the editor's Sounds tab.
      editor_payload: {
        ...editorDefaults,
        ...twitchExtras,
        // The AI's bottom line, when Profile's "Bottom text" is on and none was typed on Create:
        // the one paired with the default top line, else the first there is.
        ...(aiBottomText && !editorDefaults.caption2Text && (bottomTexts[0] || bottomTexts.find(Boolean))
          ? { caption2Text: bottomTexts[0] || bottomTexts.find(Boolean) }
          : {}),
        // The default top line's red key words, when Profile's "Red key words" is on.
        ...(aiRedWords && overlayHighlights[0]?.length ? { highlightWords: overlayHighlights[0] } : {}),
        ...(autoEdit ? { autoEdit, autoEditOn: true } : {}),
        sfx: sanitizeSoundEffects(Array.isArray(ai.sfx) ? ai.sfx : FALLBACK_SOUND_EFFECTS),
        sfxEnabled: editorDefaults.sfxEnabled !== false,
        // The emoji riding the progress bar, matching the clip's mood; changeable in the editor.
        progressEmoji: MOOD_TIP_EMOJI[ai.mood] || DEFAULT_TIP_EMOJI,
      },
    }

    const projectId = `proj_${jobId}_rep_v2`
    const projectEntry = {
      project_id: projectId,
      video_id: jobId,
      title: 'Repurposed Upload',
      platform: 'Upload',
      uploader: 'You',
      user_id: userId,
      created_at: utcIsoWithoutMilliseconds(),
      clips: [clip],
    }
    const existingProjects = readJson(PROJECTS_FILE, []).filter(project => project.project_id !== projectId)
    existingProjects.unshift(projectEntry)
    writeJson(PROJECTS_FILE, existingProjects)

    // The finished clip is in CLIPS_DIR now, so the whole work folder goes. It used to keep
    // the working video for /rerender (which the app never calls): a full copy of every clip
    // ever made, in the container's temp dir, never deleted — part of what filled the disk.
    try {
      fs.rmSync(workDir, { recursive: true, force: true })
    } catch (cleanupError) {
      // Non-fatal: the clip is already finished and saved; storage_cleanup sweeps it later.
      console.warn(`[repurpose_v2] Could not clean work dir for ${jobId}:`, cleanupError.message)
    }

    update(jobId, {
      status: 'done',
      progress: 100,
      clip,
      project_id: projectId,
      background_type: backgroundType,
      background_color: backgroundColor,
      canvas_w: canvasW,
      canvas_h: canvasH,
    })
    console.log(`[repurpose_v2] Pipeline complete: job=${jobId} — total ${timings.totalMs}ms (video chain ${videoMs}ms, AI chain: transcribe ${timings.transcribeMs ?? '?'}ms + frames ${timings.framesMs ?? '?'}ms + gemini ${timings.geminiMs ?? '?'}ms)`)

    // Auto subtitles need word timings. Generation already ran Whisper on this video (the clip is
    // the same footage re-framed, so its timings apply as they are); keep them so the preview and
    // download find them cached instead of transcribing the clip again. Best effort: without them
    // the first preview/export transcribes on demand.
    try {
      if (Array.isArray(ai.words)) {
        require('./captions').saveClipWords(clip.clip_id, finalPath, path.join(STORAGE_DIR, 'data', 'captions'), ai.words)
      }
    } catch (error) {
      console.warn(`[repurpose_v2] Could not keep subtitle timings for ${jobId}:`, error.message)
    }
  } catch (error) {
    update(jobId, { status: 'failed', error: error.message })
    console.error(`[repurpose_v2] Pipeline error for ${jobId}:`, error)
    try { fs.rmSync(workDir, { recursive: true, force: true }) } catch {}
  }
}

router.post('/', upload.fields([
  { name: 'video', maxCount: 1 },
  { name: 'logo', maxCount: 1 },
]), (req, res, next) => {
  try {
    const { requireApprovedUser, updateJob, httpError } = require('./main')
    const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const jobId = uuidHex(10)
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `repurpose_v2_${jobId}_`))
    const videoPath = path.join(workDir, `input_${jobId}.mp4`)
    const video = req.files.video && req.files.video[0]
    const videoId = String(req.body.video_id || '')

    if (video) {
      fs.renameSync(video.path, videoPath)
    } else if (videoId) {
      const sourcePath = path.join(BASE_DIR, 'uploads', `${videoId}.mp4`)
      if (!fs.existsSync(sourcePath)) throw httpError(400, 'Provided video_id not found')
      fs.copyFileSync(sourcePath, videoPath)
    } else {
      throw httpError(400, 'Must provide either video or video_id')
    }

    const logo = req.files.logo && req.files.logo[0]
    let logoPath = null
    if (logo && logo.originalname) {
      const extension = path.extname(logo.originalname) || '.png'
      logoPath = path.join(workDir, `logo${extension}`)
      fs.renameSync(logo.path, logoPath)
    }

    const backgroundType = String(req.body.background_type || 'black')
    const blurOpacity = Number.parseFloat(req.body.blur_opacity ?? '0.5')
    const backgroundColor = String(req.body.background_color || '#000000')
    // Always generated "Exact" (the smart crop as-is). A ratio baked in here would
    // compose the clip onto a canvas WITH its background, and the editor would then
    // crop that whole video. The account's default ratio is instead set as the
    // clip's starting editor ratio (initialEditorPayload) and applied to the
    // cropped clip like the editor does. Ignores output_ratio from older apps.
    const outputRatio = 'original'
    const intensity = String(req.body.intensity || 'medium')
    const overlayMode = String(req.body.overlay_mode || 'generated')
    const originalOverlay = String(req.body.original_overlay || '').trim()
    const textAlignInput = String(req.body.text_align || 'left').toLowerCase()
    const textAlign = ['left', 'center', 'right'].includes(textAlignInput) ? textAlignInput : 'left'
    // Must match OVERLAY_FONTS in frontend/overlayFonts.js. An older frontend
    // sends no font_key at all, which lands on the default like anything unknown.
    const fontKeyInput = String(req.body.font_key || '').toLowerCase()
    const fontKey = ['sfpro', 'quicksand', 'sansation'].includes(fontKeyInput) ? fontKeyInput : 'sfpro'
    // Ignored while the watermark feature is switched off, so no new clip gets one burned in
    // — not even from an older cached app that still sends a saved default.
    const watermarkText = WATERMARK_ENABLED ? String(req.body.watermark_text || '').trim().slice(0, 60) : ''
    const watermarkColor = normalizeHexColor(req.body.watermark_color, '#ffffff')
    const watermarkScale = Math.max(0.6, Math.min(1.8, Number.parseFloat(req.body.watermark_size) || 1))
    const initialPayload = initialEditorPayload(user, req.body)
    // R161: who is in the video as the clipper typed it, plus the uploaded file's name (a weak clue): the AI may name people from these. Not saved on the clip.
    initialPayload.identity = { who: String(req.body.who || '').replace(/\s+/g, ' ').trim().slice(0, 200), fileName: video ? video.originalname : '' }
    // The account's own extra AI instructions (Profile → Custom prompts), added
    // on top of the standard prompts for this clip only while they're set.
    const customPrompts = {
      overlay: user.settings?.rc_custom_overlay_prompt || '',
      caption: user.settings?.rc_custom_caption_prompt || '',
    }

    JOBS[jobId] = {
      job_id: jobId,
      status: 'probing',
      progress: 0,
      file_name: video ? video.originalname : `video_${jobId}`,
      created_at: utcIsoWithoutMilliseconds(),
      job_type: 'repurpose_v2',
      user_id: user.id,
    }
    updateJob(jobId, JOBS[jobId])

    startPipeline(() =>
      runPipeline(
        jobId,
        videoPath,
        workDir,
        backgroundType,
        blurOpacity,
        backgroundColor,
        outputRatio,
        intensity,
        logoPath,
        user.id,
        overlayMode,
        originalOverlay,
        textAlign,
        fontKey,
        watermarkText,
        watermarkColor,
        watermarkScale,
        initialPayload,
        customPrompts,
      ).catch(error => {
        update(jobId, { status: 'failed', error: error.message || 'Unexpected error' })
        console.error(`[repurpose_v2] Unhandled error for ${jobId}:`, error)
        try { fs.rmSync(workDir, { recursive: true, force: true }) } catch {}
      })
    )

    res.json({ job_id: jobId })
  } catch (error) {
    next(error)
  }
})

router.get('/status/:jobId', (req, res, next) => {
  try {
    const { jobs: mainJobs, requireApprovedUser, httpError } = require('./main')
    requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const job = JOBS[req.params.jobId] || mainJobs[req.params.jobId]
    if (!job) throw httpError(404, 'Job not found')
    res.json({
      job_id: req.params.jobId,
      status: job.status,
      progress: job.progress || 0,
      video_url: job.video_url,
      clip: job.clip,
      project_id: job.project_id,
      overlays: job.overlays,
      caption: job.caption,
      error: job.error,
    })
  } catch (error) {
    next(error)
  }
})

router.get('/jobs', (req, res) => {
  const {
    jobs: mainJobs,
    requireApprovedUser,
    readJson,
    JOBS_FILE,
  } = require('./main')
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const persisted = readJson(JOBS_FILE, {})
  const merged = {}

  for (const [jobId, job] of Object.entries(persisted)) {
    if (job.job_type === 'repurpose_v2' && job.user_id === user.id) merged[jobId] = job
  }
  for (const [jobId, job] of Object.entries(JOBS)) {
    if (job.user_id === user.id) merged[jobId] = job
  }
  for (const [jobId, job] of Object.entries(mainJobs)) {
    if (job.job_type === 'repurpose_v2' && job.user_id === user.id && !merged[jobId]) {
      merged[jobId] = job
    }
  }

  const newestFirst = Object.values(merged).sort((left, right) => (
    String(right.created_at || '').localeCompare(String(left.created_at || ''))
  ))

  // This endpoint is polled every 3 seconds per open tab, so returning every job
  // the account has ever run makes each poll progressively more expensive to
  // serialise and parse. Unfinished jobs are always included however many there
  // are — a long queue must still render — and the remaining slots go to the
  // most recent finished ones. Finished jobs have to keep appearing at all
  // because the client detects "this job just completed" by seeing it turn done;
  // if they simply vanished, a finished clip would never trigger a refresh.
  const RECENT_FINISHED_LIMIT = 25
  const terminal = new Set(['done', 'failed', 'interrupted'])
  const unfinished = newestFirst.filter(job => !terminal.has(job.status))
  const recentlyFinished = newestFirst.filter(job => terminal.has(job.status)).slice(0, RECENT_FINISHED_LIMIT)

  const jobs = [...unfinished, ...recentlyFinished]
    .sort((left, right) => (
      String(right.created_at || '').localeCompare(String(left.created_at || ''))
    ))
  res.json({ jobs })
})

router.post('/rerender', express.json(), async (req, res, next) => {
  try {
    const { requireApprovedUser, httpError } = require('./main')
    requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const job = JOBS[req.body.job_id]
    if (!job) throw httpError(404, 'Job not found')
    if (job.status !== 'done') throw httpError(400, `Job not complete (status=${job.status})`)

    const canvasPath = job.canvas_path
    if (!canvasPath || !fs.existsSync(canvasPath)) {
      throw httpError(500, 'Canvas video missing — please re-upload')
    }

    const rerenderFilename = `rerender_${req.body.job_id}_${uuidHex(6)}.mp4`
    const rerenderPath = path.join(OUTPUT_DIR, rerenderFilename)
    const result = await renderOverlayText(
      canvasPath,
      rerenderPath,
      req.body.overlay_text,
      job.canvas_w || 1080,
      job.canvas_h || 1920,
      job.background_type || 'black',
      job.background_color || '#000000',
    )
    if (!result.success) throw httpError(500, `Re-render failed: ${result.error || 'unknown'}`)
    res.json({ video_url: `/api/v2/repurpose/download/${rerenderFilename}` })
  } catch (error) {
    next(error)
  }
})

// Opt-in, click-triggered from the Create page's "Detect with AI" button — never
// called automatically on upload. Takes 1-2 small JPEG frames captured
// client-side (the video itself hasn't been uploaded yet at this point in the
// flow) and asks Gemini to transcribe the exact burned-in overlay text,
// including emoji, that the free tesseract-based OCR can't read.
router.post('/detect-overlay-text', express.json({ limit: '10mb' }), async (req, res, next) => {
  try {
    const { requireApprovedUser, httpError } = require('./main')
    requireApprovedUser(req.get('authorization'), req.headers.cookie)

    const frames = Array.isArray(req.body.frames) ? req.body.frames : []
    if (!frames.length || frames.length > 2) throw httpError(400, 'Provide 1-2 base64 JPEG frames')
    // Defensive cap against a modified client inflating Gemini vision cost —
    // real frames from the frontend capture step are tens of KB, far under this.
    for (const frame of frames) {
      if (typeof frame !== 'string' || !frame || frame.length > 3_000_000) {
        throw httpError(400, 'Frame data missing or too large')
      }
    }

    const imageParts = frames.map(data => ({ inlineData: { mimeType: 'image/jpeg', data } }))
    const text = await detectOverlayTextGemini(imageParts)
    res.json({ text })
  } catch (error) {
    if (!error.status) error.status = 502 // Gemini/network failure vs. the 400s thrown above
    next(error)
  }
})

// Opt-in "shuffle" — rewords whatever text is currently in the Create page's
// original-overlay box (not re-derived from the video) into a different
// phrasing with the same meaning, so the user can regenerate variants of a
// caption without retyping it.
// The red key words of a top text the clipper edited (editor.jsx): 1-2 lowercase words picked by
// the AI (highlight.js). A failure gives [] and the page keeps its own instant pick.
router.post('/red-words', express.json({ limit: '64kb' }), async (req, res, next) => {
  try {
    const { requireApprovedUser, httpError } = require('./main')
    requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const text = String(req.body.text || '').trim()
    if (!text) throw httpError(400, 'No text')
    if (text.length > 500) throw httpError(400, 'Text too long')
    res.json({ words: await pickRedWords(text) })
  } catch (error) {
    if (!error.status) error.status = 502
    next(error)
  }
})

// "Shuffle caption": a new caption in a new random format for one of the account's clips (the editor's
// Caption tab and the clip card). The clip keeps the new caption, so Copy gives it.
router.post('/caption', express.json({ limit: '64kb' }), async (req, res, next) => {
  try {
    const { requireApprovedUser, httpError, PROJECTS_FILE, readJson, writeJson } = require('./main')
    const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const clipId = String(req.body.clip_id || '')
    if (!clipId) throw httpError(400, 'No clip')
    const projects = readJson(PROJECTS_FILE, [])
    let found = null
    for (const project of projects) {
      if (project.user_id !== user.id) continue
      const clip = (project.clips || []).find(item => item.clip_id === clipId)
      if (clip) { found = clip; break }
    }
    if (!found) throw httpError(404, 'Clip not found')
    const result = await shuffleClipCaption({ clip: found, customCaptionPrompt: user.settings?.rc_custom_caption_prompt || '', userId: user.id })
    if (!result?.text) throw httpError(502, 'Could not write a new caption right now')
    // Re-read before saving: the projects file may have changed while the caption was being written.
    const latest = readJson(PROJECTS_FILE, [])
    for (const project of latest) {
      const clip = (project.clips || []).find(item => item.clip_id === clipId)
      if (clip && project.user_id === user.id) { clip.clip_caption = result.text; clip.caption_meta = result.meta }
    }
    writeJson(PROJECTS_FILE, latest)
    res.json({ caption: result.text, meta: result.meta })
  } catch (error) {
    if (!error.status) error.status = 502
    next(error)
  }
})

router.post('/reword-overlay', express.json({ limit: '1mb' }), async (req, res, next) => {
  try {
    const { requireApprovedUser, httpError } = require('./main')
    requireApprovedUser(req.get('authorization'), req.headers.cookie)

    const text = String(req.body.text || '').trim()
    if (!text) throw httpError(400, 'No text to reword')
    if (text.length > 500) throw httpError(400, 'Text too long to reword')

    const reworded = await rewordOverlayText(text)
    res.json({ text: reworded })
  } catch (error) {
    if (!error.status) error.status = 502
    next(error)
  }
})

router.get('/download/:filename', (req, res, next) => {
  try {
    const { requireApprovedUser, httpError } = require('./main')
    requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const safe = path.basename(req.params.filename)
    const filePath = path.join(OUTPUT_DIR, safe)
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw httpError(404, 'File not found')
    res.download(filePath, safe)
  } catch (error) {
    next(error)
  }
})

module.exports = router
module.exports.JOBS = JOBS
module.exports.runPipeline = runPipeline
module.exports.shouldUseDefaultLogo = shouldUseDefaultLogo
module.exports.initialLogoForClip = initialLogoForClip
module.exports.initialEditorPayload = initialEditorPayload
module.exports.DEFAULT_LOGO_SENTINEL = DEFAULT_LOGO_SENTINEL
