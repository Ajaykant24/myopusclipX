// ── BACKEND CONNECTOR CLIENT: client.js ──
// - Purpose: Establishes a communication bridge between your web interface (frontend) and your Python server (backend).
// - How it works: It handles authentication headers (user session tracking) and formats friendly connection error alerts.
// - Editing Tip: If your backend server changes, update the Render URL below or set VITE_API_URL in "frontend/.env".

import axios from 'axios'
import { APP_BASE, APP_SLOT } from '../appSlot.js'
import { effectiveFor, patchFormat, resetFormat, sanitizeFormatDefaults } from '../formatDefaults.js'

// SERVER BASE URL: The web address where your Python FastAPI server is running.
// - Falls back to the production backend if no environmental variable is set.
export const API_BASE = import.meta.env.VITE_API_URL || '/reclipper-api'

// CLIENT INSTANCE: Configures a reusable connector with the base address preset.
// withCredentials lets the browser send/receive the long-lived rc_token cookie
// (set by the backend on login) alongside the bearer token — the cookie is what
// survives a closed app/tab even if localStorage gets cleared/evicted.
export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
})

/**
 * Safely resolve a clip/thumb/export URL to a full absolute URL.
 * - If `path` is already an absolute URL (e.g. Cloudinary CDN https://res.cloudinary.com/...),
 *   it is returned as-is — no double-prepending.
 * - Otherwise, prepends API_BASE (handles legacy /clips/filename.mp4 paths from local Render disk).
 */
export function resolveUrl(path) {
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) return path
  // Exactly one slash between them: API_BASE ends in "/" and paths start with
  // one, and "//clips/…" only works behind a proxy that merges slashes.
  return `${API_BASE.replace(/\/+$/, '')}/${String(path).replace(/^\/+/, '')}`
}

// ── FEATURE SWITCHES ──
// Watermark / brand name: switched off for now at the owner's request. false hides it on
// the Create page, in the editor and in Profile, and no new clip gets one. Saved watermark
// text (defaults and per clip) is kept, so flipping this to true brings everything back.
// Flip WATERMARK_ENABLED in backend/repurpose_v2_router.js together with this one.
export const WATERMARK_ENABLED = false

// Progress bar (and its riding emoji): switched off for now at the owner's request. Flip to true
// together with PROGRESS_BAR_ENABLED in backend/main.js to bring it back; saved settings are kept.
export const PROGRESS_BAR_ENABLED = false

// Sound effects: switched off for now at the owner's request (the Sounds tab, the Profile default,
// the preview and downloads). Flip to true together with SOUND_EFFECTS_ENABLED in backend/sfx.js.
export const SOUND_EFFECTS_ENABLED = false

// ── CAMPAIGN PROMPT DECLINED A CLIP ──
// When the account's saved text-on-screen prompt turned a clip down (e.g. "CLIP NOT ELIGIBLE, the
// clip must be about …"), the server wrote standard text on screen instead and kept the reason on
// the clip (campaign_prompts.overlay_declined). The note shown for it, or '' for other clips.
export function campaignDeclinedNote(clip) {
  const reason = String(clip?.campaign_prompts?.overlay_declined || '').trim()
  if (!reason) return ''
  const why = reason.replace(/^clip\s+not\s+eligible\s*[,:.\-–]?\s*/i, '').trim()
  return `Not eligible for your campaign${why ? `: ${why}` : ''} · standard text on screen used`
}

// ── PROJECT LIST ──
// The server sends each clip logo image once (`logos`) and has clips point at
// it (backend main.js withLogoRefs) — the same logo repeated per clip made the
// list tens of MB. expandProjectLogos puts the images back so every page sees
// clips exactly as before.
export const LOGO_REF_PREFIX = '__rc_logo_ref__:'

export function expandProjectLogos(projects, logos) {
  if (!Array.isArray(projects)) return []
  if (!logos || typeof logos !== 'object') return projects
  return projects.map(project => ({
    ...project,
    clips: (project.clips || []).map(clip => {
      const logo = clip?.editor_payload?.logo
      if (typeof logo !== 'string' || !logo.startsWith(LOGO_REF_PREFIX)) return clip
      const image = logos[logo.slice(LOGO_REF_PREFIX.length)]
      return { ...clip, editor_payload: { ...clip.editor_payload, logo: image || null } }
    }),
  }))
}

// GET /projects/library in the compact form, expanded. Returns
// { projects, logos, compactProjects, default_logo } — compactProjects (logos
// still as references) is what Projects.jsx keeps in its local cache.
export async function fetchProjectLibrary() {
  const { data } = await api.get('/projects/library', { params: { logo_refs: 1 } })
  const compactProjects = Array.isArray(data?.projects) ? data.projects : []
  const logos = data?.logos || {}
  return {
    projects: expandProjectLogos(compactProjects, logos),
    compactProjects,
    logos,
    default_logo: data?.default_logo ?? null,
  }
}

// R150: the face track of a clip (for the Speaker format): { keyframes, variants: { calm, normal, snappy }, crop_w, src, found }, or null when
// it could not be made (no clip engine, no face...). One request per clip per page: the answer, good or bad, is remembered.
const faceTracks = new Map()
// `canvas` is the output size ('9:16' default): the crop's shape follows it, so each size has its own track.
// `aspect` (R153) asks for the track of a box of that width / height instead (Meme / Reddit "follow people"); callers snap it to 0.05 steps.
let faceRunning = 0
const faceWaiting = []
function queuedFaceTrack(run) {
  // At most two of these at a time: every Projects card asks, and the engine should not get them all at once.
  return new Promise((resolve, reject) => {
    const go = () => {
      faceRunning += 1
      run().then(resolve, reject).finally(() => { faceRunning -= 1; const next = faceWaiting.shift(); if (next) next() })
    }
    if (faceRunning < 2) go(); else faceWaiting.push(go)
  })
}
// `crop` (R162) is the clip's smart-crop tag (sourceCrop.js cropTag): Speaker follow and the Podcast split ask for the track of that box, not the whole file.
export function fetchFaceTrack(clipId, canvas = '9:16', aspect = null, crop = '') {
  if (!clipId) return Promise.resolve(null)
  const key = `${aspect ? `${clipId}@a${Number(aspect).toFixed(2)}` : `${clipId}@${canvas}`}${crop ? `+c${crop}` : ''}`
  if (!faceTracks.has(key)) {
    const base = aspect ? { aspect: Number(aspect).toFixed(2) } : canvas === '9:16' ? undefined : { canvas }
    const params = crop ? { ...(base || {}), crop: '1' } : base
    const get = () => api.get(`/clips/${encodeURIComponent(clipId)}/facetrack`, { timeout: 4 * 60 * 1000, params })
    faceTracks.set(key, (aspect ? queuedFaceTrack(get) : get())
      .then(({ data }) => (data?.ok ? { ...data.track, ...(data.auto_format ? { auto_format: data.auto_format } : {}) } : null))
      .catch(() => { faceTracks.delete(key); return null }))
  }
  return faceTracks.get(key)
}

