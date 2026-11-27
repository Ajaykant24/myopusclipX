// R162: Speaker follow and the Podcast split are smart-cropped first (like Meme / Reddit), and "Run smart crop" works on existing clips.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'r162-test-'))
process.env.STORAGE_DIR = STORAGE
const main = require('../main')
const pipeline = require('../repurpose_v2_pipeline')
const faceTrack = require('../facetrack')

let server, base, tmp

// A 720x1280 portrait file holding a moving 16:9 picture (720x404) between two black bars: the "borders and static background" case.
function makeBarred(file) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=720x404:r=10:d=6', '-vf', 'pad=720:1280:0:438:black,format=yuv420p', '-pix_fmt', 'yuv420p', file])
}
function lumaAt(file, x, y) {
  const out = path.join(tmp, `p${Math.random()}.raw`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', `crop=4:4:${x}:${y}`, '-pix_fmt', 'gray', '-f', 'rawvideo', out])
  const d = fs.readFileSync(out)
  return d.reduce((a, b) => a + b, 0) / d.length
}
async function api(method, url, body) {
  const res = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json() }
}

test('set up', async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r162-src-'))
  fs.mkdirSync(main.CLIPS_DIR, { recursive: true })
  makeBarred(path.join(main.CLIPS_DIR, 'barred.mp4'))
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'nullsrc=s=720x1280:r=10:d=6', '-vf', 'geq=lum=random(1)*255:cb=128:cr=128,format=yuv420p', '-pix_fmt', 'yuv420p', path.join(main.CLIPS_DIR, 'full.mp4')])
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved' }])
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p1', user_id: 'u1', clips: [
    { clip_id: 'barred', clip_url: '/clips/barred.mp4', source_w: 720, source_h: 1280, format: 'speaker' },
  ] }])
  server = http.createServer(main.app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

test('detectAndCrop measures the moving picture of a barred file; skip (Twitch) leaves it whole; dryRun copies nothing', async () => {
  const file = path.join(main.CLIPS_DIR, 'barred.mp4')
  const probe = await pipeline.probeVideo(file)
  const out = path.join(tmp, 'copy.mp4')
  const found = await pipeline.detectAndCrop(file, out, probe, { encode: false, dryRun: true })
  assert.equal(found.cropped, true)
  // (the box sits just inside the picture's edge on purpose: never a strip of bar, a few pixels of picture lost)
  assert.ok(found.crop_y >= 438 && found.crop_y + found.crop_h <= 842 && found.crop_h >= 340 && found.crop_w >= 680, JSON.stringify(found))
  assert.equal(fs.existsSync(out), false, 'dryRun does not copy the file')
  const skipped = await pipeline.detectAndCrop(file, out, probe, { encode: false, skip: true })
  assert.equal(skipped.cropped, false); assert.equal(skipped.crop_detection, 'skipped')
})

test('the generation step no longer skips smart crop for Speaker follow and the Podcast split (only Twitch)', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'repurpose_v2_router.js'), 'utf8')
  assert.match(source, /skip: initialPayload\?\.format === 'twitch'/)
  assert.doesNotMatch(source, /skip: \[[^\]]*'speaker'/)
})

test('Speaker export of a clip with a smart crop has no black bar; without it the bars come through', async () => {
  const speaker = { clip_id: 'barred', format: 'speaker', speaker: { follow: 'lock', lockX: 0.5 }, ratio: 'original', text_hidden: true }
  const exportClip = async body => {
    const res = await fetch(`${base}/export/preview`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify(body) })
    const json = await res.json(); assert.equal(res.status, 200, JSON.stringify(json))
    return path.join(main.CLIPS_DIR, path.basename(json.url))
  }
  const plain = await exportClip(speaker)
  assert.ok(lumaAt(plain, 540, 40) < 30, 'without a crop the top of the 9:16 frame is the black bar')
  const projects = main.readJson(main.PROJECTS_FILE, [])
  projects[0].clips[0].source_crop = { x: 0, y: 438, w: 720, h: 404 }
  main.writeJson(main.PROJECTS_FILE, projects)
  const cropped = await exportClip(speaker)
  assert.notEqual(path.basename(cropped), path.basename(plain), 'the crop is part of the cache name')
  for (const y of [40, 500, 960, 1400, 1880]) assert.ok(lumaAt(cropped, 540, y) > 40, `row ${y} is picture, not bar (${lumaAt(cropped, 540, y)})`)
})

