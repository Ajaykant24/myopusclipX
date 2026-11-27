// "Edit variation" presets for downloads (Round 118): Low (the default), Medium and High, plus Off.
//
// Vignette: ffmpeg's `angle` is the lens angle, so a LARGER angle is a STRONGER vignette (cos^4 falls
// to black near pi/2). Round 118 had it backwards (1.05-1.25 turned the corners black); it is now a few
// percent at the corners and each level adds a matching brightness lift (vignetteComp).
//
// Each level is a table of RANGES. The actual numbers for a clip are picked inside those ranges from a
// seed made of the clip id and the level, so the same clip always downloads the same file (the
// download cache keeps working) while different clips get different numbers.
//
// Everything here is small and meant to keep the picture and the sound recognisable: tiny colour and
// brightness moves, a little sharpness and fine grain, a very soft vignette, a slightly different
// pitch / volume / treble, a different frame rate, stripped metadata, and (High only) a zoom of at
// most 2% and a cut of at most 0.1 s from the END. Deliberately NOT here: rotation and mirror (the
// owner's choice), speed, pixelation, frame jumps, cross overlay, pixel shift, echo, waveform (they
// change what is shown or heard), video bitrate (the encode keeps crf 16 for sharp text) and an intro
// cut (it would put the subtitles and sound effects out of time).
//
// These are file-level and tone changes. They do not make reused footage "original" to a platform.

const crypto = require('crypto')

const LEVEL_IDS = ['low', 'medium', 'high']

// Grain (noise) is ffmpeg's integer strength and NEVER goes above 2: at 3 the encoder keeps every grain
// speck and the 14 s test clip grew from 3 MB to 32 MB (a slow download and upload on a phone).
// [min, max] ranges; a single number is fixed. Low must be gentler than Medium, Medium than High.
const LEVELS = {
  low: {
    brightness: [0.005, 0.015], contrast: [1.01, 1.02], saturation: [1.01, 1.03], gamma: [0.98, 1.02],
    sharpen: 0.3, noise: 1, vignetteAngle: 0, vignetteComp: 0, zoom: [1, 1], endCut: [0, 0], fps: '30',
    pitch: 1.01, volume: [1.08, 1.14], treble: 0.5, audioBitrate: '192k',
  },
  medium: {
    brightness: [0.01, 0.025], contrast: [1.02, 1.035], saturation: [1.03, 1.06], gamma: [0.97, 1.03],
    sharpen: 0.4, noise: 2, vignetteAngle: 0.16, vignetteComp: 0.006, zoom: [1, 1], endCut: [0, 0], fps: '30000/1001',
    pitch: 1.02, volume: [1.08, 1.14], treble: 1, audioBitrate: '192k',
  },
  high: {
    brightness: [0.015, 0.035], contrast: [1.03, 1.05], saturation: [1.05, 1.09], gamma: [0.95, 1.05],
    sharpen: 0.5, noise: 2, vignetteAngle: 0.22, vignetteComp: 0.012, zoom: [1.01, 1.02], endCut: [0.05, 0.1], fps: '30000/1001',
    pitch: 1.03, volume: [1.08, 1.14], treble: 1.5, audioBitrate: '224k',
  },
}

// The level a request asks for: 'low' | 'medium' | 'high', or null for Off / anything else.
function normalizeLevel(value) {
  const level = String(value || '').toLowerCase()
  return LEVEL_IDS.includes(level) ? level : null
}

// A repeatable stream of numbers in 0..1 for this clip and level.
function seededRandom(clipId, level) {
  const bytes = crypto.createHash('sha256').update(`edit-variation:${level}:${clipId}`).digest()
  let index = 0
  return () => {
    const value = bytes.readUInt16BE((index % 15) * 2) / 65535
    index += 1
    return value
  }
}

const round = (value, places) => Number(value.toFixed(places))

// The numbers for one clip at one level (null for Off).
function pickPresetValues(level, clipId) {
  const id = normalizeLevel(level)
  if (!id) return null
  const spec = LEVELS[id]
  const random = seededRandom(clipId, id)
  const pick = ([min, max], places) => round(min + (max - min) * random(), places)
  const trebleSign = random() < 0.5 ? -1 : 1
  const cut = pick(spec.endCut, 2)
  // A believable creation date in the last 1..10 days (the same for the same clip).
  const days = 1 + Math.floor(random() * 10)
  const created = new Date(Date.now() - days * 86400000)
  created.setUTCHours(Math.floor(random() * 24), Math.floor(random() * 60), Math.floor(random() * 60), 0)
  return {
    level: id,
    // The vignette darkens a little overall, so the level's brightness gets a small lift to cancel it.
    brightness: round(pick(spec.brightness, 3) + spec.vignetteComp, 3),
    contrast: pick(spec.contrast, 3),
    saturation: pick(spec.saturation, 3),
    gamma: pick(spec.gamma, 3),
    sharpen: spec.sharpen,
    noise: spec.noise,
    vignetteAngle: spec.vignetteAngle,
    zoom: pick(spec.zoom, 3),
    endCut: cut,
    fps: spec.fps,
    pitch: spec.pitch,
    volume: pick(spec.volume, 2),
    treble: round(trebleSign * spec.treble * (0.5 + 0.5 * random()), 2),
    audioBitrate: spec.audioBitrate,
    creationTime: created.toISOString().replace(/\.\d+Z$/, 'Z'),
  }
}

// The colour / sharpness / grain / vignette part of the foreground chain (starts with a comma).
function videoLookFilter(values) {
  if (!values) return ''
  const parts = [
    `eq=brightness=${values.brightness}:contrast=${values.contrast}:saturation=${values.saturation}:gamma=${values.gamma}`,
    // Cheap versions (measured on a 14 s 1080x1920 clip): a 3x3 luma-only sharpen and luma-only grain
    // cost about half of the 5x5 / all-plane ones and look the same at these strengths.
    `unsharp=3:3:${values.sharpen}:3:3:0`,
    `noise=c0s=${values.noise}:allf=t`,
  ]
  if (values.vignetteAngle > 0) parts.push(`vignette=angle=${values.vignetteAngle}:dither=0`)
  return `,${parts.join(',')}`
}

// The extra zoom (High): scale up a little and crop back to the media box, so the frame is the same
// size with its edges a hair tighter. Empty when there is no zoom. mediaW / mediaH are even integers.
function zoomFilter(values, mediaW, mediaH) {
  if (!values || !(values.zoom > 1)) return ''
  const even = n => Math.ceil(n / 2) * 2
  return `,scale=${even(mediaW * values.zoom)}:${even(mediaH * values.zoom)}:flags=lanczos,crop=${mediaW}:${mediaH}`
}

// The audio chain: the same pitch trick as the fixed export chain (asetrate + atempo), with this
// preset's ratio, a small treble move and the volume. `volume` overrides the preset's when the clip
// has its own non-default volume.
function audioFilter(values, { sampleRate = 48000, volume } = {}) {
  return [
    `aresample=${sampleRate}`,
    `asetrate=${Math.round(sampleRate * values.pitch)}`,
    `aresample=${sampleRate}`,
    `atempo=${(1 / values.pitch).toFixed(9)}`,
    `treble=g=${values.treble}`,
    `volume=${volume ?? values.volume}`,
  ].join(',')
}

module.exports = { LEVELS, LEVEL_IDS, normalizeLevel, pickPresetValues, videoLookFilter, zoomFilter, audioFilter }