// R163: where the action is in a gameplay clip over time (the Twitch gameplay window follows it). `cam` = the streamer's camera box [x, y, w, h]
// (fractions, ignored by the tracker). Resolves to { found, keyframes } or null when the tracker cannot run.
const actionTracks = new Map()
export function fetchActionTrack(clipId, cam) {
  if (!clipId) return Promise.resolve(null)
  const camParam = Array.isArray(cam) && cam.length === 4 ? cam.map(v => Math.round(Number(v) * 1000) / 1000).join(',') : ''
  const key = `${clipId}@${camParam}`
  if (!actionTracks.has(key)) {
    actionTracks.set(key, queuedFaceTrack(() => api.get(`/clips/${encodeURIComponent(clipId)}/actiontrack`, { timeout: 5 * 60 * 1000, params: camParam ? { cam: camParam } : undefined }))
      .then(({ data }) => (data?.ok ? data.track : null))
      .catch(() => { actionTracks.delete(key); return null }))
  }
  return actionTracks.get(key)
}

// R150: who talks when in a clip ("switch to who talks"). Resolves to { switch } (the timeline) or { error: { code, detail } } when the
// speaker detector cannot run (code 'no_token' | 'not_installed' | 'model' | 'unreachable' | 'failed'); one request per clip per page.
const speakerSwitches = new Map()
export function fetchSpeakerSwitch(clipId, canvas = '9:16', crop = '') {
  if (!clipId) return Promise.resolve({ error: { code: 'failed', detail: '' } })
  const key = `${clipId}@${canvas}${crop ? `+c${crop}` : ''}`
  if (!speakerSwitches.has(key)) {
    const base = canvas === '9:16' ? undefined : { canvas }
    speakerSwitches.set(key, api.get(`/clips/${encodeURIComponent(clipId)}/speakerswitch`, { timeout: 16 * 60 * 1000, params: crop ? { ...(base || {}), crop: '1' } : base })
      .then(({ data }) => (data?.ok ? { switch: data.switch } : { error: { code: data?.code || 'failed', detail: data?.detail || '' } }))
      .catch(error => {
        const data = error?.response?.data
        const result = { error: { code: data?.code || 'failed', detail: data?.detail || 'Could not tell who is speaking in this clip.' } }
        if (!['no_token', 'not_installed', 'model'].includes(result.error.code)) speakerSwitches.delete(key)   // a hiccup may be retried; a missing token will not change by asking again
        return result
      }))
  }
  return speakerSwitches.get(key)
}

// ── SESSION HELPERS ──
// Keeping users logged in: the session token is stored in localStorage, which
// persists across app restarts. These helpers make sure we NEVER store a bad
// token (which would silently break the session / look like a random logout).

const TOKEN_KEY = 'token'
const USER_KEY = 'user'
const LAST_ACTIVE_KEY = 'lastActiveAt'
// Rolling inactivity window: any use of the app resets this clock. Only truly
// walking away for this long logs someone out — daily/regular use never does.
const INACTIVITY_LIMIT_MS = 6 * 24 * 60 * 60 * 1000 // 6 days

function isValidToken(token) {
  return typeof token === 'string'
    && token.trim() !== ''
    && token !== 'undefined'
    && token !== 'null'
    && token !== 'local-user'
}

// Persist a login session. Throws if the server didn't return a usable token,
// so callers surface a clear error instead of storing a broken session.
export function saveSession(session) {
  const token = session && session.token
  if (!isValidToken(token)) {
    throw new Error('Login failed: the server did not return a valid session. Please try again.')
  }
  localStorage.setItem(TOKEN_KEY, token)
  if (session.user) localStorage.setItem(USER_KEY, JSON.stringify(session.user))
  // Fresh login = fully active — starts the 6-day inactivity clock from now.
  localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()))
  // Best-effort cross-device settings pull. Not awaited — saveSession must stay
  // synchronous (every caller expects an immediate return) and this is low-stakes
  // preference data, not the session itself.
  ensureAccountSettingsSynced()
}

export function getToken() {
  const token = localStorage.getItem(TOKEN_KEY)
  return isValidToken(token) ? token : ''
}

export function isAuthenticated() {
  return getToken() !== ''
}

// ── PER-ACCOUNT PREFERENCE SCOPING ──
// Every "save as default" (background, watermark, color presets, etc.) is plain
// localStorage — global to the BROWSER, not the account. Without this, switching
// accounts on the same device leaks one account's saved defaults into the other's.
// The bearer token IS the user's stable id (backend sessionFor: token === user.id),
// so it's already a reliable, always-available per-account namespace — no new
// identity plumbing needed. scopedKey() falls back to the bare key when logged out.
export function getUserScope() {
  return getToken()
}

export function scopedKey(key) {
  const scope = getUserScope()
  return scope ? `${key}::${scope}` : key
}

// ── ACCOUNT SETTINGS SYNC (cross-device) ──
// Every key below already lives in localStorage (scoped per-account via scopedKey()) —
// this section only mirrors it to the backend so the SAME account sees its saved
// defaults on a second device, or after this device's site data gets cleared.
// localStorage stays the synchronous, offline-first, instant-return source of truth for
// every existing call site; nothing here changes what any load*/save*/clear* helper
// returns or when it returns it.
export const ACCOUNT_SETTINGS_KEYS = [
  'rc_default_canvas',
  'rc_default_logo',
  'rc_default_bg',
  'rc_default_watermark',
  'rc_default_ratio',
  'rc_default_captions_enabled',
  'rc_default_sfx_enabled',
  'rc_autoedit_enabled',
  'rc_autoedit_preset',
  'rc_autoedit_intensity',
  'rc_autoedit_music',
  'rc_autoedit_music_db',
  'rc_autoedit_visuals',
  'rc_default_detect_text',
  'rc_default_bottom_text',
  'rc_default_red_words',
  'rc_default_key_word_color',
  'rc_default_variation',
  'rc_default_caption_kit',
  'rc_default_format',
  'rc_reddit_defaults',
  'rc_default_text_size',
  'rc_format_defaults',
  'rc_default_progress_enabled',
  'rc_default_progress_color',
  'bgColorPresets',
]

// ── PENDING-UPLOAD TRACKING ──
// A save writes to localStorage instantly but uploads to the server in the
// background (below). If that upload hasn't landed by the next time this
// device syncs — a reload right after saving, a dropped connection, the
// backend having been briefly down — syncAccountSettings's merge would see
// the OLD server value and stomp the local save that was never actually
// confirmed, silently reverting it with no error anywhere. This is exactly
// what "I saved my logo as default and it doesn't stick" looks like from the
// outside. Tracking which keys are still unconfirmed lets sync skip
// overwriting them (and retry the upload instead), so a save that hasn't yet
// reached the server can never be undone by the next boot's sync.
//
// Tracks a KEY -> 'set' | 'clear' INTENT only, never a copy of the value
// itself — a value here can be a ~2-2.7MB logo data URL, and storing a
// second copy of that (on top of its own primary key) risks blowing a
// mobile browser's ~5MB localStorage quota from a single save alone. The
// current value for a 'set' is always re-read from its own primary key at
// retry time instead (readRawSetting below).
//
// Recording the intent explicitly (rather than just "this key is pending,
// go see what's currently there") matters: if the ORIGINAL save's write to
// its own primary key silently failed (that same quota problem), a pending
// 'set' entry would find NOTHING at the primary key on retry. Treating that
// as "upload null" would tell the server to DELETE the value — actively
// destroying a perfectly good value already saved from an earlier, working
// attempt or a different device. Only an actual 'clear' (clearDefaultLogo()
// and friends) may ever upload null.
const PENDING_SETTINGS_KEY = 'rc_settings_pending'

