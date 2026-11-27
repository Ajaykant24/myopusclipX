// Auto-Edit service: ties moments (what is in the clip) + plan (the one Gemini call) + rules (exact times) into an Edit Decision List.
// OFF (R169): switched off again at the owner's request; AUTOEDIT_ENABLED=1 in deploy.env would bring it back. With it off nothing here runs and every export is exactly as before.
const { analyseMoments } = require('./moments')
const { planEdit } = require('./plan')
const { buildEdl, defaultZones } = require('./rules')
const { normalizeSettings, sanitizeEdl } = require('./edl')
const catalog = require('./catalog')

const isEnabled = () => process.env.AUTOEDIT_ENABLED === '1'

// The account's Auto-Edit choices (Profile): rc_autoedit_enabled '1'|'0', rc_autoedit_preset, rc_autoedit_intensity (0-100), rc_autoedit_music '1'|'0'
function settingsFromUser(user) {
  const s = user?.settings || {}
  return normalizeSettings({
    enabled: s.rc_autoedit_enabled !== '0',
    preset: s.rc_autoedit_preset,
    intensity: s.rc_autoedit_intensity != null && s.rc_autoedit_intensity !== '' ? Number(s.rc_autoedit_intensity) / 100 : undefined,
    music: s.rc_autoedit_music !== '0',
    visuals: s.rc_autoedit_visuals === '1',
    musicDb: s.rc_autoedit_music_db != null && s.rc_autoedit_music_db !== '' ? Number(s.rc_autoedit_music_db) : undefined,
  })
}

const withTimeout = (promise, ms, fallback) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(fallback), ms))])

// Makes the EDL for one clip. Never throws: any failure gives null (the clip simply has no Auto-Edit). Logs the time of every stage.
//   words: [{word,start,end}] (the clip's subtitle words, in order)   callJson(prompt) -> raw model text (the app's existing Gemini JSON call), or undefined
async function generateForClip({ filePath, words = [], durationSec, format = 'meme', split, settings, callJson, seed, timeoutMs = 30000, hasAudio = true }) {
  const timings = {}
  try {
    const choice = normalizeSettings(settings)
    if (!choice.enabled) return null
    let t0 = Date.now()
    const moments = await analyseMoments(filePath, { durationSec, hasAudio })
    timings.moments_s = Math.round((Date.now() - t0) / 100) / 10
    t0 = Date.now()
    const planned = await withTimeout(planEdit({ words, moments, durationSec: moments.durationSec, callJson, preset: choice.preset }), timeoutMs, null)
      || { plan: require('./plan').fallbackPlan({ words, moments, preset: choice.preset }), source: 'rules' }
    timings.plan_s = Math.round((Date.now() - t0) / 100) / 10
    t0 = Date.now()
    const usedSeed = Number.isFinite(Number(seed)) ? Number(seed) >>> 0 : catalog.hashSeed(`${filePath}:${words.length}:${Math.round(moments.durationSec * 10)}`)
    const edl = buildEdl({
      plan: planned.plan, source: planned.source, words, moments, durationSec: moments.durationSec, preset: choice.preset, intensity: choice.intensity,
      seed: usedSeed, music: choice.music, musicDb: choice.musicDb, format: '9:16', zonesFormat: format, split,
    })
    // Sound and music only, unless the picture effects were asked for: the download then keeps the framing the editor preview shows.
    if (!choice.visuals) { edl.zooms = []; edl.shakes = []; edl.flashes = [] }
    timings.rules_s = Math.round((Date.now() - t0) / 100) / 10
    console.log(`[autoedit] ${edl.source} plan, preset ${edl.preset}: ${edl.sfx.length} sfx, ${edl.stickers.length} stickers, ${edl.zooms.length} zooms, ${edl.shakes.length} shakes, ${edl.flashes.length} flashes, music ${edl.music?.track_id || 'none'} (moments ${timings.moments_s}s, plan ${timings.plan_s}s, rules ${timings.rules_s}s)`)
    return { edl, source: planned.source, plan: planned.plan, moments, timings }
  } catch (error) {
    console.warn('[autoedit] could not make an edit:', String(error.message || error).slice(0, 200))
    return null
  }
}

module.exports = { isEnabled, settingsFromUser, generateForClip, sanitizeEdl, defaultZones, normalizeSettings }
