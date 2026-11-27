// The face track of a clip (R150), from the clip engine's /api/facetrack, cached on disk per clip. Best effort: with no engine,
// or on any failure, nothing is cached and the caller shows a plain "could not follow the face" (the format then centres the crop).
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const engine = null

const inFlight = new Map()
const TRACK_VERSION = 2

// One file per clip, crop shape and smart-crop box (the 9:16 whole-file one keeps its old name).
function cacheFile(dir, clipId, aspect = 9 / 16, crop = null) {
  const shape = Math.abs(aspect - 9 / 16) < 0.001 ? '' : `@${aspect.toFixed(3)}`
  return path.join(dir, `${String(clipId).replace(/[^A-Za-z0-9_.-]+/g, '_')}${shape}${cropTag(crop)}.json`)
}

// R162: Speaker follow and the Podcast split work on the clip's smart-crop box, so their tracks are measured on it: x,y,w,h in pixels.
function cropTag(crop) { return crop ? `+c${crop.x}.${crop.y}.${crop.w}.${crop.h}` : '' }
function cropQuery(crop) { return crop ? `&crop=${crop.x},${crop.y},${crop.w},${crop.h}` : '' }

// A stamp of the clip file, so a re-made clip never reuses an old track.
function stampOf(filePath) {
  try {
    const stat = fs.statSync(filePath)
    return `${stat.size}-${Math.floor(stat.mtimeMs)}`
  } catch { return '' }
}

// What the app needs: the engine's answer without the per-sample faces (those stay on disk for the other formats).
function publicTrack(track) {
  if (!track) return null
  const { samples, ...rest } = track
  return rest
}

function read(dir, clipId, stamp, aspect, crop = null) {
  try {
    const track = JSON.parse(fs.readFileSync(cacheFile(dir, clipId, aspect, crop), 'utf8'))
    // (v 2 = the track also has `speaking` and `pair_tracks`; a track made before that is made again)
    return track.stamp === stamp && track.v === TRACK_VERSION ? track : null
  } catch { return null }
}

async function getTrack({ clipId, filePath, userId, dir, aspect = 9 / 16, crop = null, ask = engine.engineUploadFile }) {
  const stamp = stampOf(filePath)
  const key = `${clipId}:${stamp}:${aspect.toFixed(4)}${cropTag(crop)}`
  const cached = read(dir, clipId, stamp, aspect, crop)
  if (cached && Math.abs((cached.aspect || 0) - aspect) < 0.001) return cached
  if (inFlight.has(key)) return inFlight.get(key)
  const work = (async () => {
    const track = await ask(filePath, `${clipId}.mp4`, userId, { path: `/api/facetrack?aspect=${aspect.toFixed(5)}${cropQuery(crop)}`, timeoutMs: 3 * 60 * 1000 })
    const saved = { ...track, stamp, id: crypto.createHash('sha1').update(JSON.stringify(track.keyframes || [])).digest('hex').slice(0, 10) }
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${cacheFile(dir, clipId, aspect, crop)}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(saved))
    fs.renameSync(tmp, cacheFile(dir, clipId, aspect, crop))
    return saved
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, work)
  return work
}

// Who talks when (engine /api/speakerswitch, pyannote): the camera-switch timeline, cached per clip like the face track.
// Throws the engine's error: error.code is 'no_token' | 'not_installed' | 'model' when the speaker detector cannot run here.
async function getSwitch({ clipId, filePath, userId, dir, aspect = 9 / 16, crop = null, ask = engine.engineUploadFile }) {
  const stamp = stampOf(filePath)
  const file = cacheFile(dir, `${clipId}.switch`, aspect, crop)
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (cached.stamp === stamp && Math.abs((cached.aspect || 0) - aspect) < 0.001) return cached
  } catch { /* not cached */ }
  const key = `switch:${clipId}:${stamp}:${aspect.toFixed(4)}${cropTag(crop)}`
  if (inFlight.has(key)) return inFlight.get(key)
  const work = (async () => {
    const result = await ask(filePath, `${clipId}.mp4`, userId, { path: `/api/speakerswitch?aspect=${aspect.toFixed(5)}${cropQuery(crop)}`, timeoutMs: 15 * 60 * 1000 })
    const saved = { ...result, aspect: result.aspect ?? aspect, stamp }
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(saved))
    fs.renameSync(tmp, file)
    return saved
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, work)
  return work
}

// R163: where the action is in a gameplay clip over time (engine /api/actiontrack: what moves differently from the world, the streamer's
// camera box ignored), for the Twitch gameplay window. Cached per clip, camera box and smart-crop box. Best effort like the face track.
const ACTION_VERSION = 1
function camTag(cam) { return cam ? `+cam${cam.map(v => Math.round(v * 1000)).join('.')}` : '' }
function actionFile(dir, clipId, cam, crop) { return cacheFile(dir, `${clipId}.action${camTag(cam)}`, 9 / 16, crop) }
async function getAction({ clipId, filePath, userId, dir, cam = null, crop = null, ask = engine.engineUploadFile }) {
  const stamp = stampOf(filePath)
  const file = actionFile(dir, clipId, cam, crop)
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (cached.stamp === stamp && cached.v === ACTION_VERSION) return cached
  } catch { /* not cached */ }
  const key = `action:${clipId}:${stamp}${camTag(cam)}${cropTag(crop)}`
  if (inFlight.has(key)) return inFlight.get(key)
  const work = (async () => {
    const query = `${cam ? `cam=${cam.map(v => v.toFixed(4)).join(',')}` : ''}${cropQuery(crop)}`.replace(/^&/, '').replace(/^/, '?')
    const result = await ask(filePath, `${clipId}.mp4`, userId, { path: `/api/actiontrack${query === '?' ? '' : query}`, timeoutMs: 4 * 60 * 1000 })
    const saved = { ...result, stamp }
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(saved))
    fs.renameSync(tmp, file)
    return saved
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, work)
  return work
}

// R165: the streamer's camera in the clip FILE (the sharp cut). The engine's own answer for a Long-to-Short job is made on a 360p analysis copy, where a
// small webcam is a few pixels; this looks at the real clip. Cached per clip; throws when the engine cannot answer (the caller keeps the older answer).
const FACECAM_VERSION = 1
async function getFacecam({ clipId, filePath, userId, dir, ask = engine.engineUploadFile }) {
  const stamp = stampOf(filePath)
  const file = cacheFile(dir, `${clipId}.facecam`)
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (cached.stamp === stamp && cached.v === FACECAM_VERSION) return cached
  } catch { /* not cached */ }
  const key = `facecam:${clipId}:${stamp}`
  if (inFlight.has(key)) return inFlight.get(key)
  const work = (async () => {
    const result = await ask(filePath, `${clipId}.mp4`, userId, { path: '/api/facecam', timeoutMs: 3 * 60 * 1000 })
    const saved = { ...result, v: FACECAM_VERSION, stamp }
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(saved))
    fs.renameSync(tmp, file)
    return saved
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, work)
  return work
}

// "Auto framing": which layout a clip gets from its face track. Two separate people on screen for a good share of the clip -> the
// Podcast split; otherwise Speaker follow. (Camera-switch needs the slow speaker model, so it is never chosen automatically.)
const AUTO_SPLIT_SHARE = 0.35
function decideAuto(track) {
  const pair = track?.pair
  return pair && Number(pair.share) >= AUTO_SPLIT_SHARE ? 'split2' : 'speaker'
}

module.exports = { getTrack, getSwitch, getAction, getFacecam, ACTION_VERSION, publicTrack, stampOf, decideAuto, cacheFile, cropTag, AUTO_SPLIT_SHARE }