function getPendingIntents() {
  try { return JSON.parse(localStorage.getItem(scopedKey(PENDING_SETTINGS_KEY)) || '{}') }
  catch { return {} }
}
function setPendingIntents(pending) {
  try {
    if (Object.keys(pending).length === 0) localStorage.removeItem(scopedKey(PENDING_SETTINGS_KEY))
    else localStorage.setItem(scopedKey(PENDING_SETTINGS_KEY), JSON.stringify(pending))
  } catch { /* storage full/blocked — worst case a stuck save just retries less reliably */ }
}
// `patch` is the actual { key: value } being saved — used only to record
// intent (value === null means 'clear'), never stored itself.
function markPending(patch) {
  const pending = getPendingIntents()
  for (const key of Object.keys(patch)) pending[key] = patch[key] === null ? 'clear' : 'set'
  setPendingIntents(pending)
}
function clearPending(keys) {
  const pending = getPendingIntents()
  keys.forEach(key => delete pending[key])
  setPendingIntents(pending)
}

// Marked pending until confirmed, so the next sync retries it instead of
// silently reverting it. Resolves to { ok: true } or { ok: false, error } —
// never rejects — so callers can await it to show whether the account
// actually saved it, instead of claiming "Saved" regardless.
function pushSettingsToServer(patch) {
  if (!isAuthenticated()) return Promise.resolve({ ok: false, error: 'You are signed out.' })
  const keys = Object.keys(patch)
  markPending(patch)
  return api.put('/account/settings', { settings: patch })
    .then(() => { clearPending(keys); return { ok: true } })
    .catch(err => {
      // A real rejection (e.g. payload too large) will never succeed by
      // retrying the identical value — stop tracking it so sync doesn't spin
      // on it forever. Anything else (network drop, backend down) stays
      // pending so the next sync retries the upload.
      const status = err?.response?.status
      if (status >= 400 && status < 500) clearPending(keys)
      const detail = err?.response?.data?.detail
      const error = status
        ? `Couldn't save to your account (error ${status}${detail ? `: ${detail}` : ''}).`
        : "Couldn't reach the server to save it — it will retry next time you open the app."
      return { ok: false, error }
    })
}

// Per-clip editor caches (rc_edits_<clipId>) used to each hold a full copy of
// that clip's logo image — ~2.6MB apiece for a 2MB logo. They are only a
// local mirror of the editor_payload already saved on the server, but a few
// of them fill a browser's ~5MB per-site quota, after which EVERY later save
// here (including the default logo itself) silently fails. On a failed write,
// shrink or drop those big mirrors so the write can go through; a dropped
// clip simply falls back to its server copy (Projects.jsx pickFresherEdits).
const LARGE_EDITS_CACHE_CHARS = 200 * 1024

function freeLocalStorageSpace(valueBeingSaved) {
  try {
    Object.keys(localStorage)
      .filter(key => key.startsWith('rc_edits_'))
      .forEach(key => {
        try {
          const raw = localStorage.getItem(key) || ''
          if (raw.length <= LARGE_EDITS_CACHE_CHARS) return
          const parsed = JSON.parse(raw)
          // Same image as the default being saved: collapse it losslessly.
          if (valueBeingSaved && parsed?.logo === valueBeingSaved) {
            localStorage.setItem(key, JSON.stringify({ ...parsed, logo: DEFAULT_LOGO_SENTINEL }))
          } else {
            localStorage.removeItem(key)
          }
        } catch { try { localStorage.removeItem(key) } catch { /* ignore */ } }
      })
  } catch { /* storage unavailable */ }
}

// Returns whether the value actually got stored, so callers can stop showing
// "Saved" when it didn't.
function setItemWithRoom(key, value) {
  try { localStorage.setItem(key, value); return true } catch { /* most likely full */ }
  freeLocalStorageSpace(value)
  try { localStorage.setItem(key, value); return true } catch { return false }
}

function readRawSetting(key) {
  try { return localStorage.getItem(scopedKey(key)) } catch { return null }
}
function writeRawSetting(key, value) {
  if (value === null) {
    try { localStorage.removeItem(scopedKey(key)) } catch { /* storage blocked */ }
    return
  }
  setItemWithRoom(scopedKey(key), value)
}

// Called once per login/session-start (see saveSession below, and main.jsx). Per key,
// independently: an unconfirmed local save (still pending upload) always wins and is
// retried. Otherwise, if the server already has a value, it wins (cross-device source
// of truth) and overwrites this device's local cache; if the server has nothing yet but
// this device does, THIS device's value wins and gets uploaded — the one-time
// migration path for accounts that saved defaults before this shipped, so a populated
// local cache is never stomped by an empty server record.
export async function syncAccountSettings() {
  if (!isAuthenticated()) return
  let serverSettings = {}
  try {
    const { data } = await api.get('/account/settings')
    serverSettings = (data && data.settings) || {}
  } catch {
    return // offline, or an older not-yet-rebuilt backend — leave localStorage as-is
  }
  const pendingIntents = getPendingIntents()
  const toUpload = {}
  for (const key of ACCOUNT_SETTINGS_KEYS) {
    const intent = pendingIntents[key]
    // An explicit, confirmed-intentional clear always wins and is retried —
    // this is the one case null is ever uploaded.
    if (intent === 'clear') { toUpload[key] = null; continue }
    if (intent === 'set') {
      // An unconfirmed local save wins outright — the server's copy is
      // exactly what's stale here — read its CURRENT value from its own
      // primary key and retry the upload.
      let localValue = readRawSetting(key)
      // A logo value that isn't an actual image is as good as missing — never
      // upload it over the server's real logo.
      if (key === DEFAULT_LOGO_KEY && !isImageDataUrl(localValue)) localValue = null
      if (localValue !== null) {
        toUpload[key] = localValue
        if (key === DEFAULT_LOGO_KEY) memoryDefaultLogo = localValue
        continue
      }
      // Nothing is actually there: the original write never landed locally
      // (e.g. a full quota silently failed it). There is nothing trustworthy
      // to retry, and NEVER treat this as "please delete" — that could wipe a
      // perfectly good value already saved from elsewhere. Drop the stale
      // marker and fall through to let the server's existing value (if any)
      // win below, so this device can self-heal instead.
      clearPending([key])
    }
    const serverValue = serverSettings[key]
    if (typeof serverValue === 'string') {
      writeRawSetting(key, serverValue)
      if (key === DEFAULT_LOGO_KEY && isImageDataUrl(serverValue)) memoryDefaultLogo = serverValue
    } else {
      const localValue = readRawSetting(key)
      if (localValue !== null && (key !== DEFAULT_LOGO_KEY || isImageDataUrl(localValue))) toUpload[key] = localValue
    }
  }
  if (Object.keys(toUpload).length > 0) pushSettingsToServer(toUpload)
  // Pages read defaults when they open; this lets them pick up anything that
  // only just arrived from the server.
  try { window.dispatchEvent(new Event(SETTINGS_SYNCED_EVENT)) } catch { /* no window */ }
}

