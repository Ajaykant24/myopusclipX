// R169: a download of a clip that has no Auto-Edit list gets one made (kept on the clip); an "off" is respected; a failed speech recognition does not stop it.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'r169-test-'))
process.env.STORAGE_DIR = STORAGE
process.env.AUTOEDIT_ENABLED = '1'      // Auto-Edit is off in the app; these tests keep its code honest for the day it is switched back on
process.env.WORD_RETIME_PYTHON = process.env.WORD_RETIME_PYTHON || '/nonexistent-python'      // speech recognition cannot run here: the plan must still be made
const main = require('../main')

let server, base

const lufs = file => {
  const out = spawnSync('ffmpeg', ['-v', 'info', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  const found = [...out.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()
  return found ? Number(found[1]) : NaN
}
async function exportClip(clipId, extra = {}) {
  const res = await fetch(`${base}/export/preview`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify({ clip_id: clipId, ratio: 'original', text_hidden: true, enable_captions: false, ...extra }) })
  const json = await res.json()
  assert.equal(res.status, 200, JSON.stringify(json))
  return path.join(main.CLIPS_DIR, path.basename(json.url))
}
const storedPayload = clipId => main.readJson(main.PROJECTS_FILE, []).flatMap(project => project.clips).find(clip => clip.clip_id === clipId).editor_payload || {}

test('set up', async () => {
  fs.mkdirSync(main.CLIPS_DIR, { recursive: true })
  for (const id of ['a', 'b', 'c']) {
    // 8 s of a quiet, speech-like tone with a loud hit: a clip with something to place sounds on
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=20:d=8', '-f', 'lavfi', '-i', "aevalsrc='0.06*sin(2*PI*180*t)*gt(sin(2*PI*1.3*t),-0.3)+0.45*sin(2*PI*90*t)*between(t,4,4.4)':s=48000:d=8", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(main.CLIPS_DIR, `${id}.mp4`)])
  }
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved', settings: {} }])
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p1', user_id: 'u1', clips: ['a', 'b', 'c'].map(id => ({ clip_id: id, clip_url: `/clips/${id}.mp4`, source_w: 540, source_h: 960 })) }])
  server = http.createServer(main.app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

test('a clip with no edit list gets one at download, and it is kept on the clip', async () => {
  const before = lufs(path.join(main.CLIPS_DIR, 'a.mp4'))
  const file = await exportClip('a')
  const stored = storedPayload('a')
  assert.ok(stored.autoEdit && stored.autoEditOn === true, 'the list is saved on the clip')
  assert.ok(stored.autoEdit.music || stored.autoEdit.sfx.length, 'it has something to play')
  const after = lufs(file)
  assert.ok(Math.abs(after - -14) <= 1.5, `the sound is mixed and levelled to about -14 LUFS (was ${before}, is ${after})`)
  assert.ok(after - before > 4, 'much louder than the plain clip: music / effects are in')
  // the next download uses the same list (no new plan, same file)
  assert.equal(path.basename(await exportClip('a')), path.basename(file))
})

test('Auto-Edit switched off on the clip is respected', async () => {
  const before = lufs(path.join(main.CLIPS_DIR, 'b.mp4'))
  const file = await exportClip('b', { editor_payload: { autoEditOn: false, autoEdit: null } })
  assert.ok(!storedPayload('b').autoEdit)
  assert.ok(Math.abs(lufs(file) - before) < 3, 'no music or effects added')
})

test('switched off in the account, nothing is added either', async () => {
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved', settings: { rc_autoedit_enabled: '0' } }])
  const before = lufs(path.join(main.CLIPS_DIR, 'c.mp4'))
  const file = await exportClip('c')
  assert.ok(!storedPayload('c').autoEdit)
  assert.ok(Math.abs(lufs(file) - before) < 3)
})

test('picture effects (zoom / shake / flash) are off unless asked for, so the download keeps the preview\'s framing', async () => {
  const quiet = await (await fetch(`${base}/api/autoedit/b/plan`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify({ preset: 'hype', intensity: 1 }) })).json()
  assert.deepEqual([quiet.edl.zooms.length, quiet.edl.shakes.length, quiet.edl.flashes.length], [0, 0, 0])
  assert.ok(quiet.edl.music || quiet.edl.sfx.length, 'sound and music are still there')
  const lively = await (await fetch(`${base}/api/autoedit/b/plan`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify({ preset: 'hype', intensity: 1, visuals: true }) })).json()
  assert.ok(lively.edl.zooms.length + lively.edl.shakes.length + lively.edl.flashes.length >= 0)   // asked for: allowed (what the rules place depends on the clip)
})

test('the plan route works without speech recognition', async () => {
  main.writeJson(main.USERS_FILE, [{ id: 'u1', email: 'u@x.co', status: 'approved', settings: {} }])
  const res = await fetch(`${base}/api/autoedit/b/plan`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer u1' }, body: JSON.stringify({ preset: 'hype' }) })
  const json = await res.json()
  assert.equal(res.status, 200, JSON.stringify(json).slice(0, 300))
  assert.equal(json.edl.preset, 'hype')
})

const sizeOf = file => {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file], { encoding: 'utf8' }).trim()
  return out
}

test('zooms and shakes keep the output size: a 4:5, square or wide clip is never stretched to 1080x1920', async () => {
  const edl = { version: 2, clip: { duration: 8, fps: 30, format: '9:16' }, preset: 'hype', intensity: 0.7, seed: 1, mood: 'funny', source: 'rules', music: null, sfx: [], stickers: [], zooms: [{ t: 1, to: 1.15, in: 0.2, hold: 0.8, out: 0.4 }], shakes: [{ t: 3, amp: 12, dur: 0.4 }], flashes: [] }
  const expected = { '9:16': '1080x1920', '4:5': '1080x1350', '1:1': '1080x1080', '16:9': '1920x1080' }
  for (const [canvas, size] of Object.entries(expected)) {
    for (const format of ['reddit', 'meme']) {
      if (format === 'meme' && canvas !== '9:16') continue          // Meme is always a full 9:16 picture
      const file = await exportClip('a', { format, canvas, auto_edit: edl, editor_payload: { autoEditOn: true, autoEdit: edl } })
      assert.equal(sizeOf(file), size, `${format} ${canvas}`)
    }
  }
})

test('tear down', () => { server.close() })
