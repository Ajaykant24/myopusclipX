// Sound effects on a clip: the list of sounds, the clean-up rule, and the editor's preview player.
// The download mixes the same sounds on the server (backend/sfx.js); the values marked "must
// match" have to agree with it so the preview sounds like the download.

import { SOUND_EFFECTS_ENABLED } from './lib/client'

// Must match SFX_LIBRARY in backend/sfx.js. endsOnMoment: the sound builds up and ENDS at its
// time (a riser), instead of starting at it.
export const SOUND_EFFECTS = [
  { id: 'whoosh', label: 'Whoosh', duration: 0.6 },
  { id: 'pop', label: 'Pop', duration: 0.14 },
  { id: 'click', label: 'Click', duration: 0.06 },
  { id: 'ding', label: 'Ding', duration: 1.1 },
  { id: 'boom', label: 'Boom', duration: 1.4 },
  { id: 'riser', label: 'Riser', duration: 1.5, endsOnMoment: true },
]
const BY_ID = Object.fromEntries(SOUND_EFFECTS.map(item => [item.id, item]))

// How loud the sounds sit under the clip's own audio. Must match SFX_GAIN in backend/sfx.js.
export const SFX_GAIN = 0.22
const MAX_SOUND_EFFECTS = 8

// Same rule as the server's sanitizeSoundEffects: known sounds at real times, sorted, capped.
export function cleanSoundEffects(list) {
  if (!Array.isArray(list)) return []
  return list
    .map(item => ({ t: Number(item?.t), sound: String(item?.sound || '').toLowerCase() }))
    .filter(item => BY_ID[item.sound] && Number.isFinite(item.t) && item.t >= 0)
    .map(item => ({ t: Math.round(item.t * 100) / 100, sound: item.sound }))
    .sort((a, b) => a.t - b.t)
    .slice(0, MAX_SOUND_EFFECTS)
}

// What a download sends as sound_effects for a clip's saved edits: its sounds, unless switched off
// (on the clip, or the whole feature: SOUND_EFFECTS_ENABLED).
export function soundEffectsForExport(edits) {
  if (!SOUND_EFFECTS_ENABLED || !edits || edits.sfxEnabled === false) return []
  return cleanSoundEffects(edits.sfx)
}

// When a sound starts playing, and how far into the file (a riser near the start is cut, as in
// the download).
export function soundTiming(effect) {
  const info = BY_ID[effect.sound]
  if (!info?.endsOnMoment) return { start: effect.t, offset: 0 }
  return { start: Math.max(0, effect.t - info.duration), offset: Math.max(0, info.duration - effect.t) }
}

export function soundLabel(id) {
  return BY_ID[id]?.label || id
}

// Plays the sounds in the editor's preview. Web Audio rather than <audio> elements: phones only
// let a page start sound from a tap, and an <audio>.play() fired later from the playback clock
// would be blocked. The context is unlocked on the first tap anywhere, then plays freely.
export function createSoundEffectsPlayer() {
  const AudioContextClass = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null
  let ctx = null
  const buffers = {}
  const loading = {}
  const playing = new Set()

  function context() {
    if (!ctx && AudioContextClass) {
      try { ctx = new AudioContextClass() } catch { ctx = null }
    }
    return ctx
  }

  function load(id) {
    const audio = context()
    if (!audio || buffers[id] || loading[id]) return loading[id]
    loading[id] = fetch(`/sfx/${id}.mp3`)
      .then(response => response.arrayBuffer())
      .then(data => new Promise((resolve, reject) => audio.decodeAudioData(data, resolve, reject)))
      .then(buffer => { buffers[id] = buffer })
      .catch(() => { delete loading[id] })
    return loading[id]
  }

  function unlock() {
    const audio = context()
    if (audio && audio.state === 'suspended') audio.resume().catch(() => {})
    SOUND_EFFECTS.forEach(item => load(item.id))
  }

  function play(id, offset = 0) {
    const audio = context()
    const buffer = buffers[id]
    if (!audio || !buffer) { load(id); return }
    if (audio.state === 'suspended') audio.resume().catch(() => {})
    const source = audio.createBufferSource()
    const gain = audio.createGain()
    gain.gain.value = SFX_GAIN
    source.buffer = buffer
    source.connect(gain)
    gain.connect(audio.destination)
    source.onended = () => playing.delete(source)
    playing.add(source)
    source.start(0, Math.min(Math.max(0, offset), Math.max(0, buffer.duration - 0.01)))
  }

  function stopAll() {
    for (const source of playing) {
      try { source.stop() } catch { /* already stopped */ }
    }
    playing.clear()
  }

  function close() {
    stopAll()
    if (ctx) ctx.close().catch(() => {})
    ctx = null
  }

  return { unlock, load, play, stopAll, close, isPlaying: () => playing.size > 0 }
}
