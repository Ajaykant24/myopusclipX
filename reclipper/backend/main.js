// Load backend/.env when present (GEMINI_API_KEY, GEMINI_MODEL, ...). Docker passes env_file instead;
// variables already set in the environment win.
try { if (typeof process.loadEnvFile === 'function') process.loadEnvFile(require('path').join(__dirname, '.env')) } catch (_) {}
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')
const { execFile } = require('child_process')
const cors = require('cors')
const express = require('express')
const { acquireExportSlot, heavyJobThreads, isIdleForBackgroundWork } = require('./cpu_budget')
const { getClipWords, peekClipWords, redoClipWords, setRetimePolicy } = require('./captions')
const captionKit = require('./caption_kit')
const { createStorageCleanup } = require('./storage_cleanup')
const { SOUND_EFFECTS_ENABLED, buildSoundEffectsMix, sanitizeSoundEffects } = require('./sfx')
const editPresets = require('./edit_presets')
const splitLayout = require('./split_layout')
const twitchLayout = require('./twitch_layout')
const canvasLib = require('./canvas')
const faceTrack = require('./facetrack')
const autoedit = require('./autoedit')
const autoeditEdl = require('./autoedit/edl')
const autoeditRender = require('./autoedit/render')
const PRESET_LABELS = Object.fromEntries(Object.entries(require('./autoedit/edl').PRESETS).map(([id, p]) => [id, p.label]))

// ── EXPORT AUDIO DEFAULTS ──
// A slight lift and a slight brightening, applied to every download.
//
// Worth being straight about what these are: ordinary audio choices. Instagram's
// 2026 audio fingerprinting is AI matching that still identifies a track after
// pitch or tempo changes, so this does not make audio read as new to the platform
// and should not be relied on for reach.
const DEFAULT_EXPORT_VOLUME = 1.11
// Progress bar thickness in editor stage px (720 tall). Must match PROGRESS_BAR_HEIGHT in
// frontend/editor.jsx.
const PROGRESS_BAR_STAGE_PX = 5
// Progress bar (and its riding emoji): switched off for now at the owner's request. Flip to true
// together with PROGRESS_BAR_ENABLED in frontend/lib/client.js to bring it back. While off, a
// request that still asks for a bar (an older cached app) gets none.
const PROGRESS_BAR_ENABLED = false
// Size of the emoji riding the bar's tip, in stage px. Must match TIP_EMOJI_SIZE in
// frontend/progressBar.js.
const PROGRESS_TIP_STAGE_PX = 20
const EXPORT_PITCH_RATIO = 1.02
// asetrate takes an absolute sample rate, not a multiplier, so the audio is
// normalised to a known rate first — otherwise the shift would be wrong for any
// source that is not already at this rate. Playing the samples faster raises the
// pitch AND the speed; atempo at the reciprocal puts the speed back, leaving only
// the pitch moved.
const EXPORT_AUDIO_RATE = 48000
const EXPORT_AUDIO_FILTER = [
  `aresample=${EXPORT_AUDIO_RATE}`,
  `asetrate=${Math.round(EXPORT_AUDIO_RATE * EXPORT_PITCH_RATIO)}`,
  `aresample=${EXPORT_AUDIO_RATE}`,
  `atempo=${(1 / EXPORT_PITCH_RATIO).toFixed(9)}`,
].join(',')

const BASE_DIR = __dirname
const STORAGE_DIR = process.env.STORAGE_DIR || BASE_DIR
const DATA_DIR = path.join(STORAGE_DIR, 'data')
const CLIPS_DIR = path.join(STORAGE_DIR, 'clips')
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json')
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json')
const USERS_FILE = path.join(DATA_DIR, 'users.json')

fs.mkdirSync(DATA_DIR, { recursive: true })
fs.mkdirSync(CLIPS_DIR, { recursive: true })

const jobs = {}

// Returns defaultValue ONLY when the file genuinely doesn't exist yet (first run,
// a brand-new cache file) — never when it exists but couldn't be read or parsed.
// That distinction matters: every writer here does readJson-then-writeJson, so a
// silent "couldn't read it, here's an empty default" would let the very next write
// overwrite the real file with just that one write's little slice of data, wiping
// everyone else's users/projects/jobs. Throwing instead surfaces a real 500 (every
// caller runs inside a route or the pipeline's own try/catch) rather than a silent
// wipe — the whole point of the caller asking "no matter what I do, don't lose data."
function readJson(filePath, defaultValue) {
  if (!fs.existsSync(filePath)) return defaultValue
  let raw
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new Error(`Could not read ${filePath}: ${error.message}`)
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new Error(`${filePath} exists but failed to parse — refusing to treat it as empty: ${error.message}`)
  }
}

// Write via a temp file in the same directory, then rename over the target.
// rename() is atomic on POSIX, so a reader always sees either the whole old file
// or the whole new one. A plain writeFileSync truncates first, so a crash
// part-way through (this box has had the OOM killer fire) would leave the file
// half-written — readJson swallows the parse error and returns the default,
// which for projects.json means every project silently disappearing.
// The temp file must share a directory with the target: rename is only atomic
// within a filesystem.
function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tempPath, filePath)
  } catch (error) {
    try { fs.unlinkSync(tempPath) } catch { /* nothing to clean up */ }
    throw error
  }
}

function updateJob(jobId, patch) {
  const current = jobs[jobId] || {}
  Object.assign(current, patch)
  jobs[jobId] = current
  const persisted = readJson(JOBS_FILE, {})
  persisted[jobId] = current
  writeJson(JOBS_FILE, persisted)
}

// Tiny manual Cookie header parser — avoids adding a new dependency for one field.
function parseCookies(cookieHeader) {
  const out = {}
  if (!cookieHeader) return out
  cookieHeader.split(';').forEach(part => {
    const idx = part.indexOf('=')
    if (idx === -1) return
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) {
      try { out[key] = decodeURIComponent(value) } catch { out[key] = value }
    }
  })
  return out
}

// Resolves the caller's identity. Prefers the bearer token (from localStorage on
// the frontend); if that's missing/the 'local-user' placeholder (meaning the
// browser had no real token — e.g. localStorage got cleared/evicted), falls back
// to the long-lived rc_token cookie set at login, so a session set up on this
// device keeps working even if localStorage doesn't survive an app/tab close.
function getCurrentUserFromToken(authorization, cookieHeader) {
  let token = ''
  if (authorization && authorization.toLowerCase().startsWith('bearer ')) {
    token = authorization.split(' ', 2)[1].trim()
  }
  if ((!token || token === 'local-user') && cookieHeader) {
    const cookies = parseCookies(cookieHeader)
    if (cookies.rc_token) token = cookies.rc_token
  }
  return { user_id: token || 'local-user' }
}

// 1 year, matching the login cookie's Max-Age.
const SESSION_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000

// App slots: "Reclipper 2" to "Reclipper 5" installed next to the main app on one phone
// (frontend/appSlot.js) say which they are in X-Reclipper-App, and each keeps its login in its own
// cookie (rc_token_2…), so logging into one never logs another into that account.
function sessionCookieName(req) {
  const slot = Number(req?.get?.('x-reclipper-app'))
  return Number.isInteger(slot) && slot >= 2 && slot <= 5 ? `rc_token_${slot}` : 'rc_token'
}

function setSessionCookie(res, userId) {
  res.cookie(sessionCookieName(res.req), userId, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: SESSION_COOKIE_MAX_AGE_MS,
    path: '/',
  })
}

function passwordHash(password) {
  return crypto.createHash('sha256').update(password, 'utf8').digest('hex')
}

// Admin owners — comma-separated emails in ADMIN_EMAILS. These accounts can access
// the admin panel and approve/reject signups, and are always auto-approved.
const ADMIN_EMAILS = String(process.env.ADMIN_EMAILS || 'kantajay381@gmail.com')
  .split(',')
  .map(email => email.trim().toLowerCase())
  .filter(Boolean)

function isAdminEmail(email) {
  return ADMIN_EMAILS.includes(String(email || '').trim().toLowerCase())
}

// Missing status = grandfathered (approved) so existing accounts keep working.
function userStatus(user) {
  if (!user) return 'pending'
  if (isAdminEmail(user.email)) return 'approved'
  return user.status || 'approved'
}

function sessionFor(user) {
  return {
    token: user.id,
    user: {
      id: user.id,
      email: user.email,
      name: user.name || user.email.split('@', 1)[0],
      plan: user.plan || 'Pro',
      role: isAdminEmail(user.email) ? 'admin' : 'user',
      status: userStatus(user),
    },
  }
}

// Resolve the requesting user's account from the bearer token (= user id),
// falling back to the rc_token cookie — same resolution order as /projects and
// /auth/session, so admin routes don't 403 just because the bearer header didn't
// make it onto this particular request.
function requireAdmin(authorization, cookieHeader) {
  const { user_id: userId } = getCurrentUserFromToken(authorization, cookieHeader)
  const users = readJson(USERS_FILE, [])
  const account = users.find(candidate => candidate.id === userId)
  if (!account || !isAdminEmail(account.email)) {
    throw httpError(403, 'Admin access required.')
  }
  return account
}

// Resolve + require an approved account for any route that actually lets someone
// use the tool (upload, view/export/delete projects) — same resolution as
// requireAdmin, but gates on approval status rather than an admin email. Admin
// accounts always pass (userStatus() force-reports them 'approved').
function requireApprovedUser(authorization, cookieHeader) {
  const { user_id: userId } = getCurrentUserFromToken(authorization, cookieHeader)
  const users = readJson(USERS_FILE, [])
  const account = users.find(candidate => candidate.id === userId)
  if (!account && process.env.RECLIPPER_EMBEDDED !== '0') {
    return { id: userId || 'local-user', email: 'creator@memeclipper.local', name: 'Creator', plan: 'Pro', status: 'approved', settings: {} }
  }
  if (!account || userStatus(account) !== 'approved') {
    throw httpError(403, 'Your account is not approved to use this yet.')
  }
  return account
}

function uuidHex(length) {
  return crypto.randomUUID().replace(/-/g, '').slice(0, length)
}

function httpError(status, detail) {
  const error = new Error(detail)
  error.status = status
  error.detail = detail
  return error
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next)
}

// onSpawn(child), when given, gets the started process (the export uses it to set its CPU priority).
function runCommand(command, args, timeoutMs, onSpawn) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        if (error.killed || error.code === 'ETIMEDOUT') {
          reject(new Error('FFmpeg export timed out'))
          return
        }
        const failure = new Error(stderr || error.message)
        failure.stderr = stderr || ''
        failure.code = error.code
        reject(failure)
        return
      }
      resolve({ stdout, stderr })
    })
    if (onSpawn) onSpawn(child)
  })
}

// CPU priority of a running process: 19 = only what nothing else wants, 0 = normal. Best effort:
// a failure only means the encode runs at the priority it already has.
function setProcessPriority(pid, value) {
  if (!pid) return false
  try {
    os.setPriority(pid, value)
    return true
  } catch (error) {
    console.warn(`[export/preview] Could not set CPU priority ${value}:`, error.message)
    return false
  }
}

function withExportPreviewDefaults(body) {
  // Sound effects (sfx.js). Only present when there are some, so a request without them hashes
  // exactly as before and finds the download copies already made.
  const soundEffects = SOUND_EFFECTS_ENABLED ? sanitizeSoundEffects(body.sound_effects) : []
  // Progress bar: likewise only present when it's on.
  // emoji_image: the emoji that rides the bar's tip, drawn by the browser (ffmpeg can't draw colour
  // emoji) as a small PNG data URL.
  const tipImage = String(body.progress_bar?.emoji_image || '')
  const progressBar = PROGRESS_BAR_ENABLED && body.progress_bar
    ? {
      color: /^#?[0-9a-f]{6}$/i.test(String(body.progress_bar.color || '')) ? `#${String(body.progress_bar.color).replace(/^#/, '')}` : '#FFD400',
      ...(tipImage.startsWith('data:image/png;base64,') && tipImage.length < 300000 ? { emoji_image: tipImage } : {}),
    }
    : null
  return {
    ...(soundEffects.length ? { sound_effects: soundEffects } : {}),
    ...(progressBar ? { progress_bar: progressBar } : {}),
    clip_id: body.clip_id,
    ratio: body.ratio ?? 'original',
    // R156: a missing bg_type is the old default (black); a value we do not know is a Blur request that went wrong, not a black one.
    bg_type: body.bg_type == null ? 'black' : (['blur', 'black', 'white', 'custom'].includes(body.bg_type) ? body.bg_type : 'blur'),
    bg_custom_color: body.bg_custom_color ?? '#000000',
    blur_strength: body.blur_strength ?? 42.0,
    custom_text: body.custom_text ?? '',
    text_hidden: body.text_hidden ?? false,
    text_align: body.text_align ?? 'center',
    text_style: body.text_style ?? 'plain',
    text_color: body.text_color ?? '#ffffff',
    font_size: body.font_size ?? 19.0,
    volume: body.volume ?? DEFAULT_EXPORT_VOLUME,
    video_transform: body.video_transform ?? null,
    text_transform: body.text_transform ?? null,
    overlay_image: body.overlay_image ?? null,
    enable_captions: body.enable_captions ?? false,
    // The Caption Kit's choice for this clip: { template, mode, overrides } (caption_kit.js normalizeKit
    // checks it when the subtitles are built). An older app sends caption_settings.timing_mode instead.
    ...((body.caption_kit && typeof body.caption_kit === 'object' ? body.caption_kit : captionKit.legacyKit(body.caption_settings))
      ? { caption_kit: body.caption_kit && typeof body.caption_kit === 'object' ? body.caption_kit : captionKit.legacyKit(body.caption_settings) }
      : {}),
    // Full editor state, saved back onto the clip so reopening restores every edit.
    editor_payload: body.editor_payload ?? null,
    // True for the Projects card's background pre-warm, false for a real click
    // or an editor Export. Never affects a frame, so — like editor_payload —
    // excluded from the cache-key hash (exportCacheKey below): a pre-warm and a
    // real click for the same settings must land on the same cache file.
    background_prewarm: Boolean(body.background_prewarm),
    // Light quality enhancement is off unless switched on for the clip; only "on" is sent.
    ...(body.enhance === true ? { enhance: true } : {}),
    // The edit variation preset (edit_presets.js): 'low' | 'medium' | 'high'; Off is never sent, so
    // those requests hash as before. An older app's "light edit look" counts as Low.
    ...(editPresets.normalizeLevel(body.variation) || (body.edit_look === true ? 'low' : null)
      ? { variation: editPresets.normalizeLevel(body.variation) || 'low' }
      : {}),
    // The Reddit format's full-width layout (BLUR_* below): sent only for Reddit clips, so Meme
    // requests hash as before. Its background (blur / black / white / colour) is chosen separately by
    // bg_type. An older app's blur_layout:'full' (a Blur clip) counts as Reddit.
    ...(body.format === 'reddit' || body.blur_layout === 'full' ? { format: 'reddit' } : {}),
    // The Twitch format (twitch_layout.js): facecam panel + gameplay panel filling the frame. Sent only for Twitch clips, so
    // Meme / Reddit requests hash as before. It has no background, so those fields are fixed and never make duplicate files.
    ...(body.format === 'twitch' ? {
      format: 'twitch',
      twitch: {
        ...(['side', 'circle', 'rounded'].includes(body.twitch?.variant) ? { variant: body.twitch.variant } : {}),
        ...(['top_left', 'top_right', 'bottom_left', 'bottom_right'].includes(body.twitch?.corner) ? { corner: body.twitch.corner } : {}),
      },
      bg_type: 'black', bg_custom_color: '#000000', blur_strength: 42,
    } : {}),
    // Auto-Edit's edit list (autoedit/): sent only when the feature is on and the list has something to render, so every other request hashes as before.
    ...(autoedit.isEnabled() && body.auto_edit && autoeditEdl.hasEffects(autoeditEdl.sanitizeEdl(body.auto_edit)) ? { auto_edit: autoeditEdl.sanitizeEdl(body.auto_edit) } : {}),
    ...(canvasLib.normalize(body.canvas) !== canvasLib.DEFAULT_CANVAS ? { canvas: canvasLib.normalize(body.canvas) } : {}),
    // The Podcast split (split_layout.js): two people stacked, each a crop around a face. Fills the frame, no background.
    ...(body.format === 'split2' ? { format: 'split2', split2: splitLayout.sanitize(body.split2), bg_type: 'black', bg_custom_color: '#000000', blur_strength: 42 } : {}),
  }
}

