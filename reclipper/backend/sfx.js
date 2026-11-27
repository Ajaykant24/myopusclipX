// Sound effects: the library, the AI's placement of them in a new clip, and the ffmpeg graph that
// mixes them into a download.
//
// The sounds are made by sfx/make_sfx.js (synthesised with ffmpeg, nothing downloaded). Each is
// brought to the same loudness there, so SFX_GAIN alone sets how far under the voice they sit:
// the owner asked for them soft, never covering speech.
//
// Worth being straight about: added sounds are an ordinary edit. They make a clip livelier to
// watch; they do not make it "original" to Instagram's matching, and are not meant to.
const fs = require('fs')
const path = require('path')

const SFX_DIR = path.join(__dirname, 'sfx')

// id -> how long it lasts, and whether it ENDS on its moment (a riser builds up to the time it is
// placed at) instead of starting on it. Must match SOUND_EFFECTS in frontend/soundEffects.js.
// Sound effects: switched off for now at the owner's request. While off, the AI doesn't place any
// on new clips and downloads leave them out (saved ones are kept). Flip to true together with
// SOUND_EFFECTS_ENABLED in frontend/lib/client.js to bring them back.
const SOUND_EFFECTS_ENABLED = false

const SFX_LIBRARY = {
  whoosh: { label: 'Whoosh', duration: 0.6 },
  pop: { label: 'Pop', duration: 0.14 },
  click: { label: 'Click', duration: 0.06 },
  ding: { label: 'Ding', duration: 1.1 },
  boom: { label: 'Boom', duration: 1.4 },
  riser: { label: 'Riser', duration: 1.5, endsOnMoment: true },
}

// Linear gain on each sound in the mix (-13 dB): with the sounds made at -18 dB RMS, about 11 dB
// under a typical voice. Must match SFX_GAIN in frontend/soundEffects.js, so the preview sounds
// like the download.
const SFX_GAIN = 0.22
const MAX_SOUND_EFFECTS = 8
// The AI is asked for this many at most, and never closer together than this.
const MAX_AI_SOUND_EFFECTS = 4
const MIN_AI_GAP_SECONDS = 1.5

function sfxFile(sound) {
  return path.join(SFX_DIR, `${sound}.wav`)
}

// When a sound actually starts playing: a riser starts early so it ends on its moment.
function soundStart(effect) {
  const info = SFX_LIBRARY[effect.sound]
  return Math.max(0, effect.t - (info?.endsOnMoment ? info.duration : 0))
}

// Only known sounds at real times inside the clip, sorted, capped. Anything else is dropped
// rather than failing the clip or the download.
function sanitizeSoundEffects(list, durationSec = Infinity) {
  if (!Array.isArray(list)) return []
  const limit = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Infinity
  return list
    .map(item => ({ t: Number(item?.t), sound: String(item?.sound || '').toLowerCase().trim() }))
    .filter(item => SFX_LIBRARY[item.sound] && Number.isFinite(item.t) && item.t >= 0 && item.t < limit)
    .map(item => ({ t: Math.round(item.t * 100) / 100, sound: item.sound }))
    .sort((a, b) => a.t - b.t)
    .slice(0, MAX_SOUND_EFFECTS)
}

// The AI's picks, kept sensible: drops picks too close to an earlier one and caps the count.
function spaceOut(list, minGap = MIN_AI_GAP_SECONDS, max = MAX_AI_SOUND_EFFECTS) {
  const kept = []
  for (const item of list) {
    if (kept.length >= max) break
    if (kept.length && item.t - kept[kept.length - 1].t < minGap) continue
    kept.push(item)
  }
  return kept
}

// What a clip gets when the AI can't place anything (no speech, no key, a broken reply): one
// whoosh as it opens.
const FALLBACK_SOUND_EFFECTS = [{ t: 0, sound: 'whoosh' }]

// Words grouped into short lines with their start time, so the model can point at the exact
// moment a word is said without reading hundreds of single-word lines.
function timedLines(words, maxWords = 6, maxGap = 0.6) {
  const lines = []
  let current = null
  for (const item of words || []) {
    const word = String(item?.word || '').trim()
    const start = Number(item?.start)
    if (!word || !Number.isFinite(start)) continue
    const gap = current ? start - current.end : 0
    if (!current || current.words.length >= maxWords || gap > maxGap) {
      current = { start, end: Number(item.end) || start, words: [] }
      lines.push(current)
    }
    current.words.push(`${word}@${start.toFixed(2)}`)
    current.end = Number(item.end) || start
  }
  return lines.map(line => `[${line.start.toFixed(2)}s] ${line.words.join(' ')}`).join('\n')
}