export const SETTINGS_SYNCED_EVENT = 'rc:settings-synced'

// Cached so every caller that needs to be sure a sync has landed — app boot,
// login, and a page about to bake a default into something permanent (e.g.
// Repurpose.jsx locking in the default logo/ratio/captions at generation
// time) — awaits the SAME in-flight request instead of firing a second one.
let accountSettingsSyncPromise = null
export function ensureAccountSettingsSynced() {
  if (!isAuthenticated()) return Promise.resolve()
  if (!accountSettingsSyncPromise) {
    accountSettingsSyncPromise = syncAccountSettings().catch(() => {})
  }
  return accountSettingsSyncPromise
}

// ── SAVED DEFAULT LOGO ──
// Uploading a logo in Profile, or holding "Hold to save as default" on the
// Create page or in the editor's Logo tab, makes it the account's default,
// applied automatically to every new clip unless skipped for that upload.
// Shared here (rather than duplicated per file)
// so the sentinel below means the same thing everywhere it's written or read.
export const DEFAULT_LOGO_KEY = 'rc_default_logo'

export const MAX_DEFAULT_LOGO_BYTES = 2 * 1024 * 1024

// The copy this session got from the server (or just saved). Preferred over
// the device's localStorage copy: on the owner's iPhone home-screen app the
// localStorage copy wasn't usable, so clips using the default showed no logo.
let memoryDefaultLogo = ''

function isImageDataUrl(value) {
  return typeof value === 'string' && value.startsWith('data:image/')
}

export function loadDefaultLogo() {
  if (isImageDataUrl(memoryDefaultLogo)) return memoryDefaultLogo
  let saved = ''
  try { saved = localStorage.getItem(scopedKey(DEFAULT_LOGO_KEY)) || '' } catch { /* storage blocked */ }
  return isImageDataUrl(saved) ? saved : ''
}

// Takes the account's default logo straight from a server response (the
// projects list includes it, and refreshDefaultLogoFromServer below), so
// showing it never depends on this device's storage. Pages listening for
// SETTINGS_SYNCED_EVENT re-read it.
export function setServerDefaultLogo(value) {
  if (!isImageDataUrl(value) || value === memoryDefaultLogo) return
  // A save from this device hasn't been confirmed yet — this response may
  // predate it, so it must not replace the newer logo.
  if (getPendingIntents()[DEFAULT_LOGO_KEY]) return
  memoryDefaultLogo = value
  setItemWithRoom(scopedKey(DEFAULT_LOGO_KEY), value)
  try { window.dispatchEvent(new Event(SETTINGS_SYNCED_EVENT)) } catch { /* no window */ }
}

let defaultLogoRefresh = null
export function refreshDefaultLogoFromServer() {
  if (!isAuthenticated()) return Promise.resolve()
  if (!defaultLogoRefresh) {
    defaultLogoRefresh = api.get('/account/settings')
      .then(({ data }) => setServerDefaultLogo(data?.settings?.[DEFAULT_LOGO_KEY]))
      .catch(() => {})
      .finally(() => { defaultLogoRefresh = null })
  }
  return defaultLogoRefresh
}

// Resolves to { ok, error } from the account's server copy — the one every
// device and every new clip actually uses — so the UI only says "Saved" when
// the server confirmed it. The device copy is best-effort (memory as backup).
export function saveDefaultLogo(dataUrl) {
  memoryDefaultLogo = dataUrl
  setItemWithRoom(scopedKey(DEFAULT_LOGO_KEY), dataUrl)
  return pushSettingsToServer({ [DEFAULT_LOGO_KEY]: dataUrl })
}

// For writes outside the settings keys (e.g. a clip's pre-seeded edits) that
// should get the same free-space-and-retry treatment.
export function setLocalItem(key, value) {
  return setItemWithRoom(key, value)
}

// A logo is drawn at most around half of the 1080px-wide export, so 1024px on
// its longest side keeps it sharp while turning a multi-MB upload into a few
// hundred KB — small enough to never crowd out the browser's storage quota,
// and far less to store in users.json. PNG keeps transparency. Keeps the
// original if re-encoding wouldn't make it any smaller.
const LOGO_MAX_SIDE = 1024
const LOGO_TARGET_CHARS = 900 * 1024

export async function shrinkLogoDataUrl(dataUrl) {
  const img = await new Promise((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Could not read that image'))
    el.src = dataUrl
  })
  const longest = Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
  let best = dataUrl
  let side = LOGO_MAX_SIDE
  for (;;) {
    const scale = Math.min(1, side / longest)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale))
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale))
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    const encoded = canvas.toDataURL('image/png')
    if (encoded.length < best.length) best = encoded
    if (best.length <= LOGO_TARGET_CHARS || side <= 256) return best
    side = Math.round(side * 0.75)
  }
}

export function clearDefaultLogo() {
  memoryDefaultLogo = ''
  try { localStorage.removeItem(scopedKey(DEFAULT_LOGO_KEY)) } catch { /* storage blocked */ }
  pushSettingsToServer({ [DEFAULT_LOGO_KEY]: null })
}

// A per-clip logo cache entry (rc_edits_<clipId>) that's just using the saved default
// stores THIS instead of a full copy of the image. Every new clip used to get its own
// full base64 copy of the identical default logo, which filled up localStorage's
// ~5-10MB per-origin quota after a handful of uploads; once full, every further cache
// write silently failed, so older clips kept the logo they'd already cached while every
// clip uploaded after that point got none, with no visible error — "some videos have
// this logo and some don't".
export const DEFAULT_LOGO_SENTINEL = '__rc_default_logo__'

export function resolveLogoValue(logo) {
  return logo === DEFAULT_LOGO_SENTINEL ? loadDefaultLogo() : logo
}

// Frees space taken by old per-clip caches that stored a full copy of the default logo
// (from before the sentinel above existed) by collapsing them down to it. Safe to call
// often — a no-op once everything's already migrated, and leaves any clip's own custom
// (non-default) logo untouched.
export function collapseDuplicateDefaultLogoCaches() {
  try {
    const defaultLogo = loadDefaultLogo()
    if (!defaultLogo) return
    Object.keys(localStorage)
      .filter(key => key.startsWith('rc_edits_'))
      .forEach(key => {
        try {
          const raw = localStorage.getItem(key)
          const parsed = raw ? JSON.parse(raw) : null
          if (parsed?.logo === defaultLogo) {
            localStorage.setItem(key, JSON.stringify({ ...parsed, logo: DEFAULT_LOGO_SENTINEL }))
          }
        } catch { /* unreadable entry — leave it alone */ }
      })
  } catch { /* storage unavailable */ }
}