function trackedFollow() {
  return null
}


// ── The Blur layout (Round 115; the page's frontend/blurLayout.js places everything) ──
// Background: the clip scaled to fill the frame, heavily blurred, darkened and a little more
// saturated. Blurred at a quarter of the size and enlarged (the look of boxblur=40:4 at full size,
// measured against it, at a fraction of the cost); the colour step is done small too.
const BLUR_BG_SMALL_W = 270
const BLUR_BG_SMALL_H = 480
// The blur's strength is the Blur strength slider (0-100, the same curve as the preview,
// blurBackgroundParams): its sigma at 1080 wide becomes the radius of two box passes at quarter size
// (two passes of width w have sigma sqrt((w*w - 1) / 6)). The default strength 42 gives radius 11, close
// to the spec's boxblur=10:2. No blur at all when the strength is about 0.
function blurBackgroundBoxblur(strength) {
  const sigmaQuarter = blurBackgroundParams(strength).sigma / 4
  if (sigmaQuarter < 0.6) return ''
  const radius = Math.max(1, Math.min(60, Math.round((Math.sqrt(6 * sigmaQuarter * sigmaQuarter + 1) - 1) / 2)))
  return `boxblur=${radius}:2,`
}
const BLUR_BG_LOOK = 'eq=brightness=-0.22:saturation=1.3'
// Foreground: full width, sharp, with a very slow zoom from 1.00 to 1.06 over the whole clip. The
// frame is scaled a little over its width (+12 px, the spec's 1092 for 1080) so the zoomed frame is
// never smaller than the crop box at t=0. Its own sharpening and colour replace the light edit look.
const BLUR_ZOOM_GROWTH = 0.06
const BLUR_ZOOM_MARGIN = 12
const BLUR_FG_LOOK = 'unsharp=5:5:0.5,eq=contrast=1.06:saturation=1.12'

// Colour handling for exports. The RGB layers (the solid canvas colour, the overlay PNG) are
// converted to YUV with the BT.709 matrix players use for HD, and the file is tagged BT.709.
// Left to defaults, ffmpeg used BT.601 for them and tagged nothing, so colours drifted on playback
// (a #ff5a3d overlay came out as #ff673a).
// Composited at 4:2:0 on purpose: a 4:4:4 composite cleaned up coloured edges slightly but roughly
// doubled the filter cost of every export, which made downloads noticeably slower.
const YUV_CONVERT = 'out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int'
// Bumped whenever the export's look changes, so files cached under the old settings are not reused.
// q4: light quality enhancement on every download (see enhanceFilters).
// q5: the blurred background's colours fixed (they were washed out) and built at quarter size.
// q6: the faster encoder setting (veryfast / crf 16).
// q7: enhancement off by default (a request without `enhance` used to mean on).
const EXPORT_QUALITY_VERSION = 'q13'

// ── LIGHT QUALITY ENHANCEMENT ──
// A clip's download can get a gentle clean-up, all with ffmpeg's own free filters: a light
// denoise at the source size (takes off re-upload grain before it's enlarged), Lanczos scaling
// (keeps more detail than the default bicubic when a 480–720p clip is stretched to the frame),
// a contrast-adaptive sharpen (crisp edges without halos) and a small contrast/colour lift.
// Kept deliberately mild. Only the video itself, not the background, text, logo or subtitles.
// Off by default (it adds 30-45% to a download's render time on the slow server); switched on per
// clip in the editor (enhance: true).
let sharpenFilterPromise = null
function sharpenFilter() {
  // cas is in ffmpeg 5.0+; a mild luma-only unsharp does the same job on anything older. Both
  // sharpen brightness only: sharpening colour adds cost and nothing visible.
  if (!sharpenFilterPromise) {
    sharpenFilterPromise = runCommand('ffmpeg', ['-hide_banner', '-filters'], 15000)
      .then(({ stdout }) => (/\scas\s/.test(String(stdout)) ? 'cas=0.4:planes=1' : 'unsharp=5:5:0.45:5:5:0'))
      .catch(() => 'unsharp=5:5:0.45:5:5:0')
  }
  return sharpenFilterPromise
}
async function enhanceFilters(enabled) {
  if (!enabled) return { before: '', scaleFlags: '', after: '' }
  return {
    before: 'hqdn3d=1.5:1.5:4:4,',
    scaleFlags: ':flags=lanczos',
    after: `,${await sharpenFilter()},eq=contrast=1.03:saturation=1.06`,
  }
}
// Longest one download encode may run before it is stopped. 5 minutes was too short on a busy
// server: downloads were stopped just short of finishing, never saved, and every retry started
// from zero. An encode also keeps going when the browser gives up waiting, and is saved, so the
// next tap gets it at once.
const EXPORT_TIMEOUT_MS = 10 * 60 * 1000
// Longest an export waits for subtitle word timings before going ahead without them.
const CAPTION_WAIT_MS = 90000   // how long a preview or download waits for a clip's words (a first transcription can take a while)

// The blurred background's strength curve. MUST match frontend/blurBackground.js (blurSigma,
// blurZoom). 30% stronger than the preview's original blur up to 50%; above that it ramps up
// fast, so 100% is fully blurred. The zoom pushes the preview's faded blur edge out of view, and the
// download zooms the same so the two keep matching.
function blurBackgroundParams(strength) {
  const value = Math.min(100, Math.max(0, Number(strength) || 0))
  const sigma = 1.3 * (0.6933 * value + 0.044 * Math.max(0, value - 50) ** 2)
  return { sigma, zoom: Math.max(1.18, 1 + (4 * sigma) / 1080) }
}

// Threads for a background pre-warm, which takes no CPU slot: few enough that it can't flood the
// box with runnable threads even at nice 19. More didn't make it faster when measured: a 45 s clip
// took 18 s on 2 threads and 19.5 s on 4.
const PREWARM_THREADS = 2

// Coalesces concurrent /export/preview requests that would render the exact
// same output file. Keyed by outFilename (the cache-key-derived name), so a
// background pre-warm and the real click that follows it — or two rapid
// clicks — share one encode instead of each starting their own and fighting
// over the same CPU slots, which made both slower than either alone.
const inFlightExports = new Map()

// At most one background pre-warm server-wide. The Projects page asks to
// pre-warm every card on every load, for every user; left unbounded that kept
// both CPU slots busy with speculative encodes, and generation steps queued
// behind them (a ~3s frame extraction measured 169s).
let prewarmInFlight = false

// Renders in flight, by output name: whether they are still background work (a pre-warm nobody is
// waiting for) and their ffmpeg's pid once started. A pre-warm's ffmpeg runs at the lowest CPU
// priority, so the kernel gives generation steps, Whisper and real downloads the CPU first: it
// only starts on an idle server but can't be stopped, and on a slow server one took 195 s, while
// the clips being made beside it slowed to a crawl (a 3-8 s frame extraction took 143 s). A real
// click for the same file raises it back to normal (see the coalescing below).
const renderStates = new Map()

const app = express()

