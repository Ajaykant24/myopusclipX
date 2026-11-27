// The rule engine: turns the AI's numbered beats (or the fallback beats) into an exact Edit Decision List, following the owner's editing rules.
//   - anchors -> exact times (snapped to the start of the word when a loud moment sits just before it)
//   - SFX by beat type, at most 4 per 10 s at full intensity, never closer than 1.5 s, never the same file twice in a row
//   - stickers at most one at a time, 2.5 s apart, placed beside the picture's subject: never on the text, the subtitles, a known face / facecam
//   - punch-in zooms on the biggest beats, shakes on heavy hits only, white flashes on cuts / reveals (at most 2)
//   - music by preset mood, ducked under the voice (the renderer measures the voice and sets the exact levels)
const catalog = require('./catalog')
const { PRESETS, STICKERS_ENABLED, MUSIC_DB_DEFAULT, sanitizeEdl, normalizePreset, clamp, r3 } = require('./edl')

const MIN_SFX_GAP = 1.5
const MIN_STICKER_GAP = 2.5
const STICKER_SECONDS = 1.1
const SAFE = { x0: 0.06, x1: 0.94, y0: 0.09, y1: 0.69 }          // platform safe area (fractions of the 1080x1920 frame)
const FRAME_ASPECT = 1080 / 1920

// What each kind of beat sounds like: the sound types to try (first one the preset allows wins) and how the sound meets the moment.
const BEAT_SOUNDS = {
  punchline: [['pop', 'impact_light']],
  fail: [['boing', 'buzzer', 'record_stop']],
  reveal: [['riser_short', 'reverse_swell', 'whoosh_short'], ['impact_heavy', 'impact_light']],
  shock: [['sub_boom', 'impact_heavy', 'impact_light', 'airhorn']],
  flex: [['impact_light', 'impact_heavy', 'airhorn'], ['ding', 'chime']],
  win: [['impact_light', 'impact_heavy', 'airhorn'], ['ding', 'chime']],
  money: [['cash', 'ding']],
  transition: [['whoosh_med', 'whoosh_short', 'whoosh_long']],
  wait_what: [['record_stop', 'glitch']],
  cringe: [['record_stop', 'boing']],
  big_play: [['impact_heavy', 'impact_light']],
}
const ZOOM_TYPES = ['shock', 'reveal', 'punchline', 'big_play', 'win', 'wait_what', 'fail', 'flex']
const TEXT_STICKER = { wait_what: 'text_wait_what', fail: 'text_l', win: 'text_w', shock: 'text_omg', cringe: 'text_bruh', punchline: 'text_lol', flex: 'text_sheesh', big_play: 'text_sheesh' }
const HEAVY = ['impact_heavy', 'sub_boom']

function anchorTime(anchor, { words, moments }) {
  const [kind, index] = String(anchor).split(':')
  const i = Number(index)
  if (kind === 'word') return words[i]?.start
  if (kind === 'peak') return moments.peaks[i]?.t
  if (kind === 'cut') return moments.cuts[i]
  return undefined
}

// A loud moment that lands just before a word is that word's start (a human editor lines the hit up with the word).
function snapToWord(t, words, tolerance = 0.15) {
  let best = null
  for (const w of words) {
    const d = Math.abs(w.start - t)
    if (d <= tolerance && (!best || d < best.d)) best = { d, t: w.start }
    if (w.start - t > tolerance) break
  }
  return best ? best.t : t
}

// Where the sound file starts so that its hit (or its end) lands on the moment. Used by the renderer too.
function soundStartTime(entry, sound) {
  if (!sound) return entry.t
  if (sound.anchor === 'end') return entry.t - sound.duration * (/riser|swell/.test(sound.type) ? 1 : 0.8)
  return entry.t - (sound.onset_offset_ms || 0) / 1000
}

// Sticker box (fractions of the frame) for a centre and a width fraction
function stickerBox(sticker, sticker_asset) {
  const aspect = sticker_asset ? sticker_asset.height / sticker_asset.width : 1
  const w = sticker.scale
  const h = w * aspect * FRAME_ASPECT
  return { x0: sticker.x - w / 2, x1: sticker.x + w / 2, y0: sticker.y - h / 2, y1: sticker.y + h / 2, w, h }
}

const overlaps = (a, b, margin = 0.015) => a.x0 < b.x1 + margin && a.x1 > b.x0 - margin && a.y0 < b.y1 + margin && a.y1 > b.y0 - margin