// ── SAVED DEFAULT BACKGROUND ──
// Applied automatically to every new clip at generation time (same as picking it
// directly on the Create page) — no saved default falls back to black.
export const DEFAULT_BG_KEY = 'rc_default_bg'

export function loadDefaultBg() {
  try {
    const saved = JSON.parse(localStorage.getItem(scopedKey(DEFAULT_BG_KEY)) || 'null')
    return saved && ['black', 'white', 'blur', 'custom'].includes(saved.type) ? saved : null
  } catch {
    return null
  }
}

export function saveDefaultBg(payload) {
  try { localStorage.setItem(scopedKey(DEFAULT_BG_KEY), JSON.stringify(payload)) } catch { /* storage full/blocked */ }
  pushSettingsToServer({ [DEFAULT_BG_KEY]: JSON.stringify(payload) })
}

export function clearDefaultBg() {
  try { localStorage.removeItem(scopedKey(DEFAULT_BG_KEY)) } catch { /* storage blocked */ }
  pushSettingsToServer({ [DEFAULT_BG_KEY]: null })
}

// ── SAVED DEFAULT WATERMARK / BRAND NAME ──
// The small corner brand-name text (distinct from the logo image), applied
// automatically to every new clip at generation time.
export const DEFAULT_WATERMARK_KEY = 'rc_default_watermark'

export function loadDefaultWatermark() {
  const fallback = { text: '', color: '#ffffff', scale: 1 }
  try {
    const raw = localStorage.getItem(scopedKey(DEFAULT_WATERMARK_KEY))
    if (!raw) return fallback
    // Backward-compat: earlier versions stored the watermark text as a plain string.
    if (!raw.trim().startsWith('{')) return { ...fallback, text: raw }
    const parsed = JSON.parse(raw)
    return {
      text: String(parsed.text || ''),
      color: /^#[0-9a-fA-F]{6}$/.test(parsed.color || '') ? parsed.color : '#ffffff',
      scale: Math.max(0.7, Math.min(1.6, Number(parsed.scale) || 1)),
    }
  } catch {
    return fallback
  }
}

export function saveDefaultWatermark(payload) {
  try { localStorage.setItem(scopedKey(DEFAULT_WATERMARK_KEY), JSON.stringify(payload)) } catch { /* storage full/blocked */ }
  pushSettingsToServer({ [DEFAULT_WATERMARK_KEY]: JSON.stringify(payload) })
}

export function clearDefaultWatermark() {
  try { localStorage.removeItem(scopedKey(DEFAULT_WATERMARK_KEY)) } catch { /* storage blocked */ }
  pushSettingsToServer({ [DEFAULT_WATERMARK_KEY]: null })
}

// ── SAVED DEFAULT OUTPUT RATIO ──
// Every new clip is generated "Exact" (the smart crop's own framing). A preset
// other than 'original' becomes the clip's starting ratio in the editor — set on
// the clip server-side from the account — and is applied to that cropped clip the
// same way as picking it in the editor's Ratio tab, still changeable per clip.
export const DEFAULT_RATIO_KEY = 'rc_default_ratio'
export const RATIO_PRESETS = ['original', '9:16', '16:9', '1:1', '4:5', '3:4', '3:2']

export function loadDefaultRatio() {
  try {
    const saved = localStorage.getItem(scopedKey(DEFAULT_RATIO_KEY))
    return RATIO_PRESETS.includes(saved) ? saved : 'original'
  } catch {
    return 'original'
  }
}

export function saveDefaultRatio(ratio) {
  const normalized = RATIO_PRESETS.includes(ratio) ? ratio : 'original'
  try {
    localStorage.setItem(scopedKey(DEFAULT_RATIO_KEY), normalized)
  } catch { /* storage blocked */ }
  pushSettingsToServer({ [DEFAULT_RATIO_KEY]: normalized })
}

// ── SAVED DEFAULT SUBTITLES ON/OFF ──
// Whether auto-captions start ON for a new clip's overlay. A clip's own per-clip
// toggle in the editor still works afterwards — this only sets what a fresh clip
// opens with. No saved preference = on, matching the app's original behavior.
export const DEFAULT_CAPTIONS_KEY = 'rc_default_captions_enabled'

export function loadDefaultCaptionsEnabled() {
  try {
    const saved = localStorage.getItem(scopedKey(DEFAULT_CAPTIONS_KEY))
    return saved === null ? true : saved === '1'
  } catch {
    return true
  }
}

// Resolves to { ok, error } from the account's server copy — the one new clips
// are generated from — so Profile only says "Saved" when the server has it.
export function saveDefaultCaptionsEnabled(enabled) {
  const stored = enabled ? '1' : '0'
  try { localStorage.setItem(scopedKey(DEFAULT_CAPTIONS_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_CAPTIONS_KEY]: stored })
}

// ── SAVED DEFAULT SOUND EFFECTS ON/OFF ──
// Whether a new clip's sound effects start switched on. The AI places them either way, so
// ticking them on in the editor's Sounds tab gives its picks. No saved preference = on.
// ── AUTO-EDIT (backend/autoedit): sounds on the right words, music, zooms. Account defaults; the editor's Auto-Edit tab changes one clip. ──
export const AUTOEDIT_PRESETS = [
  { id: 'funny', label: 'Funny', hint: 'Comedic sound effects, sneaky music, punch-in zooms.' },
  { id: 'hype', label: 'Hype (gaming)', hint: 'Impacts and whooshes, hype music, zooms and shakes.' },
  { id: 'story', label: 'Story / mystery', hint: 'Risers and booms, mystery music, gentle zooms.' },
  { id: 'clean', label: 'Clean', hint: 'Only transition whooshes and soft music. No zooms.' },
]
export function loadAutoEditDefaults() {
  const read = key => { try { return localStorage.getItem(scopedKey(key)) } catch { return null } }
  const preset = read('rc_autoedit_preset')
  const intensity = Number(read('rc_autoedit_intensity'))
  return {
    enabled: read('rc_autoedit_enabled') !== '0',
    preset: AUTOEDIT_PRESETS.some(item => item.id === preset) ? preset : 'funny',
    intensity: Number.isFinite(intensity) && read('rc_autoedit_intensity') !== null ? Math.max(0, Math.min(100, intensity)) : 70,
    music: read('rc_autoedit_music') !== '0',
    visuals: read('rc_autoedit_visuals') === '1',
    musicDb: (() => { const v = Number(read('rc_autoedit_music_db')); return read('rc_autoedit_music_db') !== null && Number.isFinite(v) ? Math.max(-24, Math.min(-8, v)) : -14 })(),
  }
}
// patch: { enabled?, preset?, intensity?, music? } -> resolves { ok, error } like the other account defaults
export function saveAutoEditDefaults(patch) {
  const values = {}
  if ('enabled' in patch) values.rc_autoedit_enabled = patch.enabled ? '1' : '0'
  if ('preset' in patch) values.rc_autoedit_preset = String(patch.preset)
  if ('intensity' in patch) values.rc_autoedit_intensity = String(Math.round(patch.intensity))
  if ('music' in patch) values.rc_autoedit_music = patch.music ? '1' : '0'
  if ('musicDb' in patch) values.rc_autoedit_music_db = String(Math.round(patch.musicDb))
  if ('visuals' in patch) values.rc_autoedit_visuals = patch.visuals ? '1' : '0'
  for (const [key, value] of Object.entries(values)) { try { localStorage.setItem(scopedKey(key), value) } catch { /* storage blocked */ } }
  return pushSettingsToServer(values)
}
let autoEditStatusPromise = null
// { enabled } from the server (the AUTOEDIT_ENABLED flag); the editor / Profile show Auto-Edit only when on. Asked once per page load.
export function fetchAutoEditStatus() {
  if (!autoEditStatusPromise) autoEditStatusPromise = api.get('/api/autoedit/status').then(res => res.data).catch(() => { autoEditStatusPromise = null; return { enabled: false } })
  return autoEditStatusPromise
}

