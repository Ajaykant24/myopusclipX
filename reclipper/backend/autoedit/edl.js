// The Edit Decision List: the one place an Auto-Edit lives. The AI + rule engine write it, the editor shows it, the renderer only reads it.
// Shape (version 1) follows the owner's brief:
//   { version, clip:{duration,fps,format}, preset, intensity, seed,
//     music:{track_id,start,gain_db,duck,fade_in,fade_out} | null,
//     sfx:[{t,id,gain_db,anchor}], stickers:[{t,dur,id,x,y,scale,anim,anchor,auto}],
//     zooms:[{t,to,in,hold,out}], shakes:[{t,amp,dur}], flashes:[{t,dur}], mood, source }
const catalog = require('./catalog')

const EDL_VERSION = 2          // v2: music sits at -14 dB under the voice (v1 lists were -6 / -10 and are lowered by 8 dB when loaded)
// Reaction stickers (emoji and word pictures) are switched OFF at the owner's request: nothing makes them and stored ones are dropped.
// The code stays, so they can come back by flipping this one constant.
const STICKERS_ENABLED = false
const MUSIC_DB_DEFAULT = -14      // dB under the voice
const MUSIC_DB_MIN = -24
const MUSIC_DB_MAX = -8
const PRESET_IDS = ['funny', 'hype', 'story', 'clean']

// Everything a preset changes (owner's table 3.5). sfxScale multiplies the density ("at most 4 per 10 s at intensity 1");
// stickers: max per clip; zoom: how far a punch-in goes; shakes / flashes: allowed or not.
const PRESETS = {
  funny: { label: 'Funny', sfxScale: 1, sfxTypes: ['pop', 'boing', 'record_stop', 'buzzer', 'impact_light', 'whoosh_short', 'glitch', 'airhorn', 'ding', 'chime', 'cash'], stickers: 6, stickerKinds: ['emoji', 'text'], zoom: 1.12, zoomMax: 4, shakes: false, flashes: 1, music: 'funny' },
  hype: { label: 'Hype (gaming)', sfxScale: 1, sfxTypes: ['impact_heavy', 'impact_light', 'whoosh_med', 'whoosh_short', 'sub_boom', 'glitch'], stickers: 5, stickerKinds: ['emoji', 'text'], stickerOnly: ['fire', 'skull', '100', 'hype', 'shocked', 'flex', 'win'], zoom: 1.12, zoomMax: 4, shakes: true, flashes: 2, music: 'hype' },
  story: { label: 'Story / mystery', sfxScale: 0.65, sfxTypes: ['riser_short', 'sub_boom', 'whoosh_long', 'reverse_swell', 'heartbeat', 'impact_light', 'ding', 'cash'], stickers: 2, stickerKinds: ['emoji'], stickerOnly: ['shocked', 'eyes'], zoom: 1.06, zoomMax: 2, shakes: false, flashes: 1, music: 'story' },
  clean: { label: 'Clean', sfxScale: 0.3, sfxTypes: ['whoosh_short', 'whoosh_med'], stickers: 0, stickerKinds: [], zoom: 1, zoomMax: 0, shakes: false, flashes: 0, music: 'clean' },
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const num = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : fallback)
const r2 = v => Math.round(v * 100) / 100
const r3 = v => Math.round(v * 1000) / 1000

function normalizePreset(value) {
  const v = String(value || '').toLowerCase()
  return PRESETS[v] ? v : 'funny'
}

// The user's choices (Profile defaults / the editor): on/off, preset, intensity 0..1, music volume trim.
function normalizeSettings(raw = {}) {
  return {
    enabled: raw.enabled !== false && raw.enabled !== '0',
    preset: normalizePreset(raw.preset),
    intensity: r2(clamp(num(raw.intensity, 0.7), 0, 1)),
    music: raw.music !== false && raw.music !== '0',
    // R169: punch-in zooms, shakes and flashes change the framing, so the download no longer matches the editor preview: off unless asked for
    visuals: raw.visuals === true || raw.visuals === '1',
    // how far under the voice the music sits, in dB (the Profile / editor volume): -14 by default, never louder than -8
    musicDb: r2(clamp(num(raw.musicDb, MUSIC_DB_DEFAULT), MUSIC_DB_MIN, MUSIC_DB_MAX)),
  }
}

