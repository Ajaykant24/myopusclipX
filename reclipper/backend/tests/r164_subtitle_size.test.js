// R164: subtitles are the same pixel size in every output size (they used to shrink to 56% on 1:1 and 16:9), and downloads made before are not reused.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'r164-test-'))
const main = require('../main')
const { saveClipWords } = require('../captions')

let server, base
const WORDS = 'this is a test of how big the subtitles are on every screen shape and size'.split(' ').map((word, i) => ({ word, start: i * 0.3, end: i * 0.3 + 0.28 }))

async function post(url, body) {
  const res = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify(body) })
  return { status: res.status, json: await res.json() }
}
const sizesOf = ass => [...new Set([...ass.split('[Events]')[1].matchAll(/\\fs(\d+(?:\.\d+)?)/g)].map(m => m[1]))].sort()

test('set up', async () => {
  fs.mkdirSync(main.CLIPS_DIR, { recursive: true })
  const file = path.join(main.CLIPS_DIR, 'sub.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=10:d=6', '-pix_fmt', 'yuv420p', file])
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved' }])
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p1', user_id: 'u1', clips: [{ clip_id: 'sub', clip_url: '/clips/sub.mp4', source_w: 1280, source_h: 720 }] }])
  saveClipWords('sub', file, path.join(main.DATA_DIR, 'captions'), WORDS)
  server = http.createServer(main.app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

test('the live subtitle file has the same font sizes on 9:16, 4:5, 3:4, 1:1 and 16:9', async () => {
  const kit = { template: 'classic-outline', mode: 'two' }
  const by = {}
  for (const canvas of ['9:16', '4:5', '3:4', '1:1', '16:9']) {
    const made = await post('/clips/sub/captions/ass', { caption_kit: kit, ...(canvas === '9:16' ? {} : { canvas }) })
    assert.equal(made.status, 200, JSON.stringify(made.json))
    by[canvas] = sizesOf(made.json.ass)
    const [w, h] = made.json.ass.match(/PlayResX: (\d+)\nPlayResY: (\d+)/).slice(1).map(Number)
    assert.deepEqual([w, h], canvas === '9:16' ? [1080, 1920] : canvas === '4:5' ? [1080, 1350] : canvas === '3:4' ? [1080, 1440] : canvas === '1:1' ? [1080, 1080] : [1920, 1080])
  }
  assert.ok(by['9:16'].length)
  for (const canvas of Object.keys(by)) assert.deepEqual(by[canvas], by['9:16'], `${canvas} keeps the 9:16 size`)
})

test('a download with subtitles on another output size gets its own file name; 9:16 keeps its name', async () => {
  const request = canvas => post('/export/preview', { clip_id: 'sub', ratio: 'original', bg_type: 'black', text_hidden: true, enable_captions: true, caption_kit: { template: 'classic-outline', mode: 'two' }, video_transform: { scale: 1, ox: 0, oy: 0, x: 0, y: 200, w: 405, h: 228, mediaW: 405, mediaH: 228 }, ...(canvas ? { canvas } : {}) })
  const portrait = await request(null)
  const square = await request('1:1')
  assert.equal(portrait.status, 200, JSON.stringify(portrait.json)); assert.equal(square.status, 200, JSON.stringify(square.json))
  assert.doesNotMatch(portrait.json.filename, /s2/, '9:16 names are unchanged')
  assert.match(square.json.filename, /c7[0-9a-f]{8}s2/, 'a 1:1 download is made again with the new subtitle size')
})

test('Blur export puts the video where the editor placed it, sideways as well (no server change was needed for the free move)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r164-px-'))
  const lumaAt = (file, x, y) => {
    const out = path.join(tmp, `p${Math.random()}.raw`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', `crop=4:4:${x}:${y}`, '-pix_fmt', 'gray', '-f', 'rawvideo', out])
    const d = fs.readFileSync(out)
    return d.reduce((a, b) => a + b, 0) / d.length
  }
  const reddit = x => post('/export/preview', { clip_id: 'sub', ratio: 'original', format: 'reddit', bg_type: 'black', text_hidden: true, video_transform: { scale: 1, ox: 0, oy: 0, x, y: 300, w: 300, h: 169, mediaW: 300, mediaH: 169 } })
  const left = await reddit(20); const right = await reddit(105)
  assert.equal(left.status, 200, JSON.stringify(left.json)); assert.equal(right.status, 200, JSON.stringify(right.json))
  const fileOf = made => path.join(main.CLIPS_DIR, path.basename(made.json.url))
  // stage x 20 -> export x 53..853 ; stage x 105 -> export x 280..1080 ; the video box is at export y 800..1250
  assert.ok(lumaAt(fileOf(left), 100, 1000) > 40, 'moved left: the video is under x=100')
  assert.ok(lumaAt(fileOf(left), 20, 1000) < 30, 'and nothing is left of it')
  assert.ok(lumaAt(fileOf(right), 100, 1000) < 30, 'moved right: x=100 is background')
  assert.ok(lumaAt(fileOf(right), 400, 1000) > 40, 'and the video starts further right')
})

test('tear down', () => { server.close(); setTimeout(() => process.exit(0), 100).unref() })