export const DEFAULT_SFX_KEY = 'rc_default_sfx_enabled'

export function loadDefaultSfxEnabled() {
  try {
    const saved = localStorage.getItem(scopedKey(DEFAULT_SFX_KEY))
    return saved === null ? true : saved === '1'
  } catch {
    return true
  }
}

// Resolves to { ok, error } from the account's server copy, like saveDefaultCaptionsEnabled.
export function saveDefaultSfxEnabled(enabled) {
  const stored = enabled ? '1' : '0'
  try { localStorage.setItem(scopedKey(DEFAULT_SFX_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_SFX_KEY]: stored })
}

// ── SAVED DEFAULT: AUTO-DETECT THE VIDEO'S TEXT ON SCREEN ──
// Whether picking a video on the Create page runs "Detect with AI" by itself, filling the text
// box with a reworded copy of the video's own text on screen. Off = the box stays empty, so the
// AI writes new text on screen (the button still works by hand). No saved preference = on.
export const DEFAULT_DETECT_TEXT_KEY = 'rc_default_detect_text'

export function loadDefaultDetectTextEnabled() {
  try {
    const saved = localStorage.getItem(scopedKey(DEFAULT_DETECT_TEXT_KEY))
    return saved === null ? true : saved === '1'
  } catch {
    return true
  }
}

// Resolves to { ok, error } from the account's server copy, like saveDefaultCaptionsEnabled.
export function saveDefaultDetectTextEnabled(enabled) {
  const stored = enabled ? '1' : '0'
  try { localStorage.setItem(scopedKey(DEFAULT_DETECT_TEXT_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_DETECT_TEXT_KEY]: stored })
}

// ── SAVED DEFAULT: BOTTOM TEXT (SECOND TEXT ON SCREEN) ──
// Whether new clips get the AI's bottom line under the video (the server reads the account's
// copy: repurpose_v2_router.js). A bottom text typed on the Create page always wins. No saved
// preference = on.
export const DEFAULT_BOTTOM_TEXT_KEY = 'rc_default_bottom_text'

export function loadDefaultBottomTextEnabled() {
  try {
    return localStorage.getItem(scopedKey(DEFAULT_BOTTOM_TEXT_KEY)) !== '0'
  } catch {
    return true
  }
}

// Resolves to { ok, error } from the account's server copy, like saveDefaultCaptionsEnabled.
export function saveDefaultBottomTextEnabled(enabled) {
  const stored = enabled ? '1' : '0'
  try { localStorage.setItem(scopedKey(DEFAULT_BOTTOM_TEXT_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_BOTTOM_TEXT_KEY]: stored })
}

// ── SAVED DEFAULT: RED KEY WORDS IN THE TEXT ON SCREEN ──
// Whether the AI makes 1–2 key words of a new clip's text on screen red (the server reads the
// account's copy: repurpose_v2_router.js). No saved preference = on.
export const DEFAULT_RED_WORDS_KEY = 'rc_default_red_words'

export function loadDefaultRedWordsEnabled() {
  try {
    return localStorage.getItem(scopedKey(DEFAULT_RED_WORDS_KEY)) !== '0'
  } catch {
    return true
  }
}

export function saveDefaultRedWordsEnabled(enabled) {
  const stored = enabled ? '1' : '0'
  try { localStorage.setItem(scopedKey(DEFAULT_RED_WORDS_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_RED_WORDS_KEY]: stored })
}

// The key words' colour (highlightWords.js KEY_WORD_COLORS id), for every clip. No saved choice = red.
export const DEFAULT_KEY_WORD_COLOR_KEY = 'rc_default_key_word_color'

export function loadDefaultKeyWordColor() {
  try {
    return localStorage.getItem(scopedKey(DEFAULT_KEY_WORD_COLOR_KEY)) || 'red'
  } catch {
    return 'red'
  }
}

export function saveDefaultKeyWordColor(id) {
  const stored = String(id || 'red')
  try { localStorage.setItem(scopedKey(DEFAULT_KEY_WORD_COLOR_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_KEY_WORD_COLOR_KEY]: stored })
}

// ── SAVED DEFAULT: TEXT SIZE ──
// The starting size of the text on screen and the bottom text (caption 2) for clips that don't
// have their own size. No saved value = 16.
export const DEFAULT_TEXT_SIZE_KEY = 'rc_default_text_size'
export const DEFAULT_TEXT_SIZE = 16

export function loadDefaultTextSize() {
  try {
    const saved = Number(localStorage.getItem(scopedKey(DEFAULT_TEXT_SIZE_KEY)))
    return Number.isFinite(saved) && saved >= 14 && saved <= 30 ? saved : DEFAULT_TEXT_SIZE
  } catch {
    return DEFAULT_TEXT_SIZE
  }
}

// Resolves to { ok, error } from the account's server copy, like saveDefaultCaptionsEnabled.
export function saveDefaultTextSize(size) {
  const stored = String(Math.min(30, Math.max(14, Math.round(Number(size) || DEFAULT_TEXT_SIZE))))
  try { localStorage.setItem(scopedKey(DEFAULT_TEXT_SIZE_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_TEXT_SIZE_KEY]: stored })
}

// ── SAVED DEFAULTS: FORMAT + THE REDDIT FORMAT'S OWN LOOK (Round 119) ──
// The format ('meme' | 'reddit', formats.js) a new upload starts with. Never saved = Reddit when the
// saved background is Blur (that is how that account has been working), else Meme.
export const DEFAULT_FORMAT_KEY = 'rc_default_format'

export function loadDefaultFormat() {
  try {
    const stored = localStorage.getItem(scopedKey(DEFAULT_FORMAT_KEY))
    if (stored === 'meme' || stored === 'reddit' || stored === 'speaker' || stored === 'split2' || stored === 'twitch') return stored
    if (stored === 'auto') return 'speaker'   // Auto framing was removed (R157)
  } catch { /* storage blocked */ }
  return loadDefaultBg()?.type === 'blur' ? 'reddit' : 'meme'
}

export function saveDefaultFormat(id) {
  const stored = id === 'reddit' || id === 'speaker' || id === 'split2' || id === 'twitch' ? id : 'meme'
  try { localStorage.setItem(scopedKey(DEFAULT_FORMAT_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_FORMAT_KEY]: stored })
}