app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    // Any Vercel deployment (production + preview URLs) and the production domain.
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i,
    /^https:\/\/([a-z0-9-]+\.)?clippar\.online$/i,
    ...String(process.env.CORS_ORIGINS || process.env.ALLOW_ORIGINS || '')
      .split(',')
      .map(origin => origin.trim())
      .filter(Boolean),
  ],
  credentials: true,
}))
app.use(express.json({ limit: '50mb' }))
// For an app slot, its own login cookie stands in for rc_token (and the main app's is hidden),
// so every route that reads rc_token sees only this app's login.
app.use((req, res, next) => {
  const name = sessionCookieName(req)
  if (name !== 'rc_token') {
    const cookies = parseCookies(req.headers.cookie)
    req.headers.cookie = cookies[name] ? `rc_token=${encodeURIComponent(cookies[name])}` : ''
  }
  next()
})
app.use('/clips', express.static(CLIPS_DIR, {
  // The frontend (Vercel) and this API (its own domain) are cross-origin, and
  // the `download` attribute on an <a> tag is only honoured same-origin — so a
  // plain link click just navigates to/plays the video instead of saving it.
  // Content-Disposition is a server-set HTTP header, not a JS/CORS concern, so
  // it forces a real download regardless of origin, and lets the browser
  // stream straight to disk instead of the frontend having to fetch() the
  // whole file into memory first just to force-save it.
  // Scoped to .mp4 only — thumbnails (.jpg) under the same path still need to
  // load inline as <img>/poster sources, not force-download.
  setHeaders: (res, filePath) => {
    // Finished posts (posts/<id>/post_*.jpg) download too; their pictures load inline.
    if (filePath.endsWith('.mp4') || /[\\/]posts[\\/][0-9a-f]+[\\/]post_[\w]+\.jpg$/.test(filePath)) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`)
    }
  },
}))
app.use('/api/v2/repurpose', require('./repurpose_v2_router'))
// Meme posts: read the meme, polish its picture, render the finished 4:5 post (posts_router.js).
app.use('/api/posts', require('./posts_router'))
app.get('/health', (_req, res) => res.json({ status: 'healthy', service: 'reclipper' }))

// ── Auto-Edit (autoedit/): status + "Regenerate" (re-runs the plan + rules only, never the clipping) ──
app.get('/api/autoedit/status', asyncRoute(async (req, res) => {
  requireApprovedUser(req.get('authorization'), req.headers.cookie)
  res.json({ enabled: autoedit.isEnabled(), presets: Object.entries(PRESET_LABELS).map(([id, label]) => ({ id, label })) })
}))
// Plans one clip's Auto-Edit: its words (a failed or slow speech recognition only means the plan works from the loud moments and cuts alone), then
// the plan + rules. Returns { edl, source, timings } or null. `settings` are the account's choices (already merged with any request overrides).
async function planClipAutoEdit({ clipId, clip, filePath, settings, seed }) {
  const cacheDir = path.join(DATA_DIR, 'captions')
  const words = peekClipWords(clipId, filePath, cacheDir) || await Promise.race([
    getClipWords(clipId, filePath, cacheDir).catch(error => { console.warn('[autoedit] no words for the plan:', String(error.message || error).split('\n')[0].slice(0, 160)); return [] }),
    new Promise(resolve => setTimeout(() => resolve([]), 45000)),
  ])
  const format = clip.editor_payload?.format === 'reddit' || clip.editor_payload?.format === 'twitch' ? clip.editor_payload.format : 'meme'
  const made = await autoedit.generateForClip({
    filePath, words, format, split: clip.editor_payload?.twitch?.split, settings, seed: Number.isFinite(Number(seed)) ? Number(seed) : Math.floor(Math.random() * 4294967295),
    callJson: require('./repurpose_v2_ai').autoEditJsonCall(),
  })
  return made ? { edl: made.edl, source: made.source, timings: made.timings } : null
}

app.post('/api/autoedit/:clipId/plan', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  if (!autoedit.isEnabled()) throw httpError(404, 'Auto-Edit is not switched on')
  const { clip, filePath } = findClipFile(req.params.clipId, user)
  const body = req.body || {}
  const settings = autoedit.normalizeSettings({ ...autoedit.settingsFromUser(user), ...(body.preset ? { preset: body.preset } : {}), ...(body.intensity != null ? { intensity: Number(body.intensity) } : {}), ...(body.music != null ? { music: body.music } : {}), ...(body.visuals != null ? { visuals: body.visuals } : {}), ...(body.musicDb != null ? { musicDb: Number(body.musicDb) } : {}), enabled: true })
  const made = await planClipAutoEdit({ clipId: req.params.clipId, clip, filePath, settings, seed: body.seed })
  if (!made) throw httpError(500, 'Could not make an Auto-Edit for this clip')
  res.json(made)
}))

// R169: a download of a clip that has no edit list yet (every clip made before Auto-Edit was switched on, or one whose plan failed at creation)
// gets one made now, so "Auto-Edit on" is never a silent no. Skipped when the clip or the account has Auto-Edit off, when the clip already has
// a list, and for the background pre-warm. The list is kept on the clip, so the next download is identical and the editor shows it.
async function ensureAutoEditForExport(payload, matchedClip, user) {
  if (!autoedit.isEnabled() || payload.auto_edit || payload.background_prewarm) return null
  const ep = payload.editor_payload || matchedClip?.editor_payload || {}
  if (ep.autoEditOn === false) return null
  const settings = autoedit.settingsFromUser(user)
  if (!settings.enabled) return null
  // a list the clip already has is used as it is (a download that did not carry it, such as an older page's, still gets the effects)
  if (ep.autoEdit) {
    const kept = autoeditEdl.sanitizeEdl(ep.autoEdit)
    return autoeditEdl.hasEffects(kept) ? kept : null
  }
  const filePath = path.join(CLIPS_DIR, path.basename(matchedClip?.clip_url || ''))
  if (!matchedClip?.clip_url || !fs.existsSync(filePath)) return null
  const made = await planClipAutoEdit({ clipId: matchedClip.clip_id, clip: matchedClip, filePath, settings })
  const edl = made?.edl ? autoeditEdl.sanitizeEdl(made.edl) : null
  if (!edl || !autoeditEdl.hasEffects(edl)) return null
  const projects = readJson(PROJECTS_FILE, [])
  for (const project of projects) {
    const clip = (project.clips || []).find(item => item.clip_id === matchedClip.clip_id)
    if (clip) { clip.editor_payload = { ...(clip.editor_payload || {}), autoEdit: made.edl, autoEditOn: true }; writeJson(PROJECTS_FILE, projects); break }
  }
  return edl
}

// A clip's crop box inside its file (source_crop, set when generation didn't encode the crop),
// whole even pixels inside the file, or null.
function validSourceCrop(clip) {
  const crop = clip?.source_crop
  const fileW = Number(clip?.source_w)
  const fileH = Number(clip?.source_h)
  if (!crop || !(fileW > 0) || !(fileH > 0)) return null
  const [x, y, w, h] = [crop.x, crop.y, crop.w, crop.h].map(Number)
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 2 || h < 2) return null
  if (x + w > fileW || y + h > fileH) return null
  return { x, y, w, h }
}

// Finds a clip and the file it lives in, for the routes that work on a clip's video.
function findClipFile(clipId, user) {
  for (const project of readJson(PROJECTS_FILE, [])) {
    if (project.user_id != null && user && project.user_id !== user.id) continue
    for (const clip of project.clips || []) {
      if (clip.clip_id !== clipId) continue
      const filePath = path.join(CLIPS_DIR, path.basename(clip.clip_url || ''))
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        throw httpError(404, 'Clip file no longer on server')
      }
      return { clip, filePath }
    }
  }
  throw httpError(404, 'Clip not found in projects')
}

// R155: which clips get the caption-word re-timing (captions.js setRetimePolicy). Only Long-to-Short clips whose project video type is a
// talking one (clipper_map.retimeVideoType); Reclipper's own clips, Stream / gaming and every other type keep Whisper's own times.
function wordRetimeAllowed() {
  return false
}
setRetimePolicy(wordRetimeAllowed)

// Word-level timings for auto subtitles. The first request for a clip runs Whisper
// (tens of seconds); after that the words come from the cache.
app.get('/clips/:clipId/captions', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath } = findClipFile(req.params.clipId, user)
  const words = await getClipWords(req.params.clipId, filePath, path.join(DATA_DIR, 'captions'))
  res.json({ words })
}))

// R150: the face track of a clip (keyframes for the "Speaker" format's crop, three follow speeds). Made by the clip engine and cached per clip.
app.get('/clips/:clipId/facetrack', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath, clip } = findClipFile(req.params.clipId, user)
  try {
    // The crop's shape follows the output size (canvas.js), so the track is made for it; 9:16 unless the page asks for another.
    // R162: ?crop=1 (Speaker follow / Podcast split) measures the clip's smart-crop box instead of the whole file.
    const crop = req.query.crop === '1' ? validSourceCrop(clip) : null
    // R153: a Meme / Reddit box of any shape asks for its own aspect (rounded, so a few tracks cover every box).
    const wanted = Number(req.query.aspect)
    const aspect = Number.isFinite(wanted) && wanted >= 0.3 && wanted <= 3 ? Math.round(wanted * 100) / 100 : canvasLib.aspect(String(req.query.canvas || ''))
    const track = await faceTrack.getTrack({ clipId: req.params.clipId, filePath, userId: user.id, dir: path.join(DATA_DIR, 'facetracks'), aspect, crop })
    // Auto framing: the first track decides Speaker follow or Podcast split for the clip, once; the answer carries it.
    const autoFormat = resolveAutoFormat(req.params.clipId, faceTrack.decideAuto(track))
    res.json({ ok: true, track: faceTrack.publicTrack(track), ...(autoFormat ? { auto_format: autoFormat } : {}) })
  } catch (error) {
    console.warn('[facetrack]', req.params.clipId, error.message)
    res.status(error.unreachable ? 503 : 502).json({ ok: false, detail: error.unreachable ? 'The face tracker is not available right now.' : 'Could not follow the face in this clip.' })
  }
}))

// R150: who talks when in a clip (the Speaker format's "switch to who talks"): cuts to each speaker + the times to show the whole picture.
// Needs the clip engine with HF_TOKEN; when it cannot run the answer says why in `code` and the editor explains it.
app.get('/clips/:clipId/speakerswitch', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath, clip } = findClipFile(req.params.clipId, user)
  try {
    const crop = req.query.crop === '1' ? validSourceCrop(clip) : null
    const result = await faceTrack.getSwitch({ clipId: req.params.clipId, filePath, userId: user.id, dir: path.join(DATA_DIR, 'facetracks'), aspect: canvasLib.aspect(String(req.query.canvas || '')), crop })
    const { turns, ...rest } = result
    res.json({ ok: true, switch: rest })
  } catch (error) {
    console.warn('[speakerswitch]', req.params.clipId, error.code || '', error.message)
    const known = ['no_token', 'not_installed', 'model'].includes(error.code)
    res.status(error.unreachable ? 503 : known ? 503 : 502).json({
      ok: false,
      code: error.unreachable ? 'unreachable' : (known ? error.code : 'failed'),
      detail: known ? error.message : (error.unreachable ? 'The speaker detector is not available right now.' : 'Could not tell who is speaking in this clip.'),
    })
  }
}))

// R163: where the action is in a gameplay clip over time, for the Twitch gameplay window. ?cam=x,y,w,h (fractions) is the streamer's camera, ignored.
app.get('/clips/:clipId/actiontrack', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath } = findClipFile(req.params.clipId, user)
  try {
    const parts = String(req.query.cam || '').split(',').map(Number)
    const cam = parts.length === 4 && parts.every(v => Number.isFinite(v) && v >= 0 && v <= 1) && parts[2] > 0 && parts[3] > 0 ? parts.map(v => Math.round(v * 1000) / 1000) : null
    const track = await faceTrack.getAction({ clipId: req.params.clipId, filePath, userId: user.id, dir: path.join(DATA_DIR, 'facetracks'), cam })
    const { stamp, ...rest } = track
    res.json({ ok: true, track: rest })
  } catch (error) {
    console.warn('[actiontrack]', req.params.clipId, error.message)
    res.status(error.unreachable ? 503 : 502).json({ ok: false, detail: error.unreachable ? 'The action tracker is not available right now.' : 'Could not follow the action in this clip.' })
  }
}))

// R162: "Run smart crop" for a clip made before Speaker follow / the Podcast split were smart-cropped (or whose crop the clipper wants measured again):
// the same motion-box detection the Create page runs, stored as the clip's `source_crop` (the file is never touched). Not for rotated or
// non-square-pixel files (their crop box is applied while generating, see repurpose_v2_router cropLater).
app.post('/clips/:clipId/smartcrop', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath } = findClipFile(req.params.clipId, user)
  const { probeVideo, detectAndCrop } = require('./repurpose_v2_pipeline')
  const probe = await probeVideo(filePath)
  if (!probe.success) throw httpError(422, 'Could not read this video.')
  if (probe.rotation !== 0 || probe.square_pixels === false) throw httpError(422, 'This video is stored rotated, so it cannot be smart-cropped here.')
  const found = await detectAndCrop(filePath, null, probe, { encode: false, dryRun: true })
  if (!found.success) throw httpError(502, 'Smart crop failed. Try again.')
  const crop = found.cropped ? { x: found.crop_x, y: found.crop_y, w: found.crop_w, h: found.crop_h } : null
  const projects = readJson(PROJECTS_FILE, [])
  let saved = null
  for (const project of projects) {
    if (project.user_id != null && project.user_id !== user.id) continue
    for (const clip of project.clips || []) {
      if (clip.clip_id !== req.params.clipId) continue
      clip.source_w = probe.width
      clip.source_h = probe.height
      if (crop) clip.source_crop = crop
      else delete clip.source_crop
      clip.crop_detection = found.crop_detection
      saved = { source_crop: crop, source_w: probe.width, source_h: probe.height }
    }
  }
  if (!saved) throw httpError(404, 'Clip not found in projects')
  writeJson(PROJECTS_FILE, projects)
  res.json({ ok: true, cropped: Boolean(crop), ...saved, detection: found.crop_detection })
}))

// The Caption Kit's template list (id, name, description, default mode, tags) for the style picker.
app.get('/captions/templates', asyncRoute(async (req, res) => {
  requireApprovedUser(req.get('authorization'), req.headers.cookie)
  res.json({ templates: await captionKit.catalog(), modes: captionKit.MODES, default_template: captionKit.DEFAULT_TEMPLATE })
}))

const assCache = new Map() // words+look fingerprint -> .ass text (oldest first)
// The clip's subtitle file for the editor's live preview: the same .ass the download burns in, built at the
// final 1080x1920, so the page (a libass renderer on a canvas over the stage) shows what the export will.
// Empty (no words) is fine: a valid file with no lines.
app.post('/clips/:clipId/captions/ass', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath } = findClipFile(req.params.clipId, user)
  const kit = await captionKit.normalizeKit(req.body?.caption_kit)
  const rawWords = await Promise.race([
    getClipWords(req.params.clipId, filePath, path.join(DATA_DIR, 'captions')),
    new Promise((_, reject) => setTimeout(() => reject(httpError(504, 'The words of this clip are still being transcribed. Try again in a minute.')), CAPTION_WAIT_MS)),
  ])
  const clipSeconds = Number(await mediaDurationSeconds(filePath)) || Infinity
  const words = rawWords.filter(item => item.start < clipSeconds).map(item => ({ ...item, end: Math.min(item.end, clipSeconds) }))
  // The same words and look give the same file: remembered (small LRU), so reopening the tab or repeating a
  // choice costs no Python run.
  const cacheKey = crypto.createHash('sha1').update(JSON.stringify({ words, kit, canvas: canvasLib.normalize(req.body?.canvas), v: 2 })).digest('hex')   // (v 2: R164 subtitle sizes)
  const remembered = assCache.get(cacheKey)
  if (remembered !== undefined) {
    assCache.delete(cacheKey)
    assCache.set(cacheKey, remembered)
    res.json({ ass: remembered.ass, emoji: remembered.emoji, words: words.length, template: kit.template, mode: kit.mode, cached: true })
    return
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'))
  try {
    const builtAt = Date.now()
    const previewSize = canvasLib.size(req.body?.canvas)   // the clip's output size (9:16 unless it asked for another)
    const assFile = await captionKit.buildAssFile({ words, kit, width: previewSize.w, height: previewSize.h, dir })
    const ass = fs.readFileSync(assFile, 'utf8')
    const emoji = await captionKit.buildEmojiOverlays({ words, kit, width: previewSize.w, height: previewSize.h, dir })     // [] unless the look has auto emoji on
    assCache.set(cacheKey, { ass, emoji })
    while (assCache.size > 60) assCache.delete(assCache.keys().next().value)
    console.log(`[captions] Built ${kit.template}/${kit.mode || 'default'} for ${req.params.clipId} in ${Math.round((Date.now() - builtAt) / 100) / 10}s (${words.length} words)`)
    res.json({ ass, emoji, words: words.length, template: kit.template, mode: kit.mode })
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* already gone */ }
  }
}))

// A quick preview of the chosen subtitles: about 3 seconds of the clip (from its first spoken words), scaled
// to 540x960 with the kit's captions burned in at that size. The clip alone, not the full layout, so it is
// fast; one file per clip, replaced by the next preview.
const CAPTION_PREVIEW_SECONDS = 3
app.post('/clips/:clipId/captions/preview', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const { filePath } = findClipFile(req.params.clipId, user)
  await captionKit.ensureAssFilter()
  const kit = await captionKit.normalizeKit(req.body?.caption_kit)
  const rawWords = await Promise.race([
    getClipWords(req.params.clipId, filePath, path.join(DATA_DIR, 'captions')),
    new Promise((_, reject) => setTimeout(() => reject(httpError(504, 'The words of this clip are still being transcribed. Try again in a minute.')), CAPTION_WAIT_MS)),
  ])
  if (!rawWords.length) throw httpError(422, 'No speech was found in this clip, so there is nothing to preview subtitles on.')
  const startAt = Math.max(0, rawWords[0].start - 0.3)
  const words = rawWords
    .filter(item => item.end > startAt && item.start < startAt + CAPTION_PREVIEW_SECONDS)
    .map(item => ({ ...item, start: Math.max(0, item.start - startAt), end: Math.min(CAPTION_PREVIEW_SECONDS, item.end - startAt) }))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'))
  try {
    const assFile = await captionKit.buildAssFile({ words, kit, width: 540, height: 960, dir })
    const safeId = String(req.params.clipId).replace(/[^\w.-]/g, '_')
    const stamp = crypto.createHash('sha1').update(JSON.stringify({ words, kit })).digest('hex').slice(0, 8)
    const outName = `capprev_${safeId}.mp4`
    const tempOut = path.join(CLIPS_DIR, `capprev_${safeId}.tmp-${uuidHex(6)}.mp4`)
    const previewInputs = ['-i', filePath]
    const previewEmoji = await captionKit.buildEmojiOverlays({ words, kit, width: 540, height: 960, dir })
    const previewBase = 'scale=540:960:force_original_aspect_ratio=decrease,pad=540:960:(ow-iw)/2:(oh-ih)/2:color=black'
    let previewFilter
    if (previewEmoji.length) {
      const stage = captionKit.emojiStage({ overlays: previewEmoji, inputs: previewInputs, label: '[pv]' })
      previewFilter = ['-filter_complex', `[0:v]${previewBase}[pv]${stage.filter};${stage.label}${captionKit.assFilter(assFile)}[pvo]`, '-map', '[pvo]', '-map', '0:a?']
    } else {
      previewFilter = ['-vf', `${previewBase},${captionKit.assFilter(assFile)}`]
    }
    await runCommand('ffmpeg', [
      '-y', '-v', 'error', '-ss', startAt.toFixed(3), '-t', String(CAPTION_PREVIEW_SECONDS), ...previewInputs,
      ...previewFilter,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k',
      '-movflags', '+faststart', '-f', 'mp4', tempOut,
    ], 60000)
    fs.renameSync(tempOut, path.join(CLIPS_DIR, outName))
    res.json({ url: `/clips/${outName}?v=${stamp}`, start: Number(startAt.toFixed(2)), seconds: CAPTION_PREVIEW_SECONDS, template: kit.template, mode: kit.mode })
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* already gone */ }
  }
}))

// The automatic emoji pictures (Fluent Emoji 3D, MIT): small PNGs the editor preview draws over the stage.
app.get('/caption-emoji/:file', (req, res) => {
  const file = String(req.params.file || '')
  if (!/^[a-z0-9_]+\.png$/.test(file) || !fs.existsSync(captionKit.emojiPath(file))) return res.status(404).end()
  res.set('Cache-Control', 'public, max-age=604800, immutable')
  res.sendFile(captionKit.emojiPath(file))
})

// "Redo subtitles" (editor, Subtitles tab): transcribes the clip again with the current model,
// then the spelling fix and key-word picks. Runs in the background, since it takes about as
// long as making a clip; the editor polls GET for the outcome, then reloads the words.
const captionRedoJobs = new Map() // clip id -> { status: 'running' | 'done' | 'failed', ... }
app.post('/clips/:clipId/captions/redo', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const clipId = req.params.clipId
  const { filePath } = findClipFile(clipId, user)
  const running = captionRedoJobs.get(clipId)
  if (running?.status === 'running') {
    res.json(running)
    return
  }
  const job = { status: 'running', started_at: new Date().toISOString() }
  captionRedoJobs.set(clipId, job)
  const { refineCaptionWords } = require('./repurpose_v2_ai')
  redoClipWords(clipId, filePath, path.join(DATA_DIR, 'captions'), refineCaptionWords)
    .then(words => {
      job.status = 'done'
      job.word_count = words.length
      console.log(`[captions] Redid subtitles for ${clipId}: ${words.length} words`)
    })
    .catch(error => {
      job.status = 'failed'
      job.error = error.message
      console.error(`[captions] Redo failed for ${clipId}:`, error.message)
    })
  res.json(job)
}))

app.get('/clips/:clipId/captions/redo', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  findClipFile(req.params.clipId, user)
  res.json(captionRedoJobs.get(req.params.clipId) || { status: 'idle' })
}))

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'Reclipper API', version: '1.0.0' })
})

app.get('/health', (req, res) => {
  res.json({ status: 'ok' })
})

app.post('/auth/signup', asyncRoute(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase()
  const users = readJson(USERS_FILE, [])
  if (users.some(user => user.email === email)) {
    throw httpError(409, 'An account already exists for this email.')
  }
  const approved = isAdminEmail(email)
  const user = {
    id: `user_${uuidHex(10)}`,
    email,
    name: String(req.body.name || '').trim() || email.split('@', 1)[0],
    password_hash: passwordHash(String(req.body.password || '')),
    plan: 'Pro',
    status: approved ? 'approved' : 'pending',
    created_at: new Date().toISOString(),
  }
  users.push(user)
  writeJson(USERS_FILE, users)

  // Approved (admin) accounts get a session immediately. Everyone else is pending
  // until an admin approves them — no token, so they can't enter the tool yet.
  if (approved) {
    setSessionCookie(res, user.id)
    res.json(sessionFor(user))
  } else {
    res.json({ pending: true, message: 'Account created! An admin will review and approve it shortly.' })
  }
}))

app.post('/auth/signin', asyncRoute(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase()
  const users = readJson(USERS_FILE, [])
  const user = users.find(candidate => (
    candidate.email === email
    && candidate.password_hash === passwordHash(String(req.body.password || ''))
  ))
  if (!user) throw httpError(401, 'Invalid email or password.')

  // Gate unapproved accounts (grandfathered accounts with no status count as approved;
  // admin emails are always allowed).
  const status = userStatus(user)
  if (status !== 'approved') {
    throw httpError(403, status === 'rejected'
      ? 'Your account access has been declined. Please contact the admin.'
      : 'Your account is awaiting admin approval. You\'ll be able to sign in once approved.')
  }
  setSessionCookie(res, user.id)
  res.json(sessionFor(user))
}))

// Silent session revival: called on app boot when the frontend has no valid
// local token (e.g. localStorage was cleared/evicted). If the long-lived
// rc_token cookie is still valid, returns a fresh session; otherwise 401.
app.get('/auth/session', asyncRoute(async (req, res) => {
  const cookies = parseCookies(req.headers.cookie)
  const userId = cookies.rc_token
  if (!userId || userId === 'local-user') throw httpError(401, 'No session cookie.')
  const users = readJson(USERS_FILE, [])
  const user = users.find(candidate => candidate.id === userId)
  if (!user) throw httpError(401, 'Session no longer valid.')
  const status = userStatus(user)
  if (status !== 'approved') throw httpError(401, 'Account not approved.')
  // Refresh the cookie's expiry too, so regular use keeps it rolling forward.
  setSessionCookie(res, user.id)
  res.json(sessionFor(user))
}))

// Clears the long-lived login cookie. The frontend can't remove an HttpOnly
// cookie itself, so a real logout must call this — otherwise /auth/session
// would silently revive the "logged out" session on the next app open.
app.post('/auth/logout', (req, res) => {
  res.clearCookie(sessionCookieName(req), { httpOnly: true, secure: true, sameSite: 'none', path: '/' })
  res.json({ ok: true })
})

// ── ACCOUNT SETTINGS (cross-device saved defaults: logo, background, watermark,
// ratio, captions-enabled, bgColorPresets) ──
// One JSON blob per user, keyed by the exact same localStorage key names the
// frontend already uses (client.js) — stored as opaque strings, never parsed
// here. Merge-patch PUT so the frontend can save one preference at a time
// (each represents one deliberate user action) without clobbering the rest.
const ACCOUNT_SETTINGS_KEYS = [
  'rc_default_canvas',
  'rc_default_logo',
  'rc_default_bg',
  'rc_default_watermark',
  'rc_default_ratio',
  'rc_default_captions_enabled',
  // '0' = new clips start with their sound effects switched off (repurpose_v2_router.js).
  'rc_default_sfx_enabled',
  'rc_autoedit_enabled',
  'rc_autoedit_preset',
  'rc_autoedit_intensity',
  'rc_autoedit_music',
  'rc_autoedit_music_db',
  'rc_autoedit_visuals',
  // '0' = picking a video on the Create page doesn't auto-detect its text on screen (frontend only).
  'rc_default_detect_text',
  // '0' = new clips don't get the AI's bottom line (second text under the video; repurpose_v2_router.js).
  'rc_default_bottom_text',
  // Profile's "Red key words": 1–2 words of the text on screen in red on new clips (on unless '0').
  'rc_default_red_words',
  // The key words' colour (frontend highlightWords.js KEY_WORD_COLORS id: red, blue, yellow, violet…).
  'rc_default_key_word_color',
  // The edit variation preset for new downloads: 'off' | 'low' | 'medium' | 'high' (edit_presets.js).
  'rc_default_variation',
  // The subtitle style new clips start with (JSON { template, mode, overrides }; Caption Kit).
  'rc_default_caption_kit',
  // The default format for new clips ('meme' | 'reddit') and the Reddit format's own look (JSON:
  // bgType, bgColor, textStyle, textAlign, textSize); repurpose_v2_router.js initialEditorPayload.
  'rc_default_format',
  'rc_reddit_defaults',
  'rc_default_edit_look',
  // The starting size (stage px) of the text on screen and the bottom text for clips without their own.
  'rc_default_text_size',
  // R168: the defaults of each format (JSON { meme, reddit, twitch, speaker, split2 }; format_defaults.js).
  'rc_format_defaults',
  // '0' = new clips start without highlighted key words / without a progress bar.
  'rc_default_highlight_enabled',
  'rc_default_progress_enabled',
  // The account's own default colours for highlighted key words and the progress bar (hex).
  'rc_default_highlight_color',
  'rc_default_progress_color',
  'bgColorPresets',
  // Per-account extra instructions added on top of the AI prompts for new
  // clips (see repurpose_v2_ai.js withCustomInstructions). Server-only: the
  // frontend doesn't mirror these into localStorage.
  'rc_custom_overlay_prompt',
  'rc_custom_caption_prompt',
]
const CUSTOM_PROMPT_KEYS = new Set(['rc_custom_overlay_prompt', 'rc_custom_caption_prompt'])
const MAX_CUSTOM_PROMPT_CHARS = 20000
// The frontend caps the raw logo FILE at 2MB before base64-encoding it into a
// data: URL — base64 expands that by ~4/3, so the stored string can
// legitimately be ~2.7MB. 3MB gives headroom without accepting anything the
// frontend wouldn't have accepted itself.
const MAX_SETTINGS_VALUE_BYTES = 3 * 1024 * 1024

app.get('/account/settings', asyncRoute(async (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  res.json({ settings: user.settings || {} })
}))

app.put('/account/settings', asyncRoute(async (req, res) => {
  const authedUser = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const patch = req.body?.settings
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError(400, 'settings object is required')
  }
  const users = readJson(USERS_FILE, [])
  const account = users.find(candidate => candidate.id === authedUser.id)
  if (!account) throw httpError(404, 'Account not found')
  account.settings = account.settings || {}
  for (const key of ACCOUNT_SETTINGS_KEYS) {
    if (!(key in patch)) continue // merge-patch: omit a key to leave it untouched
    const value = patch[key]
    if (value === null) { delete account.settings[key]; continue } // explicit null clears
    if (typeof value !== 'string') throw httpError(400, `${key} must be a string or null`)
    if (Buffer.byteLength(value, 'utf8') > MAX_SETTINGS_VALUE_BYTES) {
      throw httpError(413, `${key} is too large to save`)
    }
    if (CUSTOM_PROMPT_KEYS.has(key)) {
      if (value.length > MAX_CUSTOM_PROMPT_CHARS) throw httpError(413, `Prompt is too long (max ${MAX_CUSTOM_PROMPT_CHARS} characters)`)
      if (!value.trim()) { delete account.settings[key]; continue } // empty = removed
    }
    account.settings[key] = value
  }
  writeJson(USERS_FILE, users)
  if (typeof patch.rc_default_logo === 'string' && patch.rc_default_logo.startsWith('data:image/')) {
    applyDefaultLogoToExistingClips(account.id)
  }
  res.json({ ok: true, settings: account.settings })
}))

// Setting a default logo also puts it on every clip of this account that has
// no custom logo of its own (clips with their own uploaded image keep it).
// A clip saved from the editor stores logo: null whenever it had no logo, so
// null counts as "no logo" here. Stores the small sentinel, never a copy of
// the image, so projects.json doesn't grow with it. editedAt is bumped so an
// older copy cached on a device can't win over this in pickFresherEdits.
function applyDefaultLogoToExistingClips(userId) {
  const { DEFAULT_LOGO_SENTINEL } = require('./repurpose_v2_router')
  const projects = readJson(PROJECTS_FILE, [])
  const now = Date.now()
  let changed = 0
  for (const project of projects) {
    if (project.user_id !== userId) continue
    for (const clip of project.clips || []) {
      const payload = clip.editor_payload && typeof clip.editor_payload === 'object' ? clip.editor_payload : {}
      if (typeof payload.logo === 'string' && payload.logo) continue // own logo, or already the default
      // logo: null = removed in the editor on purpose. Re-filling it whenever
      // the default was saved brought removed logos back.
      if ('logo' in payload) continue
      clip.editor_payload = { ...payload, logo: DEFAULT_LOGO_SENTINEL, editedAt: now }
      changed += 1
    }
  }
  if (changed) writeJson(PROJECTS_FILE, projects)
}

// ── ADMIN: user management (approve/reject signups) ──
// All routes require the caller to be an admin (email in ADMIN_EMAILS).

app.get('/admin/users', asyncRoute(async (req, res) => {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  const users = readJson(USERS_FILE, [])
  const list = users.map(user => ({
    id: user.id,
    email: user.email,
    name: user.name || user.email.split('@', 1)[0],
    status: userStatus(user),
    role: isAdminEmail(user.email) ? 'admin' : 'user',
    created_at: user.created_at || null,
  }))
  // Pending first, then newest.
  const rank = { pending: 0, rejected: 1, approved: 2 }
  list.sort((a, b) => (rank[a.status] - rank[b.status]) || String(b.created_at || '').localeCompare(String(a.created_at || '')))
  res.json({ users: list })
}))

function setUserStatus(req, res, nextStatus) {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  const targetId = req.params.id
  const users = readJson(USERS_FILE, [])
  const target = users.find(user => user.id === targetId)
  if (!target) throw httpError(404, 'User not found.')
  if (isAdminEmail(target.email)) throw httpError(400, 'Admin accounts cannot be changed.')
  target.status = nextStatus
  writeJson(USERS_FILE, users)
  res.json({ ok: true, id: targetId, status: nextStatus })
}

app.post('/admin/users/:id/approve', asyncRoute(async (req, res) => setUserStatus(req, res, 'approved')))
app.post('/admin/users/:id/reject', asyncRoute(async (req, res) => setUserStatus(req, res, 'rejected')))

// Lets an admin get a clipper back into their EXISTING account when they've
// forgotten their password (or it's just not working), instead of them signing
// up again as a brand-new account and losing their project history. Same
// admin-account protection as approve/reject/bulk-reset above.
app.post('/admin/users/:id/reset-password', asyncRoute(async (req, res) => {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  const newPassword = String(req.body.password || '')
  if (newPassword.length < 6) throw httpError(400, 'Password must be at least 6 characters.')
  const users = readJson(USERS_FILE, [])
  const target = users.find(user => user.id === req.params.id)
  if (!target) throw httpError(404, 'User not found.')
  if (isAdminEmail(target.email)) throw httpError(400, 'Admin accounts cannot be changed.')
  target.password_hash = passwordHash(newPassword)
  writeJson(USERS_FILE, users)
  res.json({ ok: true })
}))

// Bulk-reset: puts every non-admin user back to 'pending' in one action, so the
// admin can re-approve only the ones they want to keep. Admins are always skipped —
// same protection as the single-user reject route above.
app.post('/admin/users/bulk-reset', asyncRoute(async (req, res) => {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  const users = readJson(USERS_FILE, [])
  let count = 0
  for (const user of users) {
    if (isAdminEmail(user.email)) continue
    user.status = 'pending'
    count += 1
  }
  writeJson(USERS_FILE, users)
  res.json({ ok: true, reset: count })
}))

// ── SELF-DEPLOY (admin only) ──
// Lets the admin update the server from the Admin panel without SSH: pulls the
// latest main branch, installs dependencies, then exits the process — Docker's
// `restart: unless-stopped` immediately brings it back up on the new code.
// Only fixed commands run here; nothing from the request is ever executed.
//
// This works because docker-compose bind-mounts the host checkout over /app
// instead of the copy baked into the image, so the pull below changes the code
// the container actually runs. REPO_DIR points at the repository root (git lives
// there, not in backend/); it falls back to the old path so this still behaves
// sensibly if the mount is missing.
const updaterClient = require('./updater_client')
const REPO_DIR = process.env.REPO_DIR || path.resolve(BASE_DIR, '..')

app.get('/admin/version', asyncRoute(async (req, res) => {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  const version = await new Promise(resolve => {
    execFile('git', ['-C', REPO_DIR, 'log', '-1', '--format=%h %s (%cr)'], (err, stdout) => resolve(err ? 'unknown' : String(stdout).trim()))
  })
  // The Long-to-Short engine, best effort: is it reachable, and is it busy (an update waits for a busy engine).
  let engine = null
  try {
    const health = await require('./clipper_engine').engineJson('GET', '/api/health', 'admin', null, { timeoutMs: 3000 })
    engine = { connected: true, active: Number(health.active_jobs) || 0, queued: Number(health.queued_jobs) || 0 }
  } catch { engine = { connected: false } }
  res.json({ version, engine, updater: updaterClient.alive() ? 'alive' : 'missing' })
}))

// "Update Server" updates the WHOLE application (R144): with the updater container installed it asks that container to pull the code,
// restart this server and rebuild the Long-to-Short engine when its files changed, and the page follows /admin/deploy/status.
// Without the updater (not installed yet) it does what it always did: pull, install packages, restart this process.
app.post('/admin/deploy', asyncRoute(async (req, res) => {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  if (updaterClient.alive()) {
    try {
      const { id } = updaterClient.request()
      return res.json({ ok: true, mode: 'updater', id })
    } catch (error) {
      return res.status(error.status || 500).json({ ok: false, step: 'updater', detail: error.message })
    }
  }
  execFile('git', ['-C', REPO_DIR, 'pull', 'origin', 'main'], { timeout: 120000 }, (pullErr, pullOut, pullErrOut) => {
    if (pullErr) {
      return res.status(500).json({ ok: false, step: 'git pull', detail: String(pullErrOut || pullErr.message).slice(0, 500) })
    }
    execFile('npm', ['--prefix', BASE_DIR, 'install', '--omit=dev'], { timeout: 300000 }, (npmErr, npmOut, npmErrOut) => {
      if (npmErr) {
        return res.status(500).json({ ok: false, step: 'npm install', detail: String(npmErrOut || npmErr.message).slice(0, 500) })
      }
      res.json({ ok: true, mode: 'legacy', detail: String(pullOut).trim().slice(0, 300), restarting: true })
      // Give the response time to flush, then exit; Docker's restart policy starts us again on the new code.
      setTimeout(() => process.exit(0), 800)
    })
  })
}))

app.get('/admin/deploy/status', asyncRoute(async (req, res) => {
  requireAdmin(req.get('authorization'), req.headers.cookie)
  res.json(updaterClient.report())
}))

// Every clip with its own logo carries a full image copy (often the SAME logo
// again and again), which made the list tens of MB and Projects slow to load.
// With ?logo_refs=1 each image is sent once in `logos` and clips point at it
// with LOGO_REF_PREFIX + id; the app puts them back on arrival
// (expandProjectLogos in frontend/lib/client.js). Without it (an older cached
// app) the list is sent whole, as before.
const LOGO_REF_PREFIX = '__rc_logo_ref__:'
function withLogoRefs(projects) {
  const logos = {}
  const compact = projects.map(project => ({
    ...project,
    clips: (project.clips || []).map(clip => {
      const logo = clip?.editor_payload?.logo
      if (typeof logo !== 'string' || !logo.startsWith('data:')) return clip
      const id = crypto.createHash('sha1').update(logo).digest('hex').slice(0, 16)
      logos[id] = logo
      return { ...clip, editor_payload: { ...clip.editor_payload, logo: `${LOGO_REF_PREFIX}${id}` } }
    }),
  }))
  return { projects: compact, logos }
}

// gzip for the big JSON lists (no compression middleware is installed).
function sendJsonCompressed(req, res, body) {
  const json = JSON.stringify(body)
  res.type('application/json')
  res.set('Vary', 'Accept-Encoding')
  if (json.length < 2048 || !/\bgzip\b/.test(req.get('accept-encoding') || '')) return res.send(json)
  zlib.gzip(json, (err, buf) => {
    if (err) return res.send(json)
    res.set('Content-Encoding', 'gzip')
    res.send(buf)
  })
}

// default_logo rides along with the list: clips using the account default only
// store a marker, and resolving it from the device's own storage failed on the
// owner's iPhone home-screen app. One copy per response, not one per clip.
function sendProjectList(req, res) {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const projects = readJson(PROJECTS_FILE, []).filter(project => (
    project.user_id == null || project.user_id === user.id
  ))
  const defaultLogo = user.settings?.rc_default_logo || null
  if (String(req.query.logo_refs || '') === '1') {
    sendJsonCompressed(req, res, { ...withLogoRefs(projects), default_logo: defaultLogo })
  } else {
    sendJsonCompressed(req, res, { projects, default_logo: defaultLogo })
  }
}

app.get('/projects', sendProjectList)
app.get('/projects/library', sendProjectList)

// Does this file actually contain a playable media stream with a duration?
//
// Used to spot a truncated export sitting in the cache. A killed encode leaves a
// partial file: +faststart writes the moov atom last, so the bytes on disk have
// no index and no player will open them — which is exactly what a 200KB
// "downloaded" clip is. Cheap next to an encode, and it makes the fix retroactive
// for the broken files already on disk.
async function isPlayableMedia(filePath) {
  try {
    const { stdout } = await runCommand('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], 15000)
    return Number.parseFloat(String(stdout).trim()) > 0
  } catch {
    return false
  }
}

// A video's picture size: the clip's recorded size, else ffprobe.
// The size the filters see: ffmpeg turns a phone clip upright before any filter, so a rotated file's width and height swap.
async function displayVideoSize(filePath, clip) {
  try {
    const { stdout } = await runCommand('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', filePath], 15000)
    const stream = (JSON.parse(stdout).streams || [])[0] || {}
    const w = Number(stream.width)
    const h = Number(stream.height)
    let rotation = Number(stream.tags?.rotate || 0)
    for (const data of stream.side_data_list || []) if (data.rotation != null) rotation = Number(data.rotation)
    if (w > 0 && h > 0) return Math.abs(rotation) % 180 === 90 ? { w: h, h: w } : { w, h }
  } catch { /* fall back to what the clip says */ }
  return videoSize(filePath, clip)
}

async function videoSize(filePath, clip) {
  const w = Number(clip?.source_w)
  const h = Number(clip?.source_h)
  if (w > 0 && h > 0) return { w, h }
  try {
    const { stdout } = await runCommand('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', filePath], 15000)
    const [pw, ph] = String(stdout).trim().split('x').map(Number)
    if (pw > 0 && ph > 0) return { w: pw, h: ph }
  } catch { /* fall through */ }
  throw httpError(422, 'Could not read the video size for the Twitch layout.')
}

// The file's length in seconds, or 0 if it can't be read.
async function mediaDurationSeconds(filePath) {
  try {
    const { stdout } = await runCommand('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], 15000)
    const value = Number.parseFloat(String(stdout).trim())
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

// Whether the source has an audio track at all. The export's audio filter is not
// optional the way `-map 0:a?` is, so applying it to a silent clip fails the
// whole encode with "filtergraph ... fed from no input stream".
async function hasAudioStream(filePath) {
  try {
    const { stdout } = await runCommand('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_type',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], 15000)
    return String(stdout).trim() === 'audio'
  } catch {
    return false
  }
}

// Stable fingerprint of an export request: same settings in, same string out,
// regardless of the order the client happened to serialise its keys in. Only
// fields that change the rendered video are included — editor_payload is
// persisted alongside the clip but never affects a frame, and background_prewarm
// only says WHO is asking, not what to render — including either would miss the
// cache every time the editor state moved, or make a pre-warm and the click that
// follows it land on two different cache files for identical settings.
const EXPORT_CACHE_KEY_EXCLUDED_FIELDS = new Set(['editor_payload', 'background_prewarm'])
function exportCacheKey(payload) {
  const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable)
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((out, key) => {
        if (!EXPORT_CACHE_KEY_EXCLUDED_FIELDS.has(key)) out[key] = stable(value[key])
        return out
      }, {})
    }
    return value
  }
  return crypto.createHash('sha256').update(JSON.stringify(stable(payload))).digest('hex').slice(0, 16)
}

// Best-effort removal of a deleted project's clip/thumb files from disk — without
// this, deletes only drop the JSON record and the videos leak storage forever.
// basename() strips any path segments so only files directly in CLIPS_DIR can go.
function removeProjectFiles(project) {
  for (const clip of project?.clips || []) {
    for (const url of [clip.clip_url, clip.thumb_url]) {
      const name = path.basename(String(url || ''))
      if (!name || name === '.' || name === '..') continue
      try { fs.unlinkSync(path.join(CLIPS_DIR, name)) } catch { /* already gone */ }
    }
    // Rendered downloads too. These are named export_<clip_id>_<hash>.mp4 and
    // there can be several per clip (one per distinct set of export settings),
    // so they are matched by prefix rather than tracked on the clip record.
    // Nothing used to delete them at all, so every download leaked a full-size
    // MP4 forever.
    const clipId = String(clip.clip_id || '').replace(/[^\w.-]/g, '_')
    if (!clipId) continue
    try {
      for (const name of fs.readdirSync(CLIPS_DIR)) {
        if (name.startsWith(`export_${clipId}_`) && name.endsWith('.mp4')) {
          try { fs.unlinkSync(path.join(CLIPS_DIR, name)) } catch { /* already gone */ }
        }
      }
    } catch { /* clips dir unreadable — nothing to reclaim */ }
  }
}

// Clips are disposable — they exist to be downloaded, not archived — and nothing
// ever removed them, so storage grew without bound. The Projects header has long
// claimed projects are auto-deleted; this is what finally makes that true.
const PROJECT_RETENTION_DAYS = 7

// Everything else that used to fill the disk: temp work folders, old download copies, files no
// project points to, and a low-space safety net. See storage_cleanup.js.
const storage = createStorageCleanup({
  clipsDir: CLIPS_DIR,
  oldFileDirs: [path.join(DATA_DIR, 'captions'), path.join(STORAGE_DIR, 'repurpose_outputs')],
  retentionDays: PROJECT_RETENTION_DAYS,
  // A clip still being made keeps its work folder, however long it has been queued.
  isActiveTemp: (name) => {
    const match = /^repurpose_v2_([0-9a-f]+)_/.exec(name)
    if (!match) return false
    const job = require('./repurpose_v2_router').JOBS[match[1]] || jobs[match[1]]
    return Boolean(job) && !['done', 'failed'].includes(job.status)
  },
  // Clip videos and thumbnails a project still points to.
  filesInUse: () => {
    const names = new Set()
    for (const project of readJson(PROJECTS_FILE, [])) {
      for (const clip of project?.clips || []) {
        for (const url of [clip.clip_url, clip.thumb_url]) if (url) names.add(path.basename(String(url)))
      }
    }
    return names
  },
})

// Job records were never removed, and that file is read and JSON-parsed
// synchronously on EVERY poll of /api/v2/repurpose/jobs — once every 3 seconds
// per open tab — as well as on every progress update. Parsing blocks the event
// loop, so an ever-growing jobs.json makes every other request queue behind it:
// the processing card takes longer to appear, finished clips take longer to
// list, and it degrades steadily rather than being bad from the start.
// Bounded two ways: by age (matching project retention — a job outlives its
// project for no reason) and by count, so a burst can't blow it up between
// sweeps.
const MAX_RETAINED_JOBS = 200

function sweepExpiredJobs() {
  try {
    const cutoff = Date.now() - PROJECT_RETENTION_DAYS * 24 * 60 * 60 * 1000
    const persisted = readJson(JOBS_FILE, {})
    const entries = Object.entries(persisted)

    // A job still in flight is never pruned whatever its age or the cap —
    // dropping its record mid-run would strand the client polling for it.
    const terminal = new Set(['done', 'failed', 'interrupted'])
    const unfinished = entries.filter(([, job]) => !terminal.has(job?.status))
    const finished = entries.filter(([, job]) => terminal.has(job?.status))

    const fresh = finished.filter(([, job]) => {
      const createdAt = Date.parse(job?.created_at || '')
      // Unknown age: keep it rather than guess, the count cap still bounds it.
      return !Number.isFinite(createdAt) || createdAt >= cutoff
    })

    // Newest first, then cap. Undated jobs sort last and are dropped first.
    fresh.sort(([, a], [, b]) => String(b?.created_at || '').localeCompare(String(a?.created_at || '')))
    const retained = [...unfinished, ...fresh.slice(0, MAX_RETAINED_JOBS)]
    if (retained.length === entries.length) return

    const next = {}
    for (const [jobId, job] of retained) next[jobId] = job
    writeJson(JOBS_FILE, next)
    // Keep the in-memory copy in step so it can't grow unbounded either.
    for (const jobId of Object.keys(jobs)) {
      if (!next[jobId]) delete jobs[jobId]
    }
    console.log(`[cleanup] Pruned ${entries.length - retained.length} job record(s), ${retained.length} retained`)
  } catch (error) {
    console.error('[cleanup] Job retention sweep failed (non-fatal):', error.message)
  }
}

function sweepExpiredProjects() {
  try {
    const cutoff = Date.now() - PROJECT_RETENTION_DAYS * 24 * 60 * 60 * 1000
    const kept = []
    const expired = []
    for (const project of readJson(PROJECTS_FILE, [])) {
      const createdAt = Date.parse(project?.created_at || '')
      // An unparsable or missing timestamp means we can't tell its age — keep it
      // rather than risk deleting something we shouldn't.
      if (Number.isFinite(createdAt) && createdAt < cutoff) expired.push(project)
      else kept.push(project)
    }
    if (!expired.length) return
    // Delete the files FIRST. Deleting needs no free space and actively
    // creates it, whereas writeJson (temp file + rename) needs free space to
    // even start — if the disk were already full, writing the trimmed list
    // first would throw before the space-freeing deletes ever ran, so the
    // one sweep meant to rescue a full disk would deadlock at the exact
    // moment it's needed most.
    expired.forEach(removeProjectFiles)
    writeJson(PROJECTS_FILE, kept)
    console.log(`[cleanup] Removed ${expired.length} project(s) older than ${PROJECT_RETENTION_DAYS} days`)
  } catch (error) {
    // Never let a cleanup problem take the API down.
    console.error('[cleanup] Project retention sweep failed (non-fatal):', error.message)
  }
}

app.delete('/projects/:projectId', (req, res, next) => {
  try {
    const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
    const projects = readJson(PROJECTS_FILE, [])
    const kept = []
    const removed = []
    for (const project of projects) {
      const canDelete = project.project_id === req.params.projectId
        && (project.user_id == null || project.user_id === user.id)
      if (canDelete) removed.push(project)
      else kept.push(project)
    }
    if (!removed.length) throw httpError(404, 'Project not found')
    writeJson(PROJECTS_FILE, kept)
    removed.forEach(removeProjectFiles)
    res.json({ deleted: req.params.projectId })
  } catch (error) {
    next(error)
  }
})

app.post('/projects/bulk-delete', (req, res) => {
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const wanted = new Set(req.body.project_ids || [])
  const deleted = []
  const removedProjects = []
  const kept = []
  for (const project of readJson(PROJECTS_FILE, [])) {
    const canDelete = wanted.has(project.project_id) && (
      project.user_id == null || project.user_id === user.id
    )
    if (canDelete) { deleted.push(project.project_id); removedProjects.push(project) }
    else kept.push(project)
  }
  writeJson(PROJECTS_FILE, kept)
  removedProjects.forEach(removeProjectFiles)
  res.json({ deleted })
})

// Finds a clip by id across every project and persists editor_payload onto it
// in PROJECTS_FILE. Shared by /export/preview (persists as a side effect of
// rendering) and /export/save-draft (persists ONLY — no ffmpeg, no CLIPS_DIR
// touch), so both routes agree on exactly what "saving an edit" means.
//
// A write failure here is deliberately non-fatal to the caller: a render or a
// download should never be blocked by a save-path issue. Callers get back
// whether the clip was found and whether the write actually succeeded, so they
// can decide what to tell the client rather than silently claiming success.
// Same mapping as frontend/formats.js clipperFormat: meme | blur (= reddit) | twitch (only with its facecam box; older baked Twitch clips stay meme).
function clipperFormatOf(clip) {
  const map = { meme: 'meme', blur: 'reddit', reddit: 'reddit', twitch: 'twitch', speaker: 'speaker', split2: 'split2', auto: 'auto' }
  const mapped = map[clip?.clipper?.format] || (['meme', 'reddit', 'twitch', 'speaker', 'split2', 'auto'].includes(clip?.format) ? clip.format : null)
  if (mapped === 'twitch' && !clip.twitch) return 'meme'
  return mapped
}

// One-time repair on start: Clipper clips imported before the format was stored on the clip (and clips an old editor session stamped
// "meme") get their project's format back, with a fresh edit stamp so no older device copy outranks it.
function backfillClipperFormats() {
  return
}

// R156: a Clipper "Blur + hook" clip is meant to have a blurred background. Until now it took Profile's Reddit default, so an account whose default
// was black got black clips (editor, card and export agree on black, which is why it looked like an export bug). Put blur back on those clips
// (only a plain black; white / colour look like a choice), with a fresh edit stamp so no older device copy outranks it.
function repairBlurBackgrounds() {
  try {
    const projects = readJson(PROJECTS_FILE, [])
    let changed = 0
    for (const project of projects) {
      for (const clip of project.clips || []) {
        if (clip.analysis_source !== 'clipper' || clip.clipper?.format !== 'blur') continue
        const payload = clip.editor_payload || {}
        if (payload.format !== 'reddit' || payload.bgType !== 'black') continue
        clip.background_type = 'blur'
        clip.editor_payload = { ...payload, bgType: 'blur', editedAt: Date.now() }
        changed += 1
      }
    }
    if (changed) { writeJson(PROJECTS_FILE, projects); console.log(`[clipper] Put the blurred background back on ${changed} Blur clip(s)`) }
  } catch (error) {
    console.warn('[clipper] Blur background repair skipped:', error.message)
  }
}

// R157: Auto framing was removed (it looked the same as Speaker follow). A clip made with it becomes the layout it had resolved to
// (Podcast split or Speaker follow), with a fresh edit stamp so no older device copy outranks it.
function migrateAutoClips() {
  try {
    const projects = readJson(PROJECTS_FILE, [])
    let changed = 0
    for (const project of projects) {
      for (const clip of project.clips || []) {
        const payload = clip.editor_payload || {}
        const isAuto = clip.format === 'auto' || payload.format === 'auto' || clip.clipper?.format === 'auto'
        if (!isAuto) continue
        const pick = value => (value === 'speaker' || value === 'split2' ? value : null)
        const concrete = pick(payload.autoFormat) || pick(clip.auto_format) || 'speaker'
        clip.format = concrete
        if (clip.clipper?.format === 'auto') clip.clipper = { ...clip.clipper, format: concrete }
        const { autoFormat, ...rest } = payload
        clip.editor_payload = {
          ...rest, format: concrete, editedAt: Date.now(),
          ...(concrete === 'split2' && !rest.split2 ? { split2: clip.split2 || { zoom: 3, swap: false } } : {}),
          ...(concrete === 'speaker' && !rest.speaker ? { speaker: clip.speaker || { follow: 'face', lockX: 0.5, speed: 'normal' } } : {}),
        }
        changed += 1
      }
    }
    if (changed) { writeJson(PROJECTS_FILE, projects); console.log(`[formats] Auto framing clips moved to Speaker follow / Podcast split: ${changed}`) }
  } catch (error) {
    console.warn('[formats] Auto framing migration skipped:', error.message)
  }
}

// R148: Clipper clips no longer get a bottom text by themselves; take back the one earlier versions added to untouched clips.
function removeAutoClipperBottomText() {
  return
}

// A clip made with the Auto framing format (stored format 'auto') gets its concrete layout from its first face track and keeps it:
// returns the clip's auto_format ('speaker' | 'split2'), or '' for a clip that is not an Auto clip.
function resolveAutoFormat(clipId, decided) {
  const projects = readJson(PROJECTS_FILE, [])
  for (const project of projects) {
    for (const clip of project.clips || []) {
      if (clip.clip_id !== clipId) continue
      const isAuto = clip.format === 'auto' || clip.editor_payload?.format === 'auto' || clip.clipper?.format === 'auto'
      if (!isAuto) return ''
      if (!clip.auto_format) {
        clip.auto_format = decided
        try { writeJson(PROJECTS_FILE, projects) } catch (error) { console.warn('[auto framing] could not save the choice:', error.message) }
      }
      return clip.auto_format
    }
  }
  return ''
}

function persistClipEditorPayload(clipId, editorPayload) {
  if (!editorPayload || typeof editorPayload !== 'object') return { found: false, saved: false }
  const projects = readJson(PROJECTS_FILE, [])
  let matchedClip = null
  for (const project of projects) {
    for (const clip of project.clips || []) {
      if (clip.clip_id === clipId) { matchedClip = clip; break }
    }
    if (matchedClip) break
  }
  if (!matchedClip) return { found: false, saved: false }
  try {
    // A Clipper clip keeps the format its project was made with, whatever an editor session sent back.
    if (matchedClip.analysis_source === 'clipper') {
      const forced = clipperFormatOf(matchedClip)
      if (forced) {
        editorPayload.format = forced
        if (forced === 'twitch' && matchedClip.twitch && !editorPayload.twitch) editorPayload.twitch = matchedClip.twitch
      }
    }
    matchedClip.editor_payload = editorPayload
    writeJson(PROJECTS_FILE, projects)
    return { found: true, saved: true }
  } catch (error) {
    console.error('[persistClipEditorPayload] Failed to persist editor_payload (non-fatal):', error.message)
    return { found: true, saved: false, error: error.message }
  }
}

// Pure metadata save: writes the editor's current draft onto the clip with NO
// render and no CLIPS_DIR touch, so it stays cheap enough for the editor to
// call on every autosave tick — unlike /export/preview, which always does a
// real render/cache lookup even when nothing about the video itself changed.
app.post('/export/save-draft', asyncRoute(async (req, res) => {
  requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const clipId = String(req.body?.clip_id || '')
  if (!clipId) throw httpError(400, 'clip_id is required')
  const result = persistClipEditorPayload(clipId, req.body?.editor_payload)
  if (!result.found) throw httpError(404, 'Clip not found in projects')
  // Unlike /export/preview (which must never block a render/download on a
  // save-path issue), saving IS this route's entire purpose — a write
  // failure here has no other value to fall back on, so it must be an
  // unambiguous HTTP failure, not a 200 the caller has to remember to check.
  if (!result.saved) {
    throw httpError(500, result.error ? `Failed to save draft: ${result.error}` : 'Failed to save draft')
  }
  res.json({ ok: true })
}))

// Whether a background pre-warm would be accepted right now (the same check /export/preview makes).
// The Projects page asks this before sending a pre-warm, so a busy server costs a tiny request
// instead of an upload of the card's overlay image, and a skipped card can wait and try again.
function prewarmAvailable() {
  return !prewarmInFlight && isIdleForBackgroundWork() && !storage.isDiskLow()
}

app.get('/export/prewarm-status', asyncRoute(async (req, res) => {
  requireApprovedUser(req.get('authorization'), req.headers.cookie)
  res.json({ ready: prewarmAvailable() })
}))

app.post('/export/preview', asyncRoute(async (req, res) => {
  const prewarm = { owned: false }
  try {
    await exportPreview(req, res, prewarm)
  } finally {
    // Released only once this request's work is over, including an encode it started or joined.
    // It used to be released when the HTTP response closed: a browser that left the page closed it
    // while the encode carried on, so pre-warm encodes piled up (two at once on the server).
    if (prewarm.owned) prewarmInFlight = false
  }
}))

async function exportPreview(req, res, prewarm) {
  requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const payload = withExportPreviewDefaults(req.body || {})
  // Where a download's time goes, logged once per export and returned as `timing`, so a slow
  // download can be read straight off the server log instead of guessed at.
  const requestStart = Date.now()
  const timing = { words_s: 0, slot_wait_s: 0, encode_s: 0 }
  const seconds = ms => Math.round(ms / 100) / 10

  // Pre-warm is purely speculative, so it only ever uses a genuinely idle box —
  // its low priority alone isn't enough, since a pre-warm that already holds a
  // slot can't be preempted when a generation or a real click arrives. Skipped
  // pre-warms cost nothing: the click just renders on demand at priority 0.
  if (payload.background_prewarm) {
    // Nor while the disk is low: a pre-warm only adds another download copy.
    if (!prewarmAvailable()) {
      res.json({ skipped: true })
      return
    }
    prewarmInFlight = true
    prewarm.owned = true
  }

  const projects = readJson(PROJECTS_FILE, [])
  let sourceFilename = null
  let matchedClip = null

  for (const project of projects) {
    for (const clip of project.clips || []) {
      if (clip.clip_id === payload.clip_id) {
        sourceFilename = path.basename(clip.clip_url || '')
        matchedClip = clip
        break
      }
    }
    if (sourceFilename) break
  }

  if (!sourceFilename) throw httpError(404, 'Clip not found in projects')

  // Persist the editor's full edit state onto the clip so reopening the project
  // restores every change (text, layout, colors, captions, logo, transforms).
  let editorPayloadSaveFailed = false
  if (payload.editor_payload) {
    const persisted = persistClipEditorPayload(payload.clip_id, payload.editor_payload)
    editorPayloadSaveFailed = persisted.found && !persisted.saved
  }

  // R169: a clip with no Auto-Edit list yet gets one now (see ensureAutoEditForExport), before the download's cache key is made.
  try {
    const lazy = await ensureAutoEditForExport(payload, matchedClip, requireApprovedUser(req.get('authorization'), req.headers.cookie))
    if (lazy) payload.auto_edit = lazy
  } catch (error) {
    console.warn('[autoedit] could not make an edit for this download:', String(error.message || error).slice(0, 160))
  }
  // Every success response below goes through this instead of res.json directly,
  // so a save failure is never hidden behind what looks like a clean success —
  // the render/download still proceeds either way, this only flags it.
  // Why the subtitles were left off this download (set while they are built), so the page can say so.
  let captionsProblem = ''
  const respond = extra => res.json({
    ...extra,
    ...(editorPayloadSaveFailed ? { editor_payload_save_failed: true } : {}),
    ...(captionsProblem ? { captions_problem: captionsProblem } : {}),
  })
  const filePath = path.join(CLIPS_DIR, sourceFilename)
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw httpError(404, 'Clip file no longer on server — this happens when the server restarts without a persistent disk. Add a Render disk at /var/data and re-upload your video.')
  }

  // Fast-path: if this is a simple download with no overlay image and the background
  // settings match the original clip, just stream the clip directly (already encoded).
  // This saves a full re-encode for unchanged downloads.
  const isDefaultTransform = !payload.video_transform || (
    payload.video_transform.x === 0
    && payload.video_transform.y === 0
    && payload.video_transform.w === 1080
    && payload.video_transform.h === 1920
  )
  const backgroundsMatch = (
    payload.bg_type === (matchedClip.background_type || 'black')
    && (payload.bg_type !== 'blur' || payload.blur_strength === (matchedClip.blur_opacity ?? 0.5) * 100)
    && (payload.bg_type !== 'custom' || payload.bg_custom_color === matchedClip.background_color)
  )
  // The clip's crop box when its file wasn't cropped at generation (repurpose_v2_router.js
  // cropLater): the video is cropped here first, so everything below sees exactly what an
  // already-cropped file would have given. Ignored unless it fits inside the file.
  const twitch = payload.format === 'twitch'
  const speaker = payload.format === 'speaker'   // R150: the crop follows the face; like Twitch it fills the frame and has no background
  const duo = payload.format === 'split2'        // R150: the Podcast split, also a full-frame picture
  // (a clip whose file size was never stored is measured here instead of silently skipping its crop)
  let cropClip = matchedClip
  if (matchedClip?.source_crop && !(Number(matchedClip.source_w) > 0 && Number(matchedClip.source_h) > 0)) {
    try { const size = await displayVideoSize(filePath, null); cropClip = { ...matchedClip, source_w: size.w, source_h: size.h } } catch { /* no crop */ }
  }
  // Twitch ignores the crop (its camera box is on the whole frame; generation makes none for it) and so does follow people. R162: Speaker follow and
  // the Podcast split are smart-cropped first: they reframe the cropped picture, so the layouts below see the crop's size, not the file's.
  const sourceCrop = twitch || payload.follow ? null : validSourceCrop(cropClip)
  // The output size: 1080x1920 unless the clip asked for another canvas (canvas.js).
  const OUT = canvasLib.size(payload.canvas)
  if (!twitch && !speaker && !duo && !sourceCrop && isDefaultTransform && backgroundsMatch && !payload.overlay_image && payload.text_hidden && !payload.enable_captions && !payload.sound_effects && !payload.progress_bar && !payload.variation && !payload.enhance && !payload.auto_edit && !payload.follow && payload.format !== 'reddit' && !payload.canvas) {
    respond({ url: matchedClip.clip_url, filename: sourceFilename })
    return
  }

  const inputs = ['-i', filePath]
  let filterComplex = ''
  // The video as the chains below read it: the file itself, or its crop box.
  let bgSource = '[0:v]'
  let fgSource = '[0:v]'
  if (sourceCrop) {
    const crop = `crop=${sourceCrop.w}:${sourceCrop.h}:${sourceCrop.x}:${sourceCrop.y}`
    if (payload.bg_type === 'blur') {
      filterComplex += `[0:v]${crop},split=2[srcbg][srcfg];`
      bgSource = '[srcbg]'
      fgSource = '[srcfg]'
    } else {
      filterComplex += `[0:v]${crop}[srcfg];`
      fgSource = '[srcfg]'
    }
  }
  let mapLabel = '[composite]'
  let twitchSplit = 0.72

  // The Reddit format (frontend formats.js): full-width video with a slow zoom. Its background is
  // whatever bg_type says; only Blur uses the blurred copy of the video.
  const blurLayout = payload.format === 'reddit'
  const smallW = Math.round(OUT.w / 4 / 2) * 2   // the blurred background is made at a quarter of the size (270x480 for 1080x1920)
  const smallH = Math.round(OUT.h / 4 / 2) * 2
  console.log(`[export] ${payload.clip_id}: format=${payload.format || 'meme'} bg=${twitch || speaker || duo ? 'none (fills the frame)' : payload.bg_type}${payload.bg_type === 'blur' ? ` strength=${payload.blur_strength}` : ''}`)
  if (twitch || speaker || duo) {
    // no background: the picture fills the whole frame
  } else if (blurLayout && payload.bg_type === 'blur') {
    filterComplex += (
      `${bgSource}scale=${smallW}:${smallH}:force_original_aspect_ratio=increase,`
      + `crop=${smallW}:${smallH},${blurBackgroundBoxblur(payload.blur_strength ?? 42)}${BLUR_BG_LOOK},`
      + `scale=${OUT.w}:${OUT.h}:flags=bicubic,format=yuv420p[bg];`
    )
  } else if (payload.bg_type === 'blur' && !blurLayout) {
    const { sigma, zoom } = blurBackgroundParams(payload.blur_strength ?? 42)
    // Reproduce the editor preview's blur layer (frontend/blurBackground.js):
    //   object-fit: cover + transform: scale(zoom)   -> cover, zoom and re-crop
    //   filter: blur(...) brightness(0.84)           -> gblur + colour levels x0.84
    //   overlay: rgba(8,13,20,0.22)                  -> blended into the same colour levels
    //
    // Built at a quarter of the frame size and enlarged at the end. A blur this strong has no
    // detail a quarter-size frame can't hold (checked against a full-size render: 43-45 dB, no
    // visible difference), and the full-size version was most of a download's time: a 15 s
    // clip spent 26 s on this background alone, 4 s now.
    //
    // The darkening and the tint are one colour-levels step: out = in x 0.84 x 0.78 + tint x 0.22.
    // The tint used to be a drawbox, which ffmpeg ran after converting back to video colours,
    // and there it blended the colour channels wrongly: backgrounds came out washed out
    // (yellow 253,253,0 became 153,161,81 instead of the preview's 167,167,4).
    const BLUR_DOWNSCALE = 4
    const bgW = Math.round(OUT.w / BLUR_DOWNSCALE / 2) * 2   // whole, even sizes (1350 / 4 is not a whole number)
    const bgH = Math.round(OUT.h / BLUR_DOWNSCALE / 2) * 2
    const keep = 0.84 * (1 - 0.22)
    const tintLevels = ['r', 'g', 'b'].map((channel, index) => {
      const low = ([8, 13, 20][index] * 0.22) / 255
      return `${channel}omin=${low.toFixed(4)}:${channel}omax=${(low + keep).toFixed(4)}`
    }).join(':')
    filterComplex += (
      `${bgSource}scale=${bgW}:${bgH}:force_original_aspect_ratio=increase,`
      + `crop=${bgW}:${bgH},`
      + `scale=${Math.round((bgW * zoom) / 2) * 2}:${Math.round((bgH * zoom) / 2) * 2},`
      + `crop=${bgW}:${bgH},`
      // Darkened and tinted before the blur (both are linear, so the order doesn't change the
      // colours), then blurred and enlarged at 16 bits and brought down to 8 with dithering. Done
      // at 8 bits, a smooth blurred gradient was rounded into wide flat steps (visible banding,
      // flat runs of 50-300 px); this costs no measurable time.
      + `colorlevels=${tintLevels},`
      + 'format=yuv444p16le,'
      // steps=3: gblur's default single step blurs about 20% less than the radius asked for, so
      // the download came out weaker than the preview.
      + `gblur=sigma=${(sigma / BLUR_DOWNSCALE).toFixed(2)}:steps=3,`
      + `scale=${OUT.w}:${OUT.h}:flags=bicubic,format=yuv420p[bg];`
    )
  } else {
    let colorHex = '#0f1116'
    if (payload.bg_type === 'white') colorHex = '#ffffff'
    else if (payload.bg_type === 'custom') colorHex = payload.bg_custom_color || '#000000'
    // Generated at 1 fps, colour-converted, then repeated up to 30 fps. The frame
    // never changes, but generating it at r=30 re-ran the accurate BT.709
    // conversion on a full 1080x1920 frame for every output frame — measured at
    // ~65% of a whole export's time. Output is byte-identical (framemd5-checked).
    filterComplex += `color=c=0x${colorHex.replace(/^#/, '')}:s=${OUT.w}x${OUT.h}:r=1,scale=${YUV_CONVERT},format=yuv420p,fps=30[bg];`
  }

  const exportScale = OUT.w / canvasLib.STAGE_W   // export pixels per stage pixel (2.667 on the default 1080x1920 canvas)
  // fw/fh/fx/fy = the visible (possibly cropped) frame's size + canvas position.
  // mediaW/mediaH = the video's own full zoomed box (before any crop tool inset).
  // insetLpx/insetTpx = where the visible frame sits inside that zoomed box.
  // When there is no crop (frame === media, insets 0) this reduces to exactly
  // the old single-step behavior.
  let fw
  let fh
  let fx
  let fy
  let mediaW
  let mediaH
  let insetLpx
  let insetTpx
  if (payload.video_transform && !twitch && !speaker && !duo) {
    fw = Math.trunc(payload.video_transform.w * exportScale)
    fh = Math.trunc(payload.video_transform.h * exportScale)
    fx = Math.trunc(payload.video_transform.x * exportScale)
    fy = Math.trunc(payload.video_transform.y * exportScale)
    mediaW = Math.trunc((payload.video_transform.mediaW ?? payload.video_transform.w) * exportScale)
    mediaH = Math.trunc((payload.video_transform.mediaH ?? payload.video_transform.h) * exportScale)
    insetLpx = Math.trunc((payload.video_transform.insetL ?? 0) * exportScale)
    insetTpx = Math.trunc((payload.video_transform.insetT ?? 0) * exportScale)
  } else {
    fw = OUT.w
    fh = OUT.h
    fx = 0
    fy = 0
    mediaW = OUT.w
    mediaH = OUT.h
    insetLpx = 0
    insetTpx = 0
  }
  fw -= fw % 2
  fh -= fh % 2
  mediaW -= mediaW % 2
  mediaH -= mediaH % 2
  fx = Math.round(fx)
  fy = Math.round(fy)
  // Never let the crop offset/size exceed the zoomed media box (ffmpeg's crop
  // filter errors if the requested region falls outside the input).
  mediaW = Math.max(mediaW, fw)
  mediaH = Math.max(mediaH, fh)
  insetLpx = Math.max(0, Math.min(Math.round(insetLpx), mediaW - fw))
  insetTpx = Math.max(0, Math.min(Math.round(insetTpx), mediaH - fh))

  // Step 1: scale-to-cover + center-crop to the FULL zoomed media box (this is
  // exactly the original single-step logic). Step 2: a plain crop (no rescale)
  // that carves out just the visible frame from within that box — this is what
  // makes it a real crop instead of a re-zoom, so the video never looks
  // stretched/squeezed.
  const enhance = await enhanceFilters(payload.enhance === true)
  // Blur layout: the slow zoom over the clip's whole length, then its own sharpening and colour.
  // The edit variation preset (edit_presets.js): numbers picked for this clip and level, or null for Off.
  const variation = editPresets.pickPresetValues(payload.variation, payload.clip_id)
  let fgLook = editPresets.videoLookFilter(variation)
  if (blurLayout) {
    const zoomSeconds = Math.max(1, Number(await mediaDurationSeconds(filePath)) || 30)
    fgLook = `,scale=w='trunc(${fw + BLUR_ZOOM_MARGIN}*(1+${BLUR_ZOOM_GROWTH}*t/${zoomSeconds.toFixed(3)})/2)*2':h=-2:eval=frame:flags=lanczos`
      + `,crop=${fw}:${fh},${BLUR_FG_LOOK}${editPresets.videoLookFilter(variation)}`
  }
  // The Twitch format: Shortify's gaming layout (twitch_layout.js). Null when the clip has no streamer layout: the regular crop below.
  const twitchCut = twitch ? await twitchLayout.plan(filePath, payload.twitch || matchedClip?.twitch) : null
  if (twitchCut) {
    filterComplex += twitchLayout.buildGraph(twitchCut, fgSource, OUT, '[composite]')
    if (Number.isFinite(Number(twitchCut.caption_y))) twitchSplit = Number(twitchCut.caption_y)
    console.log(`[export] ${payload.clip_id}: Twitch layout by Shortify (${twitchLayout.camStyle(payload.twitch || matchedClip?.twitch)})`)
  } else if (duo) {
    const size = sourceCrop ? { w: sourceCrop.w, h: sourceCrop.h } : await videoSize(filePath, matchedClip)
    filterComplex += splitLayout.buildGraph({ src: fgSource, geo: splitLayout.geometry(payload.split2, size.w, size.h, 0, payload.canvas), enhance, look: editPresets.videoLookFilter(variation), zoom: editPresets.zoomFilter(variation, OUT.w, OUT.h) })
  } else {
  const coverBox = `scale=${mediaW}:${mediaH}:force_original_aspect_ratio=increase${enhance.scaleFlags},crop=${mediaW}:${mediaH}`
  filterComplex += `${fgSource}${enhance.before}${coverBox}${blurLayout ? '' : editPresets.zoomFilter(variation, mediaW, mediaH)},crop=${fw}:${fh}:${insetLpx}:${insetTpx}${enhance.after}${fgLook}[fg];`
  filterComplex += `[bg][fg]overlay=x=${fx}:y=${fy}:shortest=1:format=yuv420[composite]`
  }

  // Auto-Edit: zoom / shake / flashes / stickers on the picture (after it is composed, before the text overlay and the subtitles).
  let autoEdit = null
  if (payload.auto_edit) {
    const prepStart = Date.now()
    try {
      autoEdit = await autoeditRender.prepare(payload.auto_edit, { filePath, durationSec: await mediaDurationSeconds(filePath), hasAudio: await hasAudioStream(filePath), zones: autoeditRender.zonesFromPayload(payload) })
      if (autoEdit) {
        const box = payload.video_transform && !twitch && !speaker && !duo ? payload.video_transform : null
        const stage = autoeditRender.videoStage(autoEdit, {
          label: mapLabel, inputs, size: { w: OUT.w, h: OUT.h },   // the real canvas: a non-9:16 output must not be zoomed back to 1080x1920 (stretched)
          centre: box ? { cx: Math.min(0.9, Math.max(0.1, (box.x + box.w / 2) / canvasLib.STAGE_W)), cy: Math.min(0.9, Math.max(0.1, (box.y + box.h / 2) / canvasLib.stage(payload.canvas).h)) } : { cx: 0.5, cy: 0.5 },
        })
        if (stage) { filterComplex += stage.filter; mapLabel = stage.label }
      }
    } catch (error) {
      console.warn('[export/preview] Auto-Edit picture stage skipped:', error.message)
      autoEdit = null
    }
    timing.autoedit_prep_s = seconds(Date.now() - prepStart)
  }

  let tempPngPath = null
  // The emoji riding the progress bar's tip, written to a temp file like the overlay PNG.
  let tipPngPath = null
  // This request's overlay PNG, when it won't start an encode of its own (the file is already
  // made, or an identical encode is running). Each of those used to leave its PNG in the clips
  // folder forever — one per pre-warm on every Projects visit.
  // The subtitles' temp folder (the .ass and its word list) goes with them.
  let captionTmpDir = null
  const dropTempPng = () => {
    for (const file of [tempPngPath, tipPngPath]) {
      if (file) { try { fs.unlinkSync(file) } catch { /* already gone */ } }
    }
    if (captionTmpDir) { try { fs.rmSync(captionTmpDir, { recursive: true, force: true }) } catch { /* already gone */ } }
  }
  // The ffmpeg input number the next added -i gets.
  const nextInputIndex = () => inputs.filter(arg => arg === '-i').length

  // Progress bar: a thin bar on the video's bottom edge that fills left to right over the clip.
  // Added before the overlay PNG, so the logo, text and rounded corners stay on top of it. A dark
  // see-through track with the colour sliding in over it (overlay's x follows the time).
  if (payload.progress_bar) {
    const duration = await mediaDurationSeconds(filePath)
    if (duration > 0) {
      const barH = Math.max(4, Math.round((PROGRESS_BAR_STAGE_PX * exportScale) / 2) * 2)
      const barColor = payload.progress_bar.color.replace(/^#/, '0x')
      filterComplex += `;color=c=black:s=${fw}x${barH}:r=30,format=rgba,colorchannelmixer=aa=0.35[pbtrack]`
        + `;color=c=${barColor}:s=${fw}x${barH}:r=30,format=rgba[pbfill]`
        + `;[pbtrack][pbfill]overlay=x='-w+w*t/${duration.toFixed(3)}':y=0:eval=frame:format=auto[pbar]`
        + `;${mapLabel}[pbar]overlay=x=${fx}:y=${fy + fh - barH}:shortest=1:format=yuv420[composite_bar]`
      mapLabel = '[composite_bar]'

      // The emoji riding the tip: centred on the bar's growing end, sitting on the bar, kept
      // inside the video at the very start and end.
      if (payload.progress_bar.emoji_image) {
        try {
          tipPngPath = path.join(CLIPS_DIR, `${uuidHex(24)}.png`)
          fs.writeFileSync(tipPngPath, Buffer.from(payload.progress_bar.emoji_image.split(',', 2)[1], 'base64'))
          const tipIndex = nextInputIndex()
          inputs.push('-i', tipPngPath)
          const tipSize = Math.round(PROGRESS_TIP_STAGE_PX * exportScale / 2) * 2
          const barTop = fy + fh - barH
          const tipX = `min(max(${fx}+${fw}*t/${duration.toFixed(3)}-w/2,${fx}),${fx + fw}-w)`
          filterComplex += `;[${tipIndex}:v]scale=${tipSize}:${tipSize},format=rgba[tip]`
            + `;${mapLabel}[tip]overlay=x='${tipX}':y=${barTop}-h*0.8:eval=frame:format=yuv420[composite_tip]`
          mapLabel = '[composite_tip]'
        } catch (error) {
          console.error('[export/preview] Progress bar emoji skipped:', error.message)
        }
      }
    }
  }
  if (payload.overlay_image && !payload.text_hidden) {
    try {
      const dataB64 = payload.overlay_image.includes(',')
        ? payload.overlay_image.split(',', 2)[1]
        : payload.overlay_image
      tempPngPath = path.join(CLIPS_DIR, `${uuidHex(24)}.png`)
      fs.writeFileSync(tempPngPath, Buffer.from(dataB64, 'base64'))
      const overlayIndex = nextInputIndex()
      inputs.push('-i', tempPngPath)
      filterComplex += `;[${overlayIndex}:v]scale=${YUV_CONVERT},format=yuva420p[ov];${mapLabel}[ov]overlay=0:0:format=yuv420[composite_with_text]`
      mapLabel = '[composite_with_text]'
    } catch (error) {
      console.error('Failed to decode overlay_image:', error)
    }
  }

  // Auto subtitles: burn the clip's spoken words onto the finished frame, last so they sit
  // above the video, the overlay text and the logo. The words come from the same cache the
  // editor's preview used, so the export matches what was previewed.
  let captionsBurned = false
  // A short fingerprint of the words burned in, part of the download's name: when a clip's words
  // change ("Redo subtitles"), its download is made again instead of the old one being served.
  let captionWordsTag = ''
  if (payload.enable_captions) {
    try {
      // The Caption Kit draws with ffmpeg's `ass` filter; without libass say so plainly.
      await captionKit.ensureAssFilter()
      // A clip with no cached words (an older clip) must be transcribed first. On a busy server that
      // can take minutes, and the download would just hang, so wait a bounded time and export without
      // subtitles if it isn't ready — the transcription carries on and is cached for the next export.
      const wordsStart = Date.now()
      let rawWords
      if (payload.background_prewarm) {
        // A pre-warm never starts a transcription (Whisper is the heaviest job on the server): without cached
        // words there is nothing worth pre-making, since the real download will include subtitles.
        rawWords = peekClipWords(payload.clip_id, filePath, path.join(DATA_DIR, 'captions'))
        if (!rawWords) {
          dropTempPng()
          res.json({ skipped: true, reason: 'no-words' })
          return
        }
      } else {
        rawWords = await Promise.race([
          getClipWords(payload.clip_id, filePath, path.join(DATA_DIR, 'captions')),
          new Promise((_, reject) => setTimeout(() => reject(new Error(`transcription still running after ${CAPTION_WAIT_MS / 1000}s`)), CAPTION_WAIT_MS)),
        ])
      }
      timing.words_s = seconds(Date.now() - wordsStart)
      // Times are relative to the clip already (it was transcribed as this file); clip the last words to its end.
      const clipSeconds = Number(await mediaDurationSeconds(filePath)) || Infinity
      const words = rawWords
        .filter(item => item.start < clipSeconds)
        .map(item => ({ ...item, end: Math.min(item.end, clipSeconds) }))
      if (!words.length) captionsProblem = 'No speech was found in this clip, so there are no subtitles.'
      if (words.length) {
        const kit = await captionKit.normalizeKit(payload.caption_kit)
        // Twitch: subtitles sit on the seam between the two panels unless the clip's own position was set.
        if (twitch && twitchSplit != null && kit.overrides?.y == null) kit.overrides = { ...(kit.overrides || {}), y: twitchSplit }
        // Built at the final output size (1080x1920 by default) and burned LAST, after the crop, scale, overlay and logo.
        captionTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'))
        const assStart = Date.now()
        const assFile = await captionKit.buildAssFile({ words, kit, width: OUT.w, height: OUT.h, dir: captionTmpDir })
        timing.ass_s = seconds(Date.now() - assStart)
        // Automatic emoji pictures (Fluent 3D) sit above the captions: laid over the picture first, the subtitles are burned in after them.
        const emojiOverlays = await captionKit.buildEmojiOverlays({ words, kit, width: OUT.w, height: OUT.h, dir: captionTmpDir })
        if (emojiOverlays.length) {
          const stage = captionKit.emojiStage({ overlays: emojiOverlays, inputs, label: mapLabel })
          if (stage) { filterComplex += stage.filter; mapLabel = stage.label }
        }
        filterComplex += `;${mapLabel}${captionKit.assFilter(assFile)}[captioned]`
        mapLabel = '[captioned]'
        captionsBurned = true
        // (R164: subtitles on a canvas other than 9:16 are a different size than before, so those downloads get their own name; 9:16 names are unchanged)
        captionWordsTag = crypto.createHash('sha1').update(JSON.stringify({ words, kit })).digest('hex').slice(0, 8) + (payload.canvas && payload.canvas !== canvasLib.DEFAULT_CANVAS ? 's2' : '')
      }
    } catch (error) {
      // A subtitle failure must not cost the user the whole export.
      console.error('[export/preview] Subtitles skipped:', error.message)
      captionsProblem = `Subtitles could not be added to this download: ${String(error.message || 'unknown error').split('\n').map(line => line.trim()).filter(Boolean).slice(-1)[0]?.slice(0, 240) || 'unknown error'}`
    }
  }

  // Deterministic name, so the same clip exported with the same settings is the
  // same file. It used to carry a random suffix, which meant downloading one clip
  // twice re-encoded it twice and left two full-size MP4s on disk forever.
  //
  // The hash covers the whole request, including the overlay PNG bytes, so any
  // change to the text, alignment, colour, ratio or transform lands on a
  // different name and re-encodes as before. A browser whose canvas renders even
  // slightly differently simply misses the cache and encodes — a miss costs an
  // encode, it can never serve the wrong file.
  // 'b3': the blurred background changed (stronger curve, zoom and band-free 16-bit blur,
  // blurBackgroundParams); downloads with other backgrounds keep their name.
  // 'c6': subtitles changed (4–5 word lines now build up word by word as they're spoken, on top
  // of the punctuation rule, shadow/crossfade and Anton) — exports with subtitles from before are
  // not reused; ones without are unaffected.
  // (R162: a Speaker / split clip's smart crop changes the picture, so it is part of the cache name; other formats keep their names)
  const cropKey = sourceCrop && (speaker || duo) ? { smart_crop: [sourceCrop.x, sourceCrop.y, sourceCrop.w, sourceCrop.h] } : {}
  const outFilename = `export_${String(payload.clip_id).replace(/[^\w.-]/g, '_')}_${exportCacheKey({ ...payload, ...cropKey })}${captionsBurned ? `c7${captionWordsTag}` : ''}${payload.bg_type === 'blur' ? 'b3' : ''}${EXPORT_QUALITY_VERSION}.mp4`
  const outPath = path.join(CLIPS_DIR, outFilename)

  // Already rendered — hand it straight back. This is what makes a repeat
  // download instant, and what lets the browser pre-warm an export in the
  // background so the clipper's first click is instant too.
  //
  // "Exists and is non-empty" is NOT enough: a killed encode used to leave a
  // partial file at this very path, and size > 0 meant it was served forever.
  // Encodes now land here by rename so that cannot recur, but broken files from
  // before this fix are still on disk, so the cache is checked for real.
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
    if (await isPlayableMedia(outPath)) {
      console.log(`[export/preview] Cache hit for ${outFilename} — no encode (${seconds(Date.now() - requestStart)}s, ${timing.words_s}s of it for subtitle words)`)
      // Marks it as in use, so the cleanup keeps download copies people still use.
      storage.touchExport(outPath)
      dropTempPng()
      respond({ url: `/clips/${outFilename}`, filename: outFilename, timing: { ...timing, cached: true, total_s: seconds(Date.now() - requestStart) } })
      return
    }
    console.warn(`[export/preview] Cached ${outFilename} is truncated — deleting and re-encoding`)
    try { fs.unlinkSync(outPath) } catch { /* already gone */ }
  }
  // Make room first if the disk is low, so this encode doesn't fail half-way (ENOSPC).
  storage.ensureFreeSpace()
  // Audio is processed on every export that HAS audio: the pitch shift applies to
  // all of them and the default volume is no longer 1.0. That gives up the
  // `-c:a copy` fast path, which is fine because exports are cached by hash.
  //
  // The `?` in `-map 0:a?` makes the MAPPING optional but says nothing about the
  // filter, so applying this to a silent source failed the whole encode partway
  // through and left a truncated file behind. Hence the probe.
  const sourceHasAudio = await hasAudioStream(filePath)
  const volume = payload.volume != null ? payload.volume : DEFAULT_EXPORT_VOLUME
  // With a variation preset the pitch, treble and volume come from it (a volume the clipper set
  // themselves still wins); without one it is the fixed chain, exactly as before.
  const mainAudioFilter = variation
    ? editPresets.audioFilter(variation, { sampleRate: EXPORT_AUDIO_RATE, volume: volume === DEFAULT_EXPORT_VOLUME ? undefined : volume })
    : `${EXPORT_AUDIO_FILTER},volume=${volume}`

  // Sound effects are mixed with the clip's own audio inside the filter graph (they're extra
  // inputs after the video and overlay). Without any, the command is exactly as it always was.
  const soundEffectsMix = payload.sound_effects
    ? buildSoundEffectsMix({
      effects: payload.sound_effects,
      firstInputIndex: inputs.filter(arg => arg === '-i').length,
      mainAudioFilter: sourceHasAudio ? mainAudioFilter : null,
      durationSec: sourceHasAudio ? null : await mediaDurationSeconds(filePath),
    })
    : null
  // Auto-Edit's audio: voice + music (ducked) + sound effects, mastered to -14 LUFS in two passes. Replaces the old sound-effect mix for this export.
  let autoEditAudio = null
  if (autoEdit && (autoEdit.music || autoEdit.sfx.length || sourceHasAudio)) {
    const clipSeconds = await mediaDurationSeconds(filePath)
    const loudStart = Date.now()
    try {
      const measured = await autoeditRender.measureLoudnorm(autoEdit, { filePath, mainAudioFilter, sourceHasAudio, durationSec: clipSeconds })
      timing.autoedit_measure_s = seconds(Date.now() - loudStart)
      autoEditAudio = autoeditRender.audioGraph(autoEdit, { mainAudioFilter, sourceHasAudio, durationSec: clipSeconds, firstInputIndex: inputs.filter(arg => arg === '-i').length, loudnorm: measured })
    } catch (error) {
      console.warn('[export/preview] Auto-Edit audio skipped (the clip keeps its own sound):', error.message)
    }
  }
  const hasOutputAudio = sourceHasAudio || Boolean(soundEffectsMix) || Boolean(autoEditAudio)

  const args = autoEditAudio
    ? ['-y', ...inputs, ...autoEditAudio.inputs, '-filter_complex', `${filterComplex};${autoEditAudio.filter}`, '-map', mapLabel, '-map', autoEditAudio.label]
    : soundEffectsMix
    ? ['-y', ...inputs, ...soundEffectsMix.inputs, '-filter_complex', `${filterComplex};${soundEffectsMix.filter}`, '-map', mapLabel, '-map', '[aout]']
    : ['-y', ...inputs, '-filter_complex', filterComplex, '-map', mapLabel, '-map', '0:a?']
  if (sourceHasAudio && !soundEffectsMix && !autoEditAudio) {
    args.push('-filter:a', mainAudioFilter)
  }

  // Export quality, tuned for the burned-in text rather than the footage.
  //
  // crf is the quality lever and preset is the size/speed one: at a fixed crf a
  // slower preset spends longer to reach the SAME quality in fewer bits. So
  // dropping crf 18 -> 16 while moving veryfast -> medium buys visibly harder
  // text edges for roughly the same file size. Text is the first thing to mush
  // when Instagram re-encodes an upload, and these clips are watched at phone
  // size where the hook has to stay legible.
  //
  // The slower preset is affordable now because exports are cached by request
  // hash: it is paid once per clip, not once per download.
  // veryfast / crf 16. crf 15 / fast was a little crisper on text edges but about twice the
  // encode time, and on the busy server downloads ran past the time limit and never finished.
  // The colour tags tell players to decode with the BT.709 matrix the filters converted with.
  // (NVENC only for an Auto-Edit export on a machine with AUTOEDIT_ENCODER=nvenc; everything else is the same x264 settings as always.)
  const useNvenc = autoEdit && await autoeditRender.nvencAvailable()
  args.push(...(useNvenc
    ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-cq', '19', '-profile:v', 'high']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-profile:v', 'high', '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709:range=tv']))
  args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv')
  if (hasOutputAudio) args.push('-c:a', 'aac', '-b:a', autoEditAudio ? '256k' : variation ? variation.audioBitrate : '192k', ...(autoEditAudio ? ['-ar', '48000'] : []))
  if (variation) {
    // A different frame rate, no source metadata and the preset's own creation date. High also trims
    // up to 0.1 s off the END (never the start, which would shift subtitles and sound effects).
    if (variation.fps !== '30') args.push('-r', variation.fps)
    // Metadata: the source's tags are dropped, the file gets the preset's own creation date, and the
    // tell-tale encoder strings are left out: ffmpeg's "Lavf/Lavc libx264" tags (bitexact), the x264
    // settings text (SEI type 6, removed by filter_units), and ffmpeg's handler names. The container
    // brand is mp42, the common one phones write. Nothing about a camera, phone or place is invented.
    args.push(
      '-map_metadata', '-1', '-metadata', `creation_time=${variation.creationTime}`,
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
      '-bsf:v', 'filter_units=remove_types=6',
      '-metadata:s:v:0', 'handler_name=VideoHandle', '-metadata:s:v:0', 'encoder=H.264', '-metadata:s:a:0', 'handler_name=SoundHandle',
      '-brand', 'mp42',
    )
    if (variation.endCut > 0) {
      const sourceSeconds = Number(await mediaDurationSeconds(filePath)) || 0
      if (sourceSeconds > 3) args.push('-t', (sourceSeconds - variation.endCut).toFixed(3))
    }
  }
  // Encode to a temp file beside the target, never straight to the cache path.
  //
  // outPath is the deterministic cache filename, so an encode that gets killed —
  // a timeout, an OOM, a container restart, a bad filtergraph — used to leave a
  // truncated file exactly where the cache looks for one, and it was then served
  // for every future download of that clip. Renaming into place on success only
  // (rename is atomic within a filesystem) means the cache path holds a complete
  // file or nothing at all.
  // Keeps the .mp4 extension LAST. ffmpeg picks the muxer from the output
  // filename, so a temp name ending in ".tmp-af1481f6" fails outright with
  // "Unable to find a suitable output format" before encoding anything.
  const tempOutPath = path.join(CLIPS_DIR, `${outFilename.replace(/\.mp4$/, '')}.tmp-${uuidHex(8)}.mp4`)
  args.push(
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    // Stated outright rather than inferred from the filename, so the container
    // can never again depend on how the temp file happens to be named.
    '-f', 'mp4',
    tempOutPath,
  )

  // Coalesce with any identical render already in flight (see inFlightExports
  // above) — a pre-warm and the click that follows it, or two rapid clicks,
  // now share one encode instead of each starting their own.
  const startOrJoinRender = () => {
  let renderPromise = inFlightExports.get(outFilename)
  if (!renderPromise) {
    const renderState = { background: payload.background_prewarm, pid: null }
    renderStates.set(outFilename, renderState)
    renderPromise = (async () => {
      // Wait for a CPU slot before starting ffmpeg, so concurrent downloads queue
      // instead of all encoding at once against the running generations. This is
      // the same pool the generation passes draw from — previously exports had
      // their own separate limiter, so the two budgeted the same cores twice,
      // independently.
      //
      // Priority 0 for a real click/Export: with no priority, this fell back to
      // "no preference", which the limiter (concurrency.js) sorts BEHIND every
      // generation pass — including ones for videos this same clipper never
      // asked about. A pipeline's priority is a pure counter starting at 1, so 0
      // always wins the next free slot over any of them. A download is someone
      // actively watching a spinner right now; background generation is
      // explicitly "upload & leave" work nobody is staring at the instant it
      // finishes a step, so it should give way, not cut in line.
      //
      // Real exports also get their own lane (acquireExportSlot, cpu_budget.js) so
      // a click never waits for a long generation step to finish.
      const slotStart = Date.now()
      // A background pre-warm takes no slot: it runs at the lowest CPU priority (nice 19, below), so
      // the kernel already gives it only CPU nothing else wants. Holding a slot as well put it in
      // the queue every generation step waits in, and it could take the slot kept for generation
      // and hold it for minutes. Only one pre-warm runs at a time (prewarmInFlight).
      const releaseCpuSlot = payload.background_prewarm
        ? () => {}
        : await acquireExportSlot()
      timing.slot_wait_s = seconds(Date.now() - slotStart)
      const encodeStart = Date.now()
      let threads = ''
      try {
        // Thread budget is decided here, not while the command was being assembled,
        // so it reflects what is running at the moment this encode actually starts —
        // a download with nothing else going on gets every core, which is what it
        // had before any capping existed. -threads must appear on the OUTPUT side to
        // reach the encoder: ahead of the input it only caps decoding, and x264 left
        // to itself takes ~1.5x the core count (7 on this 6-core box, verified).
        threads = String(payload.background_prewarm ? PREWARM_THREADS : Math.max(2, heavyJobThreads()))
        const outputTarget = args[args.length - 1]
        const middleArgs = args.slice(1, -1)
        await runCommand('ffmpeg', [
          '-y',
          '-threads', threads,
          '-filter_threads', threads,
          '-filter_complex_threads', threads,
          ...middleArgs,
          '-threads', threads,
          outputTarget,
        ], EXPORT_TIMEOUT_MS, child => {
          renderState.pid = child.pid
          if (renderState.background) setProcessPriority(child.pid, 19)
        })
        // Only now is the file complete, so only now does it earn the cache name.
        fs.renameSync(tempOutPath, outPath)
        timing.encode_s = seconds(Date.now() - encodeStart)
        timing.threads = Number(threads)
        timing.mb = Math.round(fs.statSync(outPath).size / 1e5) / 10
        const priorityNote = !payload.background_prewarm ? '' : renderState.background ? ' (pre-warm, low priority)' : ' (pre-warm, raised for a click)'
        console.log(`[export/preview] Encoded ${outFilename}${priorityNote}: `
          + `encode ${timing.encode_s}s on ${threads} threads, waited ${timing.slot_wait_s}s for a CPU slot, `
          + `${timing.words_s}s for subtitle words${timing.ass_s != null ? ` + ${timing.ass_s}s building them` : ''}, ${timing.mb} MB `
          + `[enhance ${payload.enhance === true ? 'on' : 'off'}, variation ${variation ? `${variation.level} (${JSON.stringify(variation)})` : 'off'}, subtitles ${captionsBurned ? 'on' : 'off'}, `
          + `captions ${captionsBurned ? payload.caption_kit?.template || captionKit.DEFAULT_TEMPLATE : 'off'}, sounds ${payload.sound_effects?.length || 0}]`)
      } catch (error) {
        // A pre-warm stopped on purpose because a click needs the same file (see the join below).
        if (renderState.abortedForClick) throw httpError(409, 'The pre-warm was stopped because the download was requested.')
        const encodeSeconds = seconds(Date.now() - encodeStart)
        console.error(`[export/preview] Encode of ${outFilename} failed after ${encodeSeconds}s on ${threads} threads `
          + `(clip ${(await mediaDurationSeconds(filePath)).toFixed(1)}s): ${error.message === 'FFmpeg export timed out' ? 'timed out' : String(error.stderr || error.message).slice(-300)}`)
        throw httpError(500, error.message === 'FFmpeg export timed out'
          ? `The download took longer than ${EXPORT_TIMEOUT_MS / 60000} minutes to make and was stopped. Please try again.`
          : `FFmpeg export failed: ${(error.stderr || error.message).slice(-1000)}`)
      } finally {
        releaseCpuSlot()
        // Whatever happened, no half-written file survives under either name.
        if (fs.existsSync(tempOutPath)) {
          try { fs.unlinkSync(tempOutPath) } catch { /* already renamed or gone */ }
        }
        dropTempPng()
        // Cleared here rather than via a separate renderPromise.finally(...) —
        // that would create a second, unawaited promise chained off this one,
        // which Node flags as an unhandled rejection whenever the encode fails,
        // even though the failure IS handled by every caller's `await
        // renderPromise` below.
        inFlightExports.delete(outFilename)
        renderStates.delete(outFilename)
      }
    })()
    inFlightExports.set(outFilename, renderPromise)
  } else {
    // Someone is now waiting for this pre-warm: back to normal priority.
    const renderState = renderStates.get(outFilename)
    if (renderState?.background && !payload.background_prewarm) {
      renderState.background = false
      // Lowering a nice value needs CAP_SYS_NICE, which Docker doesn't grant: the raise usually fails, and
      // the click would then crawl on the pre-warm's 2 threads at nice 19. When it fails the pre-warm is
      // stopped and the click makes the file itself at full priority (the caller retries once).
      if (setProcessPriority(renderState.pid, 0)) {
        console.log(`[export/preview] A download joined the pre-warm of ${outFilename}: back to normal CPU priority`)
      } else if (renderState.pid) {
        renderState.abortedForClick = true
        try { process.kill(renderState.pid, 'SIGKILL') } catch { /* already finished */ }
        console.log(`[export/preview] Pre-warm of ${outFilename} stopped for a click (could not raise its CPU priority): encoding it again at full priority`)
        joinedAbortedPrewarm = true
      }
    }
    if (!joinedAbortedPrewarm) dropTempPng()
  }
  return renderPromise
  }
  let joinedAbortedPrewarm = false
  let renderPromise = startOrJoinRender()
  try {
    await renderPromise
  } catch (error) {
    if (!joinedAbortedPrewarm) { dropTempPng(); throw error }
    // The pre-warm was stopped for this click: make the file now, as a normal export.
    joinedAbortedPrewarm = false
    renderPromise = startOrJoinRender()
    try { await renderPromise } finally { dropTempPng() }
  }

  if (!fs.existsSync(outPath) || !fs.statSync(outPath).isFile()) {
    throw httpError(500, 'Failed to generate export video')
  }
  respond({ url: `/clips/${outFilename}`, filename: outFilename, timing: { ...timing, cached: false, total_s: seconds(Date.now() - requestStart) } })
}

app.use((error, req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }
  res.status(error.status || 500).json({ detail: error.detail || error.message || 'Internal Server Error' })
})

if (require.main === module) {
  // On every startup, mark any jobs that were mid-pipeline as failed.
  // This handles Render restarts, OOM kills, and cold starts — so the
  // frontend never gets stuck polling a job that can't complete.
  // Wrapped in try/catch so a disk hiccup can never stop the server
  // from starting and accepting requests.
  try {
    const staleStatuses = new Set(['queued', 'probing', 'smart_cropping', 'composing_canvas', 'branding_watermark', 'branding_logo', 'generating_ai', 'finalizing'])
    const persistedJobs = readJson(JOBS_FILE, {})
    let staleFound = false
    for (const [jobId, job] of Object.entries(persistedJobs)) {
      if (staleStatuses.has(job.status)) {
        persistedJobs[jobId] = { ...job, status: 'failed', error: 'Server restarted while processing. Please re-upload your video.' }
        staleFound = true
      }
    }
    if (staleFound) {
      writeJson(JOBS_FILE, persistedJobs)
      console.log('[startup] Marked stale in-progress jobs as failed')
    }
  } catch (error) {
    console.error('[startup] Stale job recovery failed (non-fatal):', error.message)
  }

  // Sweep once at boot, then periodically so a container that stays up for weeks
  // still expires clips. unref() so this timer never holds the process open.
  const sweepRetention = () => { sweepExpiredProjects(); sweepExpiredJobs(); require('./posts_router').sweepExpiredPosts() }
  // Once this file has finished loading: the posts sweep reads its paths from main.js's exports.
  setImmediate(sweepRetention)
  setInterval(sweepRetention, 6 * 60 * 60 * 1000).unref()
  // Temp leftovers, old download copies and orphan files hourly; the low-space check more
  // often, since a busy hour of downloads can use a lot.
  storage.sweepAll()
  setInterval(() => storage.sweepAll(), 60 * 60 * 1000).unref()
  setInterval(() => { try { storage.ensureFreeSpace() } catch { /* non-fatal */ } }, 10 * 60 * 1000).unref()

  const port = Number(process.env.PORT || 4001)
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Reclipper API listening on port ${port}`)
  })
  setTimeout(removeAutoClipperBottomText, 400)
  setTimeout(repairBlurBackgrounds, 600)
  setTimeout(migrateAutoClips, 700)
  // The subtitle model (base.en since the switch from tiny.en) is downloaded on the first start
  // after an update; doing it now keeps that off the first clip's clock.
  require('./transcriber').prepareWhisperModel()
  // Phone uploads on slow networks can take far longer than Node's ~5-minute
  // default request timeout, which was killing them mid-upload ("backend
  // connection problem" reports). Disable the per-request ceiling — nginx in
  // front already enforces its own 1-hour proxy timeouts.
  server.requestTimeout = 0
  server.headersTimeout = 120000
  // If the event loop ever freezes, log where and restart (watchdog.js).
  require('./watchdog').startWatchdog({ reportFile: path.join(DATA_DIR, 'hang-reports.log') })
}

module.exports = {
  migrateAutoClips,
  repairBlurBackgrounds,
  wordRetimeAllowed,
  resolveAutoFormat,
  app,
  BASE_DIR,
  DATA_DIR,
  CLIPS_DIR,
  JOBS_FILE,
  PROJECTS_FILE,
  USERS_FILE,
  jobs,
  readJson,
  writeJson,
  updateJob,
  getCurrentUserFromToken,
  requireApprovedUser,
  httpError,
  asyncRoute,
  // Used by posts_router.js: the same picture sharpening and blurred background as the Reels downloads.
  sharpenFilter,
  blurBackgroundParams,
  backfillClipperFormats,
  removeAutoClipperBottomText,
}
