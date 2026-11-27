const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const faceTrack = require('../facetrack')

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-'))
  const file = path.join(dir, 'clip.mp4')
  fs.writeFileSync(file, 'not a real video, only the stamp matters')
  return { dir: path.join(dir, 'tracks'), file }
}
const answer = { v: 2, src: [1920, 1080], aspect: 0.5625, crop_w: 0.3164, keyframes: [{ t: 0, cx: 0.4, snap: true }], variants: {}, samples: [{ t: 0, faces: [[0.4, 0.4, 0.1, 0.2]], cut: false }], found: true }

test('a track is asked for once, cached per clip file, and the samples stay out of the public answer', async () => {
  const { dir, file } = setup()
  let calls = 0
  const ask = async (filePath, name, userId, options) => { calls += 1; assert.match(options.path, /^\/api\/facetrack\?aspect=0\.5625/); return answer }
  const [a, b] = await Promise.all([1, 2].map(() => faceTrack.getTrack({ clipId: 'c1', filePath: file, userId: 7, dir, ask })))   // two at once: one engine call
  assert.equal(calls, 1)
  assert.deepEqual(a.keyframes, b.keyframes)
  await faceTrack.getTrack({ clipId: 'c1', filePath: file, userId: 7, dir, ask })
  assert.equal(calls, 1, 'second request is served from disk')
  assert.equal(faceTrack.publicTrack(a).samples, undefined)
  assert.ok(a.id && a.id.length === 10)
  fs.writeFileSync(file, 'the clip was made again, longer')
  await faceTrack.getTrack({ clipId: 'c1', filePath: file, userId: 7, dir, ask })
  assert.equal(calls, 2, 'a re-made clip is tracked again')
})

test('an engine failure is passed on and nothing is cached', async () => {
  const { dir, file } = setup()
  const ask = async () => { throw Object.assign(new Error('down'), { unreachable: true }) }
  await assert.rejects(() => faceTrack.getTrack({ clipId: 'c2', filePath: file, userId: 7, dir, ask }), /down/)
  assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0)
})

test('the camera-switch timeline is cached per clip and an engine "no token" answer keeps its code', async () => {
  const { dir, file } = setup()
  let calls = 0
  const ask = async (filePath, name, userId, options) => { calls += 1; assert.match(options.path, /^\/api\/speakerswitch\?aspect=/); return { keyframes: [{ t: 0, spk: 'S0', snap: true }], pillarbox: [], faces: { S0: 0.3, both: 0.5 }, turns: [] } }
  await faceTrack.getSwitch({ clipId: 's1', filePath: file, userId: 1, dir, ask })
  await faceTrack.getSwitch({ clipId: 's1', filePath: file, userId: 1, dir, ask })
  assert.equal(calls, 1)
  const failing = async () => { throw Object.assign(new Error('Speaker detection needs a HuggingFace token'), { code: 'no_token', engineStatus: 503 }) }
  await assert.rejects(() => faceTrack.getSwitch({ clipId: 's2', filePath: file, userId: 1, dir, ask: failing }), error => error.code === 'no_token')
})