// Zones for a format when the exact layout is not known yet (the renderer passes the real ones at export time).
function defaultZones(format = 'meme', { split = 0.42 } = {}) {
  const avoid = []
  if (format === 'twitch') avoid.push({ x0: 0, x1: 1, y0: 0, y1: split + 0.02 })                    // the facecam panel (the face is in there)
  else if (format === 'reddit') avoid.push({ x0: 0.04, x1: 0.96, y0: 0.1, y1: 0.3 })               // the big text above the video
  else avoid.push({ x0: 0.06, x1: 0.94, y0: 0.08, y1: 0.27 })                                       // the text on screen above the video
  avoid.push({ x0: 0.04, x1: 0.96, y0: 0.64, y1: 0.78 })                                            // the subtitles' usual place
  return { safe: SAFE, avoid }
}

// Puts stickers beside the subject: candidate spots on the left / right, rejected when they touch anything in `avoid`
// (text, subtitles, a face / facecam) or leave the safe area; alternates sides; prefers the upper-middle of the picture.
function autoPlace(stickers, zones = defaultZones()) {
  const safe = zones.safe || SAFE
  const avoid = zones.avoid || []
  const cat = catalog.load()
  let lastSide = 0
  return stickers.map(sticker => {
    if (sticker.auto === false) return sticker
    const asset = cat.stickerById.get(sticker.id)
    const candidates = []
    for (const side of [-1, 1]) {
      for (let y = safe.y0; y <= safe.y1; y += 0.04) {
        const x = side < 0 ? safe.x0 + sticker.scale / 2 + 0.02 : safe.x1 - sticker.scale / 2 - 0.02
        candidates.push({ x, y, side })
      }
    }
    for (let y = safe.y0; y <= safe.y1; y += 0.06) candidates.push({ x: 0.5, y, side: 0 })
    let best = null
    for (const c of candidates) {
      const box = stickerBox({ ...sticker, x: c.x, y: c.y }, asset)
      if (box.x0 < safe.x0 || box.x1 > safe.x1 || box.y0 < safe.y0 || box.y1 > safe.y1) continue
      if (avoid.some(a => overlaps(box, a))) continue
      const score = Math.abs(c.y - 0.4) * 2 + (c.side === 0 ? 0.6 : 0) + (c.side === lastSide && c.side !== 0 ? 0.25 : 0)
      if (!best || score < best.score) best = { ...c, score }
    }
    if (!best) return { ...sticker, x: 0.5, y: 0.5, skip: true }   // nowhere safe: dropped by the caller
    lastSide = best.side
    return { ...sticker, x: r3(best.x), y: r3(best.y) }
  })
}

