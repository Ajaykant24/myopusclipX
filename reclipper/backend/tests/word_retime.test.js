// Word re-timing: the script's synthetic proof, and how captions.js uses it (once per clip, safe on failure, pre-warm waits for it).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

// A Python that has numpy (the backend image has it through faster-whisper); this sandbox's default python3 may not.
function findPython() {
  for (const python of [process.env.WORD_RETIME_PYTHON, 'python3'].filter(Boolean)) {
    try { execFileSync(python, ['-c', 'import numpy'], { stdio: 'ignore' }); return python } catch { /* next */ }
  }
  return null
}
let python = null
try { python = findPython() } catch { python = null }
const skip = python ? false : 'no python with numpy here (set WORD_RETIME_PYTHON)'

test('the script proves itself on synthetic speech (starts 100-150 ms off -> under 30 ms; flat audio untouched; failures safe)', { skip }, () => {
  const out = execFileSync(python, [path.join(__dirname, 'word_retime_check.py')], { encoding: 'utf8', timeout: 120000 })
  assert.match(out, /ok\s*$/)
})

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'retime-test-'))
process.env.STORAGE_DIR = STORAGE
const captions = require('../captions')

// bursts of voice at known times over faint noise
const TRUTH = [[0.6, 1.0], [1.4, 1.8], [2.3, 2.7], [3.2, 3.6], [4.1, 4.5], [5.0, 5.4]]
function makeClip(file) {
  const gate = TRUTH.map(([a, b]) => `between(t,${a},${b})`).join('+')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=64x64:r=10:d=6.5`, '-f', 'lavfi',
    '-i', `aevalsrc='(0.4*sin(2*PI*210*t)+0.2*sin(2*PI*440*t))*(${gate})+0.004*(random(0)-0.5)':s=16000:d=6.5`,
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file])
}
const off = [-0.12, 0.1, -0.14, 0.13, -0.1, 0.12]
const words = () => TRUTH.map(([s, e], i) => ({ word: `w${i}`, start: +(s + off[i]).toFixed(3), end: +(e + 0.3).toFixed(3) }))
const meanErr = list => list.reduce((sum, w, i) => sum + Math.abs(w.start - TRUTH[i][0]), 0) / list.length

function seed(dir, clipId, file, extra = {}) {
  fs.mkdirSync(dir, { recursive: true })
  const stat = fs.statSync(file)
  fs.writeFileSync(path.join(dir, `${clipId}.json`), JSON.stringify({ stamp: `${stat.size}:${Math.trunc(stat.mtimeMs)}`, v: 2, at: Date.now(), words: words(), ...extra }))
  return path.join(dir, `${clipId}.json`)
}

test('captions.js: words of an allowed clip, cached before the step, are re-timed once, marked, and never re-run', { skip }, async () => {
  captions.setRetimePolicy(() => true)
  process.env.WORD_RETIME_PYTHON = python
  delete process.env.WORD_RETIME
  const dir = path.join(STORAGE, 'cap1')
  const file = path.join(STORAGE, 'c1.mp4'); makeClip(file)
  const cacheFile = seed(dir, 'c1', file)
  assert.equal(captions.peekClipWords('c1', file, dir), null, 'unmarked words are not "cached" for a pre-warm')
  const got = await captions.getClipWords('c1', file, dir)
  assert.ok(meanErr(got) < 0.04, `mean start error ${meanErr(got)}`)
  assert.ok(meanErr(words()) > 0.1)
  const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  assert.equal(saved.timing, captions.WORD_TIMING)
  assert.deepEqual(saved.orig.map(w => w.start), words().map(w => w.start), 'the untouched words are kept')
  assert.deepEqual(captions.peekClipWords('c1', file, dir).map(w => w.start), got.map(w => w.start), 'now the pre-warm sees the re-timed words')
  // marked: the script is not needed any more (a broken interpreter changes nothing)
  process.env.WORD_RETIME_PYTHON = '/nonexistent/python'
  const again = await captions.getClipWords('c1', file, dir)
  assert.deepEqual(again.map(w => w.start), got.map(w => w.start))
})

test('captions.js: a failing re-timing keeps the words, does not throw and leaves the entry unmarked; WORD_RETIME=0 skips it', { skip }, async () => {
  captions.setRetimePolicy(() => true)
  const dir = path.join(STORAGE, 'cap2')
  const file = path.join(STORAGE, 'c2.mp4'); makeClip(file)
  const cacheFile = seed(dir, 'c2', file)
  process.env.WORD_RETIME_PYTHON = '/nonexistent/python'
  delete process.env.WORD_RETIME
  const kept = await captions.getClipWords('c2', file, dir)
  assert.deepEqual(kept.map(w => w.start), words().map(w => w.start))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).timing, undefined)
  // off: words come back as cached, and a pre-warm may use them straight away
  process.env.WORD_RETIME = '0'
  assert.deepEqual(captions.peekClipWords('c2', file, dir).map(w => w.start), words().map(w => w.start))
  const off0 = await captions.getClipWords('c2', file, dir)
  assert.deepEqual(off0.map(w => w.start), words().map(w => w.start))
  delete process.env.WORD_RETIME
})

test('captions.js: a recording with nothing to find (silence) is a finished answer: marked, words unchanged', { skip }, async () => {
  captions.setRetimePolicy(() => true)
  process.env.WORD_RETIME_PYTHON = python
  const dir = path.join(STORAGE, 'cap3')
  const file = path.join(STORAGE, 'c3.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file])
  const cacheFile = seed(dir, 'c3', file)
  const got = await captions.getClipWords('c3', file, dir)
  assert.deepEqual(got.map(w => w.start), words().map(w => w.start))
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).timing, captions.WORD_TIMING)
})

test('R155: a clip the policy does not allow (Stream, Reclipper, no policy) keeps Whisper\'s own times: not re-timed, not marked, pre-warm works', { skip }, async () => {
  process.env.WORD_RETIME_PYTHON = python
  delete process.env.WORD_RETIME
  for (const [label, policy] of [['no policy', null], ['policy says no', () => false], ['policy throws', () => { throw new Error('boom') }]]) {
    captions.setRetimePolicy(policy)
    const dir = path.join(STORAGE, `cap-off-${label.replace(/\W/g, '')}`)
    const file = path.join(STORAGE, 'off.mp4'); makeClip(file)
    const cacheFile = seed(dir, 'off', file)
    assert.deepEqual(captions.peekClipWords('off', file, dir).map(w => w.start), words().map(w => w.start), `${label}: the pre-warm may use the cached words`)
    const got = await captions.getClipWords('off', file, dir)
    assert.deepEqual(got.map(w => w.start), words().map(w => w.start), label)
    const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    assert.equal(saved.timing, undefined, label)
    assert.equal(saved.orig, undefined, label)
  }
  // words an earlier version already re-timed are left as they are, whatever the policy says
  captions.setRetimePolicy(() => false)
  const dir = path.join(STORAGE, 'cap-marked')
  const file = path.join(STORAGE, 'marked.mp4'); makeClip(file)
  seed(dir, 'marked', file, { timing: captions.WORD_TIMING })
  assert.deepEqual((await captions.getClipWords('marked', file, dir)).map(w => w.start), words().map(w => w.start))
  assert.deepEqual(captions.peekClipWords('marked', file, dir).map(w => w.start), words().map(w => w.start))
})

test('R155: which video types get the re-timing', () => {
  const map = require('../clipper_map')
  const yes = ['Podcast', 'Interview', 'Movie / TV']
  for (const type of Object.keys(map.VIDEO_TYPES)) assert.equal(map.retimeVideoType(type), yes.includes(type), type)
  assert.equal(map.retimeVideoType(''), false)
  assert.equal(map.retimeVideoType('Nonsense'), false)
  process.env.WORD_RETIME_TYPES = 'Podcast'
  assert.equal(map.retimeVideoType('Podcast'), true); assert.equal(map.retimeVideoType('Interview'), false)
  process.env.WORD_RETIME_TYPES = 'none'
  assert.equal(map.retimeVideoType('Podcast'), false)
  process.env.WORD_RETIME_TYPES = 'all'
  assert.equal(map.retimeVideoType('Stream / gaming'), true); assert.equal(map.retimeVideoType('Nonsense'), false)
  delete process.env.WORD_RETIME_TYPES
})

test('R155: main.js policy: only Long-to-Short clips of a talking project', () => {
  const main = require('../main')
  const store = require('../clipper_store')
  const base = { analysis_source: 'clipper' }
  const jobs = [{ id: 'cj_pod', user_id: 'u', settings: { videoType: 'Podcast' } }, { id: 'cj_str', user_id: 'u', settings: { videoType: 'Stream / gaming' } }, { id: 'cj_none', user_id: 'u', settings: {} }]
  for (const job of jobs) store.addJob({ ...job, status: 'done', created_at: new Date().toISOString() })
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p', user_id: 'u', clips: [
    { ...base, clip_id: 'a', clipper: { job: 'cj_pod' } }, { ...base, clip_id: 'b', clipper: { job: 'cj_str' } }, { ...base, clip_id: 'c', clipper: { job: 'cj_none' } },
    { ...base, clip_id: 'd', clipper: { job: 'cj_gone' } }, { ...base, clip_id: 'e' }, { clip_id: 'f', analysis_source: 'repurpose_v2' },
  ] }])
  const got = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'zzz'].map(id => [id, main.wordRetimeAllowed(id)]))
  assert.deepEqual(got, { a: true, b: false, c: false, d: false, e: false, f: false, zzz: false })
  for (const job of jobs) store.removeJob(job.id)
})

test('exit', () => { setTimeout(() => process.exit(0), 100).unref() })
