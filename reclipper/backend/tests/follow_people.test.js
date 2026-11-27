// R153: Meme / Reddit "follow people": the picture in a 9:16 box is a crop that moves with the face (not a fixed centre crop and never squashed).
// A real /export/preview on a generated clip whose brightness grows with x, so a frame's mean level says where the crop sat.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'follow-test-'))
process.env.STORAGE_DIR = STORAGE
const main = require('../main')
const speaker = require('../speaker_layout')

let server
let base
let tmp

test('set up', async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'follow-src-'))
  fs.mkdirSync(main.CLIPS_DIR, { recursive: true })
  const file = path.join(main.CLIPS_DIR, 'follow.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=10:d=8', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest',
    '-vf', "format=yuv420p,geq=lum='255*X/W':cb=128:cr=128", '-pix_fmt', 'yuv420p', '-c:a', 'aac', file])
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved' }])
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p1', user_id: 'u1', clips: [{ clip_id: 'follow', clip_url: '/clips/follow.mp4', source_w: 1920, source_h: 1080 }] }])
  server = http.createServer(main.app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

async function exportClip(extra) {
  const body = {
    clip_id: 'follow', ratio: 'original', bg_type: 'black', bg_custom_color: '#000000', text_hidden: true,
    video_transform: { scale: 1, ox: 0, oy: 0, x: 40.5, y: 72, w: 324, h: 576 },     // a 9:16 box on the 405 x 720 stage
    ...extra,
  }
  const res = await fetch(`${base}/export/preview`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify(body) })
  const json = await res.json()
  assert.equal(res.status, 200, JSON.stringify(json))
  assert.ok(json.url, JSON.stringify(json))
  return path.join(main.CLIPS_DIR, path.basename(json.url))
}

// Mean luma of the picture box (864 x 1536 at 108,192 of the 1080 x 1920 canvas) at time t.
function boxLevel(file, t) {
  const out = path.join(tmp, `f${Math.random()}.yuv`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=864:1536:108:192', '-pix_fmt', 'gray', '-f', 'rawvideo', out])
  const data = fs.readFileSync(out)
  let sum = 0
  for (let i = 0; i < data.length; i += 7) sum += data[i]
  return sum / Math.ceil(data.length / 7)
}

test('without follow the box shows the centre of the picture; with follow it moves with the track and is not squashed', async () => {
  const plain = await exportClip({})
  const centre = boxLevel(plain, 1)
  const lock = async cx => boxLevel(await exportClip({ follow: { kf: [[0, cx, 1], [8, cx, 0]] } }), 1)
  const a = await lock(0.3)
  const b = await lock(0.7)
  const centreOf = level => 0.3 + ((level - a) / (b - a)) * 0.4
  assert.ok(Math.abs(centreOf(centre) - 0.5) < 0.02, `plain export sits at the centre (${centreOf(centre).toFixed(3)})`)

  const track = { follow: 'face', kf: [[0, 0.3, 1], [2, 0.3, 0], [4, 0.6, 0], [5, 0.7, 1], [8, 0.7, 0]] }
  const moving = await exportClip({ follow: { kf: track.kf } })
  const g = speaker.geometry(1920, 1080, 864 / 1536)
  for (const t of [0.5, 3, 3.5, 4.5, 6.5]) {
    const measured = centreOf(boxLevel(moving, t))
    const expected = (speaker.xAt(track, 1920, 1080, t, 864 / 1536) + g.w / 2) / 1920
    assert.ok(Math.abs(measured - expected) < 0.03, `t=${t}: crop centre ${measured.toFixed(3)} vs ${expected.toFixed(3)}`)
  }
  // Not squashed: the visible slice is full height and 9:16 wide (g.w / 1080 of the picture), not the whole width squeezed in.
  assert.ok(Math.abs(g.w / g.h - 864 / 1536) < 0.005)
  assert.ok(g.w < 700, 'a narrow slice of the 1920-wide picture')
})

test('a clip that is already the box shape (nothing to follow) renders like before', async () => {
  const same = await exportClip({ follow: { kf: [[0, 0.5, 1], [8, 0.5, 0]] }, video_transform: { scale: 1, ox: 0, oy: 0, x: 0, y: 0, w: 405, h: 720 } })
  assert.ok(fs.statSync(same).size > 1000)
})

test('tear down', () => {
  server.close()
  setTimeout(() => process.exit(0), 100).unref()
})