function buildEdl({ plan, source = 'rules', words = [], moments, durationSec, preset: presetId, intensity = 0.7, seed = 1, music = true, musicDb = MUSIC_DB_DEFAULT, format = '9:16', zonesFormat = 'meme', zones, split }) {
  const preset = PRESETS[normalizePreset(presetId)]
  const presetKey = normalizePreset(presetId)
  const rand = catalog.seeded(seed)
  const duration = Number(durationSec) || moments?.durationSec || 0
  const ctx = { words, moments }
  const level = clamp(Number(intensity) || 0, 0, 1)

  // 1. beats with exact times
  const beats = (plan?.beats || [])
    .map(b => {
      const raw = anchorTime(b.anchor, ctx)
      if (!Number.isFinite(raw) || raw < 0 || raw >= duration) return null
      return { ...b, t: Math.round(snapToWord(raw, words) * 1000) / 1000 }
    })
    .filter(Boolean)
    .sort((a, b) => b.strength - a.strength || a.t - b.t)

  // 2. sound effects
  const maxSfx = Math.floor((duration / 10) * 4 * level * preset.sfxScale + 1e-9)
  const used = []
  const sfx = []
  const chosenMoments = []
  const recent = []
  const allowedTypes = new Set(preset.sfxTypes)
  for (const beat of beats) {
    if (sfx.length >= maxSfx || !BEAT_SOUNDS[beat.type]) break
    if (presetKey === 'clean' && beat.type !== 'transition') continue
    if (chosenMoments.some(t => Math.abs(t - beat.t) < MIN_SFX_GAP)) continue
    if (beat.t < 0.2 && beat.type !== 'transition') continue
    const picks = []
    for (const options of BEAT_SOUNDS[beat.type]) {
      const type = options.find(o => allowedTypes.has(o))
      if (!type) continue
      const sound = catalog.pickSfx(type, { rand, avoid: recent.slice(-3) })
      if (sound) picks.push(sound)
    }
    if (!picks.length || sfx.length + picks.length > maxSfx + 1) continue
    chosenMoments.push(beat.t)
    for (const sound of picks) {
      sfx.push({ t: beat.t, id: sound.id, gain_db: 0, anchor: beat.anchor })
      recent.push(sound.id)
      used.push(sound)
    }
  }
  const soundsByEntry = id => catalog.load().sfxById.get(id)

  // 3. stickers
  const stickers = []
  if (STICKERS_ENABLED && preset.stickers > 0) {
    const maxStickers = Math.min(preset.stickers, Math.max(1, Math.round((duration / 10) * 2 * level + 0.5)))
    const recentStickers = []
    for (const beat of beats) {
      if (stickers.length >= maxStickers) break
      if (beat.emotion === 'none' && !TEXT_STICKER[beat.type]) continue
      if (beat.t < 0.3 || beat.t + STICKER_SECONDS > duration) continue
      if (stickers.some(s => Math.abs(s.t - beat.t) < MIN_STICKER_GAP + STICKER_SECONDS)) continue
      let asset = null
      const textId = TEXT_STICKER[beat.type]
      const textAllowed = preset.stickerKinds.includes('text') && textId && beat.strength >= 3 && rand() < 0.4
      const emotionOk = !preset.stickerOnly || preset.stickerOnly.includes(beat.emotion) || beat.emotion === 'laughing' && presetKey === 'funny'
      if (textAllowed) asset = catalog.load().stickerById.get(textId)
      if (!asset && beat.emotion !== 'none' && emotionOk) asset = catalog.pickSticker(beat.emotion, { rand, avoid: recentStickers.slice(-3) })
      if (!asset && preset.stickerOnly && beat.emotion !== 'none') asset = catalog.pickSticker(preset.stickerOnly.find(t => catalog.pickSticker(t)) || '', { rand })
      if (!asset) continue
      recentStickers.push(asset.id)
      stickers.push({ t: beat.t, dur: STICKER_SECONDS, id: asset.id, x: 0.75, y: 0.4, scale: asset.kind === 'text' ? 0.36 : 0.22, anim: 'pop', anchor: beat.anchor, auto: true })
    }
    stickers.sort((a, b) => a.t - b.t)
    // a soft pop with every sticker, unless a bigger sound already sits on that beat
    for (const s of stickers) {
      if (sfx.some(e => Math.abs(e.t - s.t) < 0.2)) continue
      const pop = catalog.pickSfx('pop', { rand, avoid: recent.slice(-3) })
      if (pop) { sfx.push({ t: s.t, id: pop.id, gain_db: -12, anchor: s.anchor }); recent.push(pop.id) }
    }
  }
  const placed = autoPlace(stickers, zones || defaultZones(zonesFormat, { split })).filter(s => !s.skip)

  // 4. zooms, shakes, flashes
  const zooms = []
  if (preset.zoomMax > 0) {
    const want = Math.min(preset.zoomMax, Math.max(1, Math.round((duration / 12) * (0.5 + level))))
    const to = r3(1 + (preset.zoom - 1) * (0.6 + 0.4 * level))
    for (const b of beats) {
      if (zooms.length >= want) break
      if (!ZOOM_TYPES.includes(b.type) || b.t > duration - 0.6) continue
      if (zooms.some(z => Math.abs(z.t - b.t) < 3)) continue
      zooms.push({ t: b.t, to, in: 0.12, hold: 0.25, out: 0.4 })
    }
    zooms.sort((a, b) => a.t - b.t)
  }
  const shakes = []
  if (preset.shakes) {
    for (const e of sfx) {
      const s = soundsByEntry(e.id)
      if (s && HEAVY.includes(s.type) && shakes.length < 3 && shakes.every(k => Math.abs(k.t - e.t) > 2)) shakes.push({ t: e.t, amp: 10, dur: 0.3 })
    }
  }
  const flashes = []
  for (const b of beats.slice().sort((a, c) => a.t - c.t)) {
    if (flashes.length >= preset.flashes) break
    if ((b.type === 'transition' || (b.type === 'reveal' && b.strength >= 4)) && flashes.every(f => Math.abs(f.t - b.t) > 4)) flashes.push({ t: b.t, dur: 0.15 })
  }

  // 5. music
  let musicEntry = null
  const content = plan?.content || 'talking'
  if (music && !(content === 'music_video' && !words.length)) {
    const mood = presetKey === 'story' ? (plan?.music?.mood === 'tense' ? 'tense' : 'story') : preset.music
    const track = catalog.pickMusic(mood, plan?.music?.energy || 3, { rand })
    if (track) {
      const gameplay = !words.length && content === 'gameplay'
      musicEntry = { track_id: track.id, start: 0, gain_db: gameplay ? musicDb - 4 : musicDb, duck: true, fade_in: 0.3, fade_out: 1.0 }
    }
  }

  return sanitizeEdl({
    version: 2, clip: { duration, fps: 30, format }, preset: presetKey, intensity: level, seed, mood: plan?.mood || '', source,
    music: musicEntry, sfx: sfx.sort((a, b) => a.t - b.t), stickers: placed, zooms, shakes, flashes,
  }, duration)
}

module.exports = { buildEdl, autoPlace, defaultZones, soundStartTime, stickerBox, snapToWord, anchorTime, BEAT_SOUNDS, SAFE, MIN_SFX_GAP, MIN_STICKER_GAP }