// The output size ('9:16' | '1:1' | '4:5' | '3:4' | '16:9', canvas.js) a new Reddit / Speaker follow clip starts with (R157). Meme is always a full 9:16 picture,
// Meme ignores it (always a full 9:16 picture); every other format takes it (R160).
export const DEFAULT_CANVAS_KEY = 'rc_default_canvas'
const CANVAS_IDS = ['9:16', '1:1', '4:5', '3:4', '16:9']

export function loadDefaultCanvas() {
  try {
    const stored = localStorage.getItem(scopedKey(DEFAULT_CANVAS_KEY))
    if (CANVAS_IDS.includes(stored)) return stored
  } catch { /* storage blocked */ }
  return '9:16'
}

export function saveDefaultCanvas(id) {
  const stored = CANVAS_IDS.includes(id) ? id : '9:16'
  try { localStorage.setItem(scopedKey(DEFAULT_CANVAS_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_CANVAS_KEY]: stored })
}

// Reddit's own look for new clips: { bgType, bgColor, textStyle, textAlign, textSize }. Meme keeps its
// existing Profile settings (background, text size…); Reddit has these, so editing one never moves the other.
export const REDDIT_DEFAULTS_KEY = 'rc_reddit_defaults'
const REDDIT_FALLBACK = { bgType: 'blur', bgColor: '#111827', textStyle: 'floating', textAlign: 'center', textSize: 16 }

export function loadRedditDefaults() {
  try {
    const saved = JSON.parse(localStorage.getItem(scopedKey(REDDIT_DEFAULTS_KEY)) || '{}') || {}
    const size = Number(saved.textSize)
    return {
      bgType: ['blur', 'black', 'white', 'custom'].includes(saved.bgType) ? saved.bgType : REDDIT_FALLBACK.bgType,
      bgColor: /^#[0-9a-f]{6}$/i.test(String(saved.bgColor || '')) ? saved.bgColor : REDDIT_FALLBACK.bgColor,
      textStyle: ['floating', 'plain', 'box'].includes(saved.textStyle) ? saved.textStyle : REDDIT_FALLBACK.textStyle,
      textAlign: ['left', 'center', 'right'].includes(saved.textAlign) ? saved.textAlign : REDDIT_FALLBACK.textAlign,
      textSize: Number.isFinite(size) && size >= 10 && size <= 29 ? Math.round(size) : REDDIT_FALLBACK.textSize,
    }
  } catch {
    return { ...REDDIT_FALLBACK }
  }
}