test('Podcast split export of a smart-cropped clip is made from the crop too', async () => {
  const res = await fetch(`${base}/export/preview`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify({ clip_id: 'barred', format: 'split2', split2: {}, ratio: 'original', text_hidden: true }) })
  const json = await res.json(); assert.equal(res.status, 200, JSON.stringify(json))
  const file = path.join(main.CLIPS_DIR, path.basename(json.url))
  for (const y of [40, 900, 1000, 1880]) assert.ok(lumaAt(file, 540, y) > 40, `row ${y} is picture, not bar`)
})

test('POST /clips/:id/smartcrop stores the measured box on the clip (and clears it when nothing can be cut)', async () => {
  const projects = main.readJson(main.PROJECTS_FILE, [])
  delete projects[0].clips[0].source_crop
  main.writeJson(main.PROJECTS_FILE, projects)
  const made = await api('POST', '/clips/barred/smartcrop', {})
  assert.equal(made.status, 200, JSON.stringify(made.json))
  assert.equal(made.json.cropped, true)
  const saved = main.readJson(main.PROJECTS_FILE, [])[0].clips[0]
  assert.ok(saved.source_crop && saved.source_crop.y >= 438 && saved.source_crop.y + saved.source_crop.h <= 842 && saved.source_crop.h >= 340, JSON.stringify(saved.source_crop))
  assert.equal(saved.source_w, 720)
  // a picture that moves everywhere has nothing to cut (full.mp4 is made in set up: a blocking ffmpeg here would drop the server's idle connection)
  const again = main.readJson(main.PROJECTS_FILE, [])
  again[0].clips.push({ clip_id: 'full', clip_url: '/clips/full.mp4', source_crop: { x: 0, y: 10, w: 100, h: 100 } })
  main.writeJson(main.PROJECTS_FILE, again)
  const none = await api('POST', '/clips/full/smartcrop', {})
  assert.equal(none.status, 200); assert.equal(none.json.cropped, false)
  assert.equal(main.readJson(main.PROJECTS_FILE, [])[0].clips[1].source_crop, undefined)
  const missing = await api('POST', '/clips/nope/smartcrop', {})
  assert.equal(missing.status, 404)
})

test('face tracks are cached per smart-crop box, and the crop is sent to the engine', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r162-ft-'))
  const file = path.join(main.CLIPS_DIR, 'barred.mp4')
  const calls = []
  const ask = async (filePath, name, userId, options) => { calls.push(options.path); return { v: 2, aspect: 9 / 16, keyframes: [], found: false } }
  const crop = { x: 0, y: 438, w: 720, h: 404 }
  await faceTrack.getTrack({ clipId: 'c', filePath: file, userId: 'u', dir, ask })
  await faceTrack.getTrack({ clipId: 'c', filePath: file, userId: 'u', dir, crop, ask })
  await faceTrack.getTrack({ clipId: 'c', filePath: file, userId: 'u', dir, crop, ask })      // cached
  assert.equal(calls.length, 2)
  assert.ok(!calls[0].includes('crop=')); assert.match(calls[1], /crop=0,438,720,404/)
  assert.notEqual(faceTrack.cacheFile(dir, 'c', 9 / 16, crop), faceTrack.cacheFile(dir, 'c', 9 / 16))
  assert.equal(path.basename(faceTrack.cacheFile(dir, 'c', 9 / 16)), 'c.json', 'the whole-file 9:16 name is unchanged')
})

test('R163 action tracks are cached per camera box and the camera box / crop reach the engine', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r163-ft-'))
  const file = path.join(main.CLIPS_DIR, 'barred.mp4')
  const calls = []
  const ask = async (filePath, name, userId, options) => { calls.push(options.path); return { v: 1, found: true, step: 0.25, keyframes: [{ t: 0, fx: 0.4, fy: 0.5, snap: false }] } }
  const base = { clipId: 'a', filePath: file, userId: 'u', dir, ask }
  await faceTrack.getAction(base)
  await faceTrack.getAction(base)                                                  // cached
  await faceTrack.getAction({ ...base, cam: [0.7, 0.05, 0.28, 0.3] })
  await faceTrack.getAction({ ...base, cam: [0.7, 0.05, 0.28, 0.3], crop: { x: 0, y: 438, w: 720, h: 404 } })
  assert.deepEqual(calls, ['/api/actiontrack', '/api/actiontrack?cam=0.7000,0.0500,0.2800,0.3000', '/api/actiontrack?cam=0.7000,0.0500,0.2800,0.3000&crop=0,438,720,404'])
  // the route answers with the track (and no stamp), and refuses a missing clip
  const made = await api('GET', '/clips/nope/actiontrack')
  assert.equal(made.status, 404)
})

test('tear down', () => { server.close(); setTimeout(() => process.exit(0), 100).unref() })