// Whatever a client / the AI produced -> a clean EDL. Unknown assets and out-of-range times are dropped, never fatal.
function sanitizeEdl(raw, durationSec = Infinity) {
  if (!raw || typeof raw !== 'object') return null
  const limit = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Infinity
  const cat = catalog.load()
  const inClip = t => Number.isFinite(t) && t >= 0 && t < limit
  const list = (value, cap) => (Array.isArray(value) ? value.slice(0, cap) : [])
  const sfx = list(raw.sfx, 24)
    .map(e => ({ t: r3(num(e?.t, NaN)), id: String(e?.id || ''), gain_db: r2(clamp(num(e?.gain_db, 0), -24, 6)), anchor: String(e?.anchor || '') }))
    .filter(e => inClip(e.t) && cat.sfxById.has(e.id)).sort((a, b) => a.t - b.t)
  const stickers = !STICKERS_ENABLED ? [] : list(raw.stickers, 12)
    .map(e => ({
      t: r3(num(e?.t, NaN)), dur: r2(clamp(num(e?.dur, 1.1), 0.5, 2.5)), id: String(e?.id || ''),
      x: r3(clamp(num(e?.x, 0.75), 0, 1)), y: r3(clamp(num(e?.y, 0.4), 0, 1)), scale: r3(clamp(num(e?.scale, 0.22), 0.08, 0.6)),
      anim: e?.anim === 'none' ? 'none' : 'pop', anchor: String(e?.anchor || ''), auto: e?.auto !== false,
    }))
    .filter(e => inClip(e.t) && cat.stickerById.has(e.id)).sort((a, b) => a.t - b.t)
  const zooms = list(raw.zooms, 8)
    .map(e => ({ t: r3(num(e?.t, NaN)), to: r3(clamp(num(e?.to, 1.12), 1, 1.3)), in: r3(clamp(num(e?.in, 0.12), 0.05, 0.6)), hold: r3(clamp(num(e?.hold, 0.25), 0, 2)), out: r3(clamp(num(e?.out, 0.4), 0.1, 1.2)) }))
    .filter(e => inClip(e.t)).sort((a, b) => a.t - b.t)
  const shakes = list(raw.shakes, 6)
    .map(e => ({ t: r3(num(e?.t, NaN)), amp: r2(clamp(num(e?.amp, 10), 2, 20)), dur: r2(clamp(num(e?.dur, 0.3), 0.1, 0.8)) }))
    .filter(e => inClip(e.t)).sort((a, b) => a.t - b.t)
  const flashes = list(raw.flashes, 3)
    .map(e => ({ t: r3(num(e?.t, NaN)), dur: r3(clamp(num(e?.dur, 0.15), 0.05, 0.4)) }))
    .filter(e => inClip(e.t)).sort((a, b) => a.t - b.t)
  let music = null
  if (raw.music && cat.musicById.has(String(raw.music.track_id))) {
    music = {
      track_id: String(raw.music.track_id), start: r3(Math.max(0, num(raw.music.start, 0))), gain_db: r2(clamp(num(raw.music.gain_db, MUSIC_DB_DEFAULT) - (Number(raw.version) >= 2 ? 0 : 8), -30, MUSIC_DB_MAX)),
      duck: raw.music.duck !== false, fade_in: r2(clamp(num(raw.music.fade_in, 0.3), 0, 3)), fade_out: r2(clamp(num(raw.music.fade_out, 1), 0, 4)),
    }
  }
  return {
    version: EDL_VERSION,
    clip: { duration: r2(num(raw.clip?.duration, Number.isFinite(limit) ? limit : 0)), fps: num(raw.clip?.fps, 30), format: String(raw.clip?.format || '9:16') },
    preset: normalizePreset(raw.preset), intensity: r2(clamp(num(raw.intensity, 0.7), 0, 1)), seed: Math.trunc(num(raw.seed, 1)) >>> 0,
    mood: String(raw.mood || ''), source: raw.source === 'gemini' ? 'gemini' : 'rules',
    music, sfx, stickers, zooms, shakes, flashes,
  }
}

// What changes the rendered pixels / audio: used for the export cache key and the "anything to render?" check.
function hasEffects(edl) {
  return Boolean(edl && (edl.music || edl.sfx?.length || edl.stickers?.length || edl.zooms?.length || edl.shakes?.length || edl.flashes?.length))
}

module.exports = { STICKERS_ENABLED, MUSIC_DB_DEFAULT, MUSIC_DB_MIN, MUSIC_DB_MAX, EDL_VERSION, PRESETS, PRESET_IDS, normalizePreset, normalizeSettings, sanitizeEdl, hasEffects, clamp, num, r2, r3 }
