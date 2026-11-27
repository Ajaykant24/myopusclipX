// R156: Blur backgrounds stay blurred, black borders of Clipper clips are cropped, and a repair puts blur back on Blur clips that came out black.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'r156-test-'))
process.env.STORAGE_DIR = STORAGE
const main = require('../main')
const borders = require('../border_crop')

let server, base, tmp

test('pickBorderCrop: steady bars are cropped, small / odd / unsteady ones are not', () => {
  const same = box => Array.from({ length: 20 }, () => box)
  assert.deepEqual(borders.pickBorderCrop(same([1280, 544, 0, 88]), 1280, 720), { x: 0, y: 88, w: 1280, h: 544 }, 'letterbox')
  assert.deepEqual(borders.pickBorderCrop(same([404, 720, 438, 0]), 1280, 720), { x: 438, y: 0, w: 404, h: 720 }, 'phone video in a 16:9 frame')
  assert.equal(borders.pickBorderCrop(same([1280, 712, 0, 4]), 1280, 720), null, 'a 1% border is not worth cropping')
  assert.equal(borders.pickBorderCrop(same([300, 200, 0, 0]), 1280, 720), null, 'a mostly black clip is left alone')
  assert.equal(borders.pickBorderCrop([[1280, 544, 0, 88], [1280, 600, 0, 60], [1000, 720, 100, 0], [1280, 720, 0, 0]], 1280, 720), null, 'unsteady bars')
  assert.equal(borders.pickBorderCrop([], 1280, 720), null)
  assert.deepEqual(borders.parseCrops('x crop=1280:544:0:88\ncrop=640:360:2:4'), [[1280, 544, 0, 88], [640, 360, 2, 4]])
})

test('set up', async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r156-src-'))
  fs.mkdirSync(main.CLIPS_DIR, { recursive: true })
  // 1280x720 with a bright picture 1280x544 in the middle and black bars above and below
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xd09030:s=1280x544:r=10:d=4', '-vf', 'pad=1280:720:0:88:black,format=yuv420p', '-pix_fmt', 'yuv420p', path.join(main.CLIPS_DIR, 'bars.mp4')])
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xd09030:s=1280x720:r=10:d=4', '-pix_fmt', 'yuv420p', path.join(main.CLIPS_DIR, 'bright.mp4')])
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved' }])
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p1', user_id: 'u1', clips: [
    { clip_id: 'bars', clip_url: '/clips/bars.mp4', source_w: 1280, source_h: 720 },
    { clip_id: 'bright', clip_url: '/clips/bright.mp4', source_w: 1280, source_h: 720 },
  ] }])
  server = http.createServer(main.app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

test('cropdetect finds the bars of a real file', async () => {
  const crop = await borders.detectBorderCrop(path.join(main.CLIPS_DIR, 'bars.mp4'), 1280, 720)
  assert.ok(crop, 'found')
  assert.equal(crop.w, 1280); assert.ok(Math.abs(crop.h - 544) <= 4 && Math.abs(crop.y - 88) <= 4, JSON.stringify(crop))
  assert.equal(await borders.detectBorderCrop(path.join(main.CLIPS_DIR, 'bright.mp4'), 1280, 720), null, 'no bars, no crop')
})

async function exportClip(body) {
  const res = await fetch(`${base}/export/preview`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify({ ratio: 'original', text_hidden: true, ...body }) })
  const json = await res.json()
  assert.equal(res.status, 200, JSON.stringify(json))
  return path.join(main.CLIPS_DIR, path.basename(json.url))
}
function lumaAt(file, x, y) {
  const out = path.join(tmp, `p${Math.random()}.raw`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', `crop=4:4:${x}:${y}`, '-pix_fmt', 'gray', '-f', 'rawvideo', out])
  const d = fs.readFileSync(out)
  return d.reduce((a, b) => a + b, 0) / d.length
}

test('a Blur request is never black: Reddit + blur (also an unknown bg_type) gives a blurred bright background, black gives black', async () => {
  const reddit = { clip_id: 'bright', format: 'reddit', video_transform: { scale: 1, ox: 0, oy: 0, x: 0, y: 120, w: 405, h: 304, mediaW: 405, mediaH: 304 } }
  const blur = await exportClip({ ...reddit, bg_type: 'blur', blur_strength: 42 })
  const unknown = await exportClip({ ...reddit, bg_type: 'Blur', blur_strength: 42 })
  const black = await exportClip({ ...reddit, bg_type: 'black' })
  assert.ok(lumaAt(blur, 20, 20) > 50, `blur background corner is bright (${lumaAt(blur, 20, 20)})`)
  assert.equal(path.basename(unknown), path.basename(blur), 'an unknown bg_type is the Blur request that went wrong, not black')
  assert.ok(lumaAt(black, 20, 20) < 40, 'black is black')
})

test('Meme export crops the black bars of a clip that carries source_crop (same as Reclipper)', async () => {
  const meme = { clip_id: 'bars', bg_type: 'black', video_transform: { scale: 1, ox: 0, oy: 0, x: 0, y: 180, w: 405, h: 229.5, mediaW: 405, mediaH: 229.5 } }
  const clips = main.readJson(main.PROJECTS_FILE, [])
  clips[0].clips[0].source_crop = { x: 0, y: 88, w: 1280, h: 544 }
  main.writeJson(main.PROJECTS_FILE, clips)
  const file = await exportClip(meme)
  const mid = lumaAt(file, 540, 960)
  const top = lumaAt(file, 540, 960 - 300)   // inside the video box, near its top edge
  assert.ok(mid > 80 && top > 80, `the picture fills the box with no black bar (${top}, ${mid})`)
})

test('repairBlurBackgrounds puts blur back on black Clipper Blur clips only', () => {
  const clip = (id, extra) => ({ clip_id: id, analysis_source: 'clipper', clipper: { format: 'blur' }, editor_payload: { format: 'reddit', bgType: 'black' }, ...extra })
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p', user_id: 'u1', clips: [
    clip('a'), clip('white', { editor_payload: { format: 'reddit', bgType: 'white' } }), clip('meme', { clipper: { format: 'meme' }, editor_payload: { format: 'meme', bgType: 'black' } }),
    { clip_id: 'rec', analysis_source: 'repurpose_v2', editor_payload: { format: 'reddit', bgType: 'black' } },
  ] }])
  main.repairBlurBackgrounds()
  const [a, white, meme, rec] = main.readJson(main.PROJECTS_FILE, [])[0].clips
  assert.equal(a.editor_payload.bgType, 'blur'); assert.equal(a.background_type, 'blur'); assert.ok(a.editor_payload.editedAt)
  assert.equal(white.editor_payload.bgType, 'white'); assert.equal(meme.editor_payload.bgType, 'black'); assert.equal(rec.editor_payload.bgType, 'black')
})

test('tear down', () => { server.close(); setTimeout(() => process.exit(0), 100).unref() })