// Saves a change to one or more of those fields; resolves to { ok, error } from the account's server copy.
export function saveRedditDefaults(patch) {
  const next = { ...loadRedditDefaults(), ...patch }
  const stored = JSON.stringify(next)
  try { localStorage.setItem(scopedKey(REDDIT_DEFAULTS_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [REDDIT_DEFAULTS_KEY]: stored })
}

// ── SAVED DEFAULTS: EACH FORMAT'S OWN LOOK (Round 168) ──
// { meme, reddit (Blur), twitch, speaker, split2 } -> each { text:{font,size,style,align,color}, subtitles, bg, canvas, layout, zoom } (formatDefaults.js).
// The server fills a new clip with its format's entry (backend/format_defaults.js); the Create page and the Clipper form preselect from it.
export const FORMAT_DEFAULTS_KEY = 'rc_format_defaults'

export function loadFormatDefaults() {
  try { return sanitizeFormatDefaults(localStorage.getItem(scopedKey(FORMAT_DEFAULTS_KEY)) || '{}') } catch { return sanitizeFormatDefaults({}) }
}

// The values a format starts with now (its saved ones over the older global defaults and the built-ins).
export function loadFormatLook(formatId) {
  let kit = null
  try { kit = loadDefaultCaptionKit() } catch { kit = null }
  return effectiveFor(loadFormatDefaults(), formatId === 'auto' ? 'speaker' : formatId === 'blur' ? 'reddit' : formatId, {
    textSize: loadDefaultTextSize(), reddit: loadRedditDefaults(), bg: loadDefaultBg(), canvas: loadDefaultCanvas(), kit,
  })
}

function storeFormatDefaults(next) {
  const stored = JSON.stringify(next)
  try { localStorage.setItem(scopedKey(FORMAT_DEFAULTS_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [FORMAT_DEFAULTS_KEY]: stored })
}
// Saves a change to one format ({ text: { size: 20 } }, { canvas: '1:1' }...); resolves to { ok, error } from the account's server copy.
export const saveFormatDefault = (formatId, patch) => storeFormatDefaults(patchFormat(loadFormatDefaults(), formatId, patch))
export const resetFormatDefault = formatId => storeFormatDefaults(resetFormat(loadFormatDefaults(), formatId))

// ── SAVED DEFAULT: SUBTITLE STYLE (Caption Kit) ──
// The { template, mode, overrides } a new clip's subtitles start with (editor Subtitles tab: "Save as my
// default"; backend/repurpose_v2_router.js reads the server copy for new clips). Never saved = null.
export const DEFAULT_CAPTION_KIT_KEY = 'rc_default_caption_kit'

export function loadDefaultCaptionKit() {
  try {
    const saved = JSON.parse(localStorage.getItem(scopedKey(DEFAULT_CAPTION_KIT_KEY)) || 'null')
    return saved && typeof saved === 'object' && typeof saved.template === 'string' ? saved : null
  } catch {
    return null
  }
}

// Resolves to { ok, error } from the account's server copy, like saveDefaultCaptionsEnabled.
export function saveDefaultCaptionKit(kit) {
  const stored = JSON.stringify({ template: String(kit?.template || ''), ...(kit?.mode ? { mode: kit.mode } : {}), ...(kit?.overrides && Object.keys(kit.overrides).length ? { overrides: kit.overrides } : {}) })
  try { localStorage.setItem(scopedKey(DEFAULT_CAPTION_KIT_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_CAPTION_KIT_KEY]: stored })
}

// ── SAVED DEFAULT: EDIT VARIATION ──
// The preset ('off' | 'low' | 'medium' | 'high', editPresets.js; backend edit_presets.js) a download
// gets for clips that haven't chosen one themselves. No saved preference = Low.
export const DEFAULT_VARIATION_KEY = 'rc_default_variation'

export function loadDefaultVariation() {
  try {
    const stored = localStorage.getItem(scopedKey(DEFAULT_VARIATION_KEY))
    return ['off', 'low', 'medium', 'high'].includes(stored) ? stored : 'low'
  } catch {
    return 'low'
  }
}

// Resolves to { ok, error } from the account's server copy, like saveDefaultCaptionsEnabled.
export function saveDefaultVariation(level) {
  const stored = ['off', 'low', 'medium', 'high'].includes(level) ? level : 'low'
  try { localStorage.setItem(scopedKey(DEFAULT_VARIATION_KEY), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [DEFAULT_VARIATION_KEY]: stored })
}

// A clip's preset: its own choice (editor / Create page), else the Profile default.
export function variationForClip(edits) {
  return ['off', 'low', 'medium', 'high'].includes(edits?.variation) ? edits.variation : loadDefaultVariation()
}

// ── SAVED DEFAULTS: PROGRESS BAR ──
// Whether a new clip starts with a progress bar. No saved preference = on. Same pattern as the sound effects default above.
export const DEFAULT_PROGRESS_KEY = 'rc_default_progress_enabled'

function loadOnByDefault(key) {
  try {
    const saved = localStorage.getItem(scopedKey(key))
    return saved === null ? true : saved === '1'
  } catch {
    return true
  }
}

function saveOnOff(key, enabled) {
  const stored = enabled ? '1' : '0'
  try { localStorage.setItem(scopedKey(key), stored) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [key]: stored })
}

export const loadDefaultProgressEnabled = () => loadOnByDefault(DEFAULT_PROGRESS_KEY)
export const saveDefaultProgressEnabled = enabled => saveOnOff(DEFAULT_PROGRESS_KEY, enabled)

// The progress bar's default colour (Profile). Yellow unless set.
export const DEFAULT_PROGRESS_COLOR_KEY = 'rc_default_progress_color'
export const DEFAULT_ACCENT_COLOR = '#FFD400'

function loadColor(key) {
  try {
    const saved = String(localStorage.getItem(scopedKey(key)) || '')
    return /^#[0-9a-f]{6}$/i.test(saved) ? saved.toUpperCase() : DEFAULT_ACCENT_COLOR
  } catch {
    return DEFAULT_ACCENT_COLOR
  }
}

function saveColor(key, color) {
  const value = String(color || '').toUpperCase()
  try { localStorage.setItem(scopedKey(key), value) } catch { /* storage blocked */ }
  return pushSettingsToServer({ [key]: value })
}

export const loadDefaultProgressColor = () => loadColor(DEFAULT_PROGRESS_COLOR_KEY)
export const saveDefaultProgressColor = color => saveColor(DEFAULT_PROGRESS_COLOR_KEY, color)

// ── SAVED BACKGROUND COLOR PRESETS ──
// The custom-color swatches saved on the Create page's background picker.
export const BG_COLOR_PRESETS_KEY = 'bgColorPresets'

export function loadBgColorPresets() {
  try { return JSON.parse(localStorage.getItem(scopedKey(BG_COLOR_PRESETS_KEY)) || '[]') } catch { return [] }
}

export function saveBgColorPresets(list) {
  try { localStorage.setItem(scopedKey(BG_COLOR_PRESETS_KEY), JSON.stringify(list)) } catch { /* storage full/blocked */ }
  pushSettingsToServer({ [BG_COLOR_PRESETS_KEY]: JSON.stringify(list) })
}

export function clearSession() {
  memoryDefaultLogo = ''
  accountSettingsSyncPromise = null
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  localStorage.removeItem(LAST_ACTIVE_KEY)
  // Clear ephemeral "which clip was I just editing" handoff state so the next
  // account to log in on this device never inherits it (these aren't scoped keys —
  // they're short-lived navigation state, not saved preferences).
  localStorage.removeItem('editClip')
  localStorage.removeItem('editClipList')
  localStorage.removeItem('editClipProjectId')
  try { sessionStorage.removeItem('rc_last_project') } catch { /* storage unavailable */ }
  // Best-effort: also clear the long-lived server cookie (an HttpOnly cookie
  // can't be removed from JS directly). Without this, a cleared session —
  // manual logout OR the 6-day inactivity auto-logout — would just get
  // silently revived by tryRestoreSession() on the next app open. Older,
  // not-yet-rebuilt backends 404 here, which is fine to ignore.
  api.post('/auth/logout').catch(() => {})
}

// Rolling inactivity check: any real use of the app resets the clock, so daily
// (or even weekly-ish) use keeps someone logged in forever. Only actually
// walking away for INACTIVITY_LIMIT_MS logs them out — once, on their next
// visit or API call. Safe to call often; it's cheap and a no-op when logged out.
// Wrapped in try/catch: a storage exception here (private-browsing quota limits,
// storage disabled, etc.) must never break an API call or look like a logout.
export function checkAndTrackActivity() {
  try {
    if (!isAuthenticated()) return
    const lastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY) || 0)
    const now = Date.now()
    if (lastActive && now - lastActive > INACTIVITY_LIMIT_MS) {
      clearSession()
      const publicPaths = ['/', '/signin', '/signup']
      const path = typeof window !== 'undefined' ? window.location.pathname.slice(APP_BASE.length) || '/' : '/'
      if (typeof window !== 'undefined' && !publicPaths.includes(path)) {
        window.location.href = `${APP_BASE}/signin?expired=1`
      }
      return
    }
    localStorage.setItem(LAST_ACTIVE_KEY, String(now))
  } catch { /* storage unavailable/blocked — never let this break a request */ }
}

// Silent session revival: if this device has no valid local token (e.g. it was
// closed and reopened and localStorage got cleared/evicted, or this is a fresh
// browser context), ask the backend whether its long-lived rc_token cookie is
// still valid. If so, restore the session without asking the user to sign in
// again — the cookie survives exactly the situations localStorage doesn't.
// Safe against an older, not-yet-rebuilt backend: a 404/network error here is
// swallowed and the app just behaves as it does today (falls through to sign-in).
export async function tryRestoreSession() {
  if (isAuthenticated()) return // fast path — already logged in, no network call needed
  try {
    const { data } = await api.get('/auth/session')
    if (data && data.token) saveSession(data)
  } catch { /* no valid cookie, offline, or backend not yet updated — stay logged out */ }
}

// On load, re-affirm a valid stored session so the app treats it as long-lived.
// (Installing the app to the home screen keeps this from being evicted by iOS.)
try {
  const stored = localStorage.getItem(TOKEN_KEY)
  if (stored && !isValidToken(stored)) localStorage.removeItem(TOKEN_KEY)
  checkAndTrackActivity() // catches a stale session the moment the app opens
} catch { /* storage unavailable */ }

// REQUEST SECURITY INTERCEPTOR: Automatically attaches your login session key (bearer token)
// to every query sent to the Python server, ensuring you only view your own projects.
api.interceptors.request.use((config) => {
  checkAndTrackActivity() // every API call both enforces and refreshes the rolling window
  // Retrieves token from browser storage (default to 'local-user' for demo mode)
  const token = localStorage.getItem('token') || 'local-user'
  config.headers.Authorization = `Bearer ${token}`
  // Reclipper 2–5 keep their own login cookie on the server (appSlot.js).
  if (APP_SLOT > 1) config.headers['X-Reclipper-App'] = String(APP_SLOT)
  return config
})

// CONNECTION ERROR HELPER: Intercepts server responses. If the Python server is off,
// it prints a helpful warning in plain English telling you to start the FastAPI server.
api.interceptors.response.use(
  response => response,
  error => {
    if (error?.message === 'Network Error') {
      error.message = `Cannot reach backend at ${API_BASE}. Make sure the backend is running: cd backend && npm start`
    }
    return Promise.reject(error)
  },
)