function soundEffectsPrompt(words, transcript, durationSec) {
  return `You add sound effects to a short vertical video (Reels/TikTok), like a good human editor would. The video is ${durationSec.toFixed(1)} seconds long.

Available sounds:
- whoosh: quick air rush. Use at the very start (t=0) as the clip opens, or on a sudden cut or change of topic.
- pop: light bubble pop. Use when a new point or a funny line lands.
- click: tiny tick. Use for a small, precise beat (a number, a name, a quick "yes").
- ding: bright bell. Use when something positive, smart or correct is revealed.
- boom: deep cinematic hit. Use ONLY for a genuinely shocking, huge or dramatic moment.
- riser: rising suspense. It builds up and ENDS at the time you give, so put t at the start of the reveal it leads into. Use only when there is a real build-up and reveal.

Below is what is said, with the start time of every word (word@seconds), grouped into lines.

${timedLines(words)}

Full transcript: "${String(transcript || '').slice(0, 3000)}"

Pick 2 to ${MAX_AI_SOUND_EFFECTS} moments:
- Usually start with a whoosh at t=0.
- Put each other sound exactly at the start time of the word it reacts to: the punchline, the reveal, the shocking number, the key word. Not in the middle of ordinary talking.
- Match the clip's mood. Don't use boom or riser on a calm, light or sad clip.
- Keep sounds at least ${MIN_AI_GAP_SECONDS} seconds apart. Fewer, well-placed sounds are better than many.

Return JSON only: an array like [{"t": 0, "sound": "whoosh"}, {"t": 3.42, "sound": "pop"}].`
}

// One text-only AI call placing the clip's sound effects. Never throws: anything unusable gives
// FALLBACK_SOUND_EFFECTS. callJson(prompt) returns the model's raw text.
async function planSoundEffects({ words, transcript, durationSec, callJson }) {
  const duration = Number(durationSec)
  const hasWords = Array.isArray(words) && words.length > 0
  if (!hasWords || !Number.isFinite(duration) || duration <= 0 || typeof callJson !== 'function') {
    return [...FALLBACK_SOUND_EFFECTS]
  }
  try {
    const raw = await callJson(soundEffectsPrompt(words, transcript, duration))
    const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const parsed = JSON.parse(text)
    const picks = spaceOut(sanitizeSoundEffects(parsed, duration))
    if (!picks.length) return [...FALLBACK_SOUND_EFFECTS]
    return picks
  } catch (error) {
    console.warn('[sfx] Sound-effect placement failed, using the opening whoosh only:', error.message)
    return [...FALLBACK_SOUND_EFFECTS]
  }
}

// The audio part of an export's -filter_complex when the clip has sound effects.
//   firstInputIndex: the ffmpeg input number of the first sound file (they follow in order).
//   mainAudio: the filter chain for the clip's own audio ('[0:a]...'), or null for a silent clip
//              (then the sounds play over silence the length of the clip).
// Returns { inputs: ['-i', file, ...], filter: '...[aout]' }, or null when there's nothing to add.
function buildSoundEffectsMix({ effects, firstInputIndex, mainAudioFilter, durationSec }) {
  const list = sanitizeSoundEffects(effects).filter(effect => fs.existsSync(sfxFile(effect.sound)))
  if (!list.length) return null
  const inputs = []
  const parts = []
  const labels = []
  const format = 'aformat=sample_rates=48000:channel_layouts=stereo'
  if (mainAudioFilter) {
    parts.push(`[0:a]${mainAudioFilter},${format}[amain]`)
  } else {
    const duration = Math.max(0.1, Number(durationSec) || 0.1)
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${duration.toFixed(3)}[amain]`)
  }
  list.forEach((effect, index) => {
    inputs.push('-i', sfxFile(effect.sound))
    const delayMs = Math.round(soundStart(effect) * 1000)
    // A riser placed near the start would begin before 0; its early part is cut instead.
    const info = SFX_LIBRARY[effect.sound]
    const skip = info.endsOnMoment ? Math.max(0, info.duration - effect.t) : 0
    const trim = skip > 0 ? `atrim=start=${skip.toFixed(3)},asetpts=PTS-STARTPTS,` : ''
    // The sounds are mono: copied into both channels at full level, as a browser plays them (a
    // plain stereo conversion would make them 3 dB quieter than the editor's preview).
    parts.push(`[${firstInputIndex + index}:a]${trim}pan=stereo|c0=c0|c1=c0,${format},volume=${SFX_GAIN},adelay=${delayMs}|${delayMs}[sfx${index}]`)
    labels.push(`[sfx${index}]`)
  })
  // normalize=0 keeps the clip's own audio at exactly its level; duration=first ends the mix with
  // the clip, so a sound near the end can't make the video longer.
  parts.push(`[amain]${labels.join('')}amix=inputs=${labels.length + 1}:duration=first:dropout_transition=0:normalize=0[aout]`)
  return { inputs, filter: parts.join(';') }
}

module.exports = {
  SOUND_EFFECTS_ENABLED,
  SFX_LIBRARY,
  SFX_GAIN,
  FALLBACK_SOUND_EFFECTS,
  sanitizeSoundEffects,
  planSoundEffects,
  buildSoundEffectsMix,
  soundStart,
  timedLines,
}
