// Clipper: mapping, the router against a STUB engine (an http server that behaves like the real one), and the import
// of finished clips into Reclipper (files, projects.json, subtitle words). Needs ffmpeg.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-test-'))
process.env.STORAGE_DIR = STORAGE
process.env.CLIP_ENGINE_KEY = 'test-key'
process.env.CLIPPER_MAX_ACTIVE_PER_USER = '2'

const map = require('../clipper_map')

// ── pure mapping ─────────────────────────────────────────────────────────────────────────────
test('links: only the supported platforms, never local addresses', () => {
  assert.equal(map.parseLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ').platform, 'youtube')
  assert.equal(map.parseLink('twitch.tv/videos/123').platform, 'twitch')
  assert.equal(map.parseLink('https://kick.com/x/videos/abc').platform, 'kick')
  assert.equal(map.parseLink('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view').platform, 'drive')
  assert.equal(map.parseLink('https://www.dropbox.com/s/abc/a.mp4?dl=0').platform, 'dropbox')
  for (const bad of ['http://localhost:8000/x', 'http://169.254.169.254/latest', 'https://vimeo.com/1', 'file:///etc/passwd', 'ftp://youtube.com/x', '', 'hello']) {
    assert.equal(map.parseLink(bad).ok, false, bad)
  }
})

test('settings become an engine request', () => {
  const settings = map.normaliseSettings({ videoType: 'Podcast', moods: ['Funny', 'Bogus', 'Funny', 'Shocking'], prompt: 'heated debates', length: '30-60', format: 'blur' })
  assert.deepEqual(settings.moods, ['Funny', 'Shocking'])
  const request = map.engineJobRequest({ source: 'https://youtu.be/dQw4w9WgXcQ', range: { start: 60, end: 3660 }, settings, captionPrompt: 'two lines' })
  assert.equal(request.section, '60-3660')
  assert.equal(request.video_type, 'talk')
  assert.deepEqual(request.tags, ['funny', 'action'])
  assert.equal(request.min_len, 30)
  assert.equal(request.max_len, 60)
  assert.equal(request.caption_prompt, 'two lines')
  assert.deepEqual(request.render, { layout: 'source', captions: 'none', hook: '', hd: true })
  assert.equal(request.hint, 'heated debates', 'only what the clipper asked for: the video type is never written into the hint')
  assert.equal(request.top_k, 12, 'an hour asks for 12')
  assert.equal(map.engineJobRequest({ source: 'x', range: { start: 0, end: 600 }, settings }).top_k, 4, 'ten minutes asks for 4')
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings }).top_k, 12)
  assert.equal(map.normaliseSettings({ videoType: 'Podcast' }).prompt, '')
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings: map.normaliseSettings({ videoType: 'Podcast' }) }).hint, '')
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings: map.normaliseSettings({ format: 'twitch' }) }).render.layout, 'source')
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings: map.normaliseSettings({ format: 'twitch' }) }).facecam, true)
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings: map.normaliseSettings({ format: 'meme' }) }).facecam, false)
  assert.deepEqual(map.twitchSettings({ cam_box: [0.7, 0.05, 0.28, 0.3] }), { camBox: [0.7, 0.05, 0.28, 0.3], split: 0.42, focusX: 0.4, found: true })
  assert.equal(map.twitchSettings(null).found, false)
  assert.equal(map.normaliseSettings({ length: 'nonsense', format: 'zzz' }).format, 'blur')
  // R150: the Speaker format (a crop that follows the face) is a plain cut like the others; the engine does not look for a facecam
  assert.equal(map.normaliseSettings({ format: 'speaker' }).format, 'speaker')
  assert.equal(map.reclipperFormat('speaker'), 'speaker')
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings: map.normaliseSettings({ format: 'speaker' }) }).facecam, false)
  assert.equal(map.engineJobRequest({ source: 'x', range: null, settings: map.normaliseSettings({}) }).min_len, 7)   // Auto = 7 s and up
})

test('ranges: at most one hour', () => {
  assert.equal(map.validateRange({ start: 0, end: 3601 }).ok, false)
  assert.equal(map.validateRange({ start: 0, end: 3600 }).ok, true)
  assert.equal(map.validateRange({ start: 10, end: 15 }).ok, false)
  assert.equal(map.validateRange({ start: -5, end: 100 }).ok, false)
  assert.equal(map.validateRange(null).range, null)
})

test('engine messages are shown in plain words', () => {
  assert.deepEqual(map.friendlyWarnings([
    'faster-whisper is not installed (pip install faster-whisper)', 'sound events unavailable: torch is not installed',
    'no speech found; picking on sound, picture and audience signals only', 'No Gemini API key (set GEMINI_API_KEY in .env). Clips were picked on signals only and were NOT checked by AI.',
    'Only 2 of 5 moments are worth posting.']),
  ['Speech or sound analysis was not available, so these clips were picked from what could be measured in the picture and audio.', 'Only 2 of 5 moments are worth posting.'])
  assert.match(map.friendlyLinkProblem("Couldn't fetch that link: ERROR: [youtube] abc: Unable to download API page"), /Check that the video is public/)
  assert.equal(map.friendlyLinkProblem('This video is private.'), 'This video is private.')
})

test('progress and words', () => {
  assert.equal(map.overallProgress({ status: 'running', progress: 50 }), 40)
  assert.equal(map.overallProgress({ status: 'done', renders: { 1: [{ status: 'done' }], 2: [{ status: 'rendering' }] } }), 90)
  assert.deepEqual(map.seedWords([{ word: ' hi ', start: 0, end: 0.4 }, { word: '', start: 1, end: 2 }, { word: 'bad', start: 3, end: 2 }]), [{ word: 'hi', start: 0, end: 0.4 }])
  // R166: no hashtags; the credit comes after the first paragraph, then the rights line and one emoji
  const texts = map.clipTexts({ hook: 'wait', title: 'T', caption: 'cap #gta6\n\nsecond', hashtags: ['gta6', '#clips'] }, { uploader: 'Garage Clips' })
  assert.doesNotMatch(texts.caption, /#gta6|#clips/)
  assert.match(texts.caption, /^cap\n\n【 VIDEO CREDIT: Garage Clips 】[^\n]*\n\nsecond\n\nAll rights belong/)
})

// ── router against a stub engine ──────────────────────────────────────────────────────────────
const sample = path.join(STORAGE, 'sample.mp4')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sample])

const engine = {
  jobs: new Map(), seen: [], uploads: [], deleted: [], mode: 'normal', nextId: 1,
}
function engineServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    engine.seen.push({ method: req.method, path: url.pathname, key: req.headers['x-service-key'], user: req.headers['x-user-id'] })
    if (req.headers['x-service-key'] !== 'test-key') { res.writeHead(401); res.end('{"detail":"Log in to continue"}'); return }
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const json = data => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
      const send = (status, detail) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ detail })) }
      if (url.pathname === '/api/health') return json({ ok: true, gemini: true, active_jobs: engine.jobs.size, queued_jobs: 0 })
      if (url.pathname === '/api/probe') {
        const target = JSON.parse(body).url
        if (target.includes('live')) return json({ title: 'Live', duration: null, is_live: true })
        return json({ title: 'Big stream', duration: 7384, thumbnail: 'https://img/x.jpg', platform: 'youtube', uploader: 'S', is_live: false })
      }
      if (url.pathname === '/api/upload' && req.method === 'POST') { engine.uploads.push(body.length); return json({ path: `/work/uploads/u/abc_video.mp4`, name: 'video.mp4', bytes: body.length }) }
      if (url.pathname === '/api/upload' && req.method === 'DELETE') { engine.deleted.push(url.searchParams.get('path')); return json({ ok: true }) }
      if (url.pathname === '/api/facecam' && req.method === 'POST') { engine.facecamCalls = (engine.facecamCalls || 0) + 1; return engine.clipFacecam ? json(engine.clipFacecam) : send(404, 'not found') }
      if (url.pathname === '/api/jobs' && req.method === 'POST') {
        const id = `e${engine.nextId++}`
        engine.jobs.set(id, { id, request: JSON.parse(body), user: req.headers['x-user-id'], polls: 0 })
        return json({ id })
      }
      const match = /^\/api\/jobs\/([^/]+)(?:\/(.*))?$/.exec(url.pathname)
      if (match) {
        const job = engine.jobs.get(match[1])
        if (!job || job.user !== req.headers['x-user-id']) return send(404, 'No such project')
        if (req.method === 'DELETE') { engine.jobs.delete(match[1]); engine.deleted.push(`job:${match[1]}`); return json({ ok: true }) }
        if (match[2] === 'cancel' && req.method === 'POST') { job.cancelled = true; engine.cancelled = (engine.cancelled || []).concat(match[1]); return json({ ok: true, status: 'stopping' }) }
        const sub = match[2] || ''
        if (sub === 'transcript') return json({ language: 'en', words: [{ word: 'no', start: 0.2, end: 0.5 }, { word: 'way', start: 0.6, end: 1.0 }] })
        if (sub.startsWith('renders/')) { res.writeHead(200, { 'content-type': 'video/mp4' }); return fs.createReadStream(sample).pipe(res) }
        job.polls += 1
        if (engine.mode === 'restart') return send(404, 'No such project')
        if (job.cancelled) return json({ id: job.id, status: 'failed', error: 'Stopped.' })
        if (engine.mode === 'slow') return json({ id: job.id, status: 'running', stage: 'transcribe', progress: 20, message: 'listening to the speech: 12:30 of 1:00:00', renders: {} })
        if (job.polls === 1) return json({ id: job.id, status: 'running', stage: 'transcribe', progress: 20, message: '', renders: {} })
        if (engine.mode === 'fail') return json({ id: job.id, status: 'failed', error: 'Private video' })
        const clips = engine.mode === 'empty' ? [] : [1, 2].map(rank => ({ rank, start: 100 * rank, end: 100 * rank + 12, video_start: 100 * rank + 5000, video_end: 100 * rank + 5012, duration: 12, verdict: 'post', category: 'funny', score: 90 - rank, title: `Moment ${rank}`, hook: `wait for it ${rank}`, why: 'Something happens.', why_it_works: 'Clear payoff.', caption: 'he really did that', credit: { owner: 'Garage Clips', basis: 'watermark', confidence: 'confident' }, checks: { setup: true }, reasons: ['chat exploded'], timestamp: '1:23:20 - 1:23:32', transcript: 'no way' }))
        const renders = {}
        for (const clip of clips) renders[clip.rank] = [{ id: `v${clip.rank}`, status: job.polls === 2 ? 'rendering' : 'done', spec: { layout: 'source' } }]
        return json({ id: job.id, status: 'done', stage: 'done', progress: 100, message: '', renders, facecam: engine.facecam ?? { found: true, cam_box: [0.7, 0.05, 0.28, 0.3] }, result: { video_type: 'talk', clips, rejected: [{ timestamp: '2:00 - 2:20', reason: 'sponsor read', what_happens: 'ad' }], warnings: ['Only 2 of 5 moments are worth posting.'], judge: { used: true, checked: 5, passed: 2, rejected: 3, usage: { calls: 6 } }, seconds_taken: 42 } })
      }
      send(404, 'not found')
    })
  })
}

let app, base, stub, stubUrl, tokenA, tokenB
const api = (method, route, { token = tokenA, body, raw } = {}) => fetch(`${base}${route}`, {
  method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: raw ?? (body ? JSON.stringify(body) : undefined),
}).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }))

test('set up', async () => {
  fs.mkdirSync(path.join(STORAGE, 'data'), { recursive: true })
  fs.writeFileSync(path.join(STORAGE, 'data', 'users.json'), JSON.stringify([
    { id: 'user_a', email: 'a@x.co', name: 'A', role: 'user', status: 'approved', plan: 'Pro', settings: { rc_custom_caption_prompt: 'two lines please', rc_format_defaults: JSON.stringify({ reddit: { text: { font: 'sansation', size: 21, style: 'plain' }, subtitles: { template: 'classic-yellow' } }, twitch: { text: { size: 19, align: 'left' } } }) } },
    { id: 'user_b', email: 'b@x.co', name: 'B', role: 'user', status: 'approved', plan: 'Pro', settings: {} },
  ]))
  tokenA = 'user_a'; tokenB = 'user_b'
  stub = engineServer()
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve))
  stubUrl = `http://127.0.0.1:${stub.address().port}`
  process.env.CLIP_ENGINE_URL = stubUrl
  const main = require('../main')
  app = main.app.listen(0)
  await new Promise(resolve => app.on('listening', resolve))
  base = `http://127.0.0.1:${app.address().port}/api/clipper`
})

test('status, probe, SSRF and live streams', async () => {
  const status = await api('GET', '/status')
  assert.equal(status.json.connected, true)
  assert.equal(status.json.limits.max_seconds, 3600)
  const probe = await api('POST', '/probe', { body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } })
  assert.equal(probe.status, 200)
  assert.equal(probe.json.duration, 7384)
  assert.equal((await api('POST', '/probe', { body: { url: 'http://localhost:8000/secret' } })).status, 400)
  assert.equal((await api('POST', '/probe', { body: { url: 'https://www.twitch.tv/videos/123456/live' } })).status, 422)
  assert.notEqual((await fetch(`${base}/status`)).status, 200)        // not logged in is refused
})

test('upload is streamed to the engine and the ref is private to the user', async () => {
  const form = new FormData()
  form.append('file', new Blob([fs.readFileSync(sample)], { type: 'video/mp4' }), 'video.mp4')
  const response = await fetch(`${base}/upload`, { method: 'POST', headers: { authorization: `Bearer ${tokenA}` }, body: form })
  const data = await response.json()
  assert.equal(response.status, 200, JSON.stringify(data))
  assert.match(data.ref, /^up_/)
  assert.ok(!JSON.stringify(data).includes('/work/'))       // the engine's path never reaches the browser
  assert.ok(engine.uploads[0] > 1000)
  engine.upRef = data.ref
  const asB = await api('POST', '/jobs', { token: tokenB, body: { source: { ref: data.ref }, range: { start: 0, end: 60 }, settings: {} } })
  assert.equal(asB.status, 400)
})

// ── chunked upload (R135) ───────────────────────────────────────────────────────────────────────
const crypto = require('crypto')
async function sendChunk(id, index, buffer, { token = tokenA } = {}) {
  const r = await fetch(`${base}/uploads/${id}/chunks/${index}`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' }, body: buffer })
  return { status: r.status, json: await r.json().catch(() => ({})) }
}
const MB = 1024 * 1024
const CH = require('../clipper_uploads').CHUNK_BYTES

test('chunked upload: parallel, out of order, resumable, checked; sent on to the engine when the folder is not shared', async () => {
  const size = 2 * CH + 12345                       // 3 pieces (the last one short)
  const data = crypto.randomBytes(size)
  const chunk = i => data.subarray(i * CH, Math.min(size, (i + 1) * CH))
  const started = await api('POST', '/uploads', { body: { name: 'my big video.mp4', size, key: 'k1' } })
  assert.equal(started.status, 200, JSON.stringify(started.json))
  assert.equal(started.json.total, 3)
  const id = started.json.id
  // a wrong size, a wrong index and another user are refused
  assert.equal((await sendChunk(id, 0, chunk(0).subarray(0, 1000))).status, 400)
  assert.equal((await sendChunk(id, 7, chunk(0))).status, 400)
  assert.equal((await sendChunk(id, 0, chunk(0), { token: tokenB })).status, 404)
  // out of order, two at once; the same piece twice is harmless
  const both = await Promise.all([sendChunk(id, 2, chunk(2)), sendChunk(id, 0, chunk(0))])
  assert.deepEqual(both.map(r => r.status), [200, 200])
  assert.equal((await sendChunk(id, 0, chunk(0))).status, 200)
  // not complete yet; resume says what is missing (also for the same file started again)
  assert.equal((await api('POST', `/uploads/${id}/complete`)).status, 409)
  assert.deepEqual((await api('GET', `/uploads/${id}`)).json.received, [0, 2])
  const again = await api('POST', '/uploads', { body: { name: 'my big video.mp4', size, key: 'k1' } })
  assert.equal(again.json.id, id)
  assert.deepEqual(again.json.received, [0, 2])
  assert.equal((await sendChunk(id, 1, chunk(1))).status, 200)
  const before = engine.uploads.length
  const done = await api('POST', `/uploads/${id}/complete`)
  assert.equal(done.status, 200, JSON.stringify(done.json))
  assert.match(done.json.ref, /^up_/)
  assert.equal(done.json.bytes, size)
  assert.ok(!JSON.stringify(done.json).includes('/work/'))
  assert.equal(engine.uploads.length, before + 1, 'the finished file was sent on to the engine')
  assert.ok(engine.uploads[before] > size, 'the whole file went through (plus the multipart wrapper)')
  assert.equal((await api('GET', `/uploads/${id}`)).status, 404, 'a finished upload cannot be added to again')
})

test('chunked upload: written straight into the engine folder when it is shared; size caps; cleanup', async () => {
  const shared = path.join(STORAGE, 'engine')
  fs.mkdirSync(shared, { recursive: true })
  const size = CH + MB
  const data = crypto.randomBytes(size)
  const started = await api('POST', '/uploads', { body: { name: 'clip.mov', size } })
  const id = started.json.id
  assert.equal((await sendChunk(id, 0, data.subarray(0, CH))).status, 200)
  assert.equal((await sendChunk(id, 1, data.subarray(CH))).status, 200)
  const before = engine.uploads.length
  const done = await api('POST', `/uploads/${id}/complete`)
  assert.equal(done.status, 200, JSON.stringify(done.json))
  assert.equal(engine.uploads.length, before, 'the engine was not part of the upload')
  const dir = path.join(shared, 'uploads', 'user_a')
  const file = fs.readdirSync(dir).find(name => name.endsWith('_clip.mov'))
  assert.ok(file, 'the file is in the engine folder')
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'), crypto.createHash('sha256').update(data).digest('hex'))
  const record = require('../clipper_store').loadUploads().find(item => item.ref === done.json.ref)
  assert.match(record.path, /^\/work\/uploads\/user_a\/.+_clip\.mov$/)
  // too big and nonsense sizes
  assert.equal((await api('POST', '/uploads', { body: { name: 'x.mp4', size: 3 * 1024 * MB } })).status, 413)
  assert.equal((await api('POST', '/uploads', { body: { name: 'x.mp4', size: 0 } })).status, 400)
  assert.equal((await api('GET', '/uploads/not-an-id')).status, 404)
  // an unfinished upload nobody continued is swept after a day
  const stale = await api('POST', '/uploads', { body: { name: 'old.mp4', size: 1000, key: 'stale' } })
  const part = fs.readdirSync(dir).find(name => name.startsWith(stale.json.id) && name.endsWith('.part'))
  assert.ok(part)
  require('../clipper_uploads').sweepStale(Date.now() + 25 * 3600 * 1000)
  assert.ok(!fs.existsSync(path.join(dir, part)))
  fs.rmSync(shared, { recursive: true, force: true })
})

test('jobs: limits, mapping, caps', async () => {
  assert.equal((await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 4000 }, settings: {} } })).status, 400)
  assert.equal((await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, settings: {} } })).status, 400)       // a part is required
  assert.equal((await api('POST', '/jobs', { body: { source: { url: 'http://127.0.0.1/x' }, range: { start: 0, end: 60 }, settings: {} } })).status, 400)
  const made = await api('POST', '/jobs', { body: { source: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, title: 'Big stream', range: { start: 100, end: 3700 }, settings: { videoType: 'Stream / gaming', moods: ['Funny'], length: '7-30', format: 'blur' } } })
  assert.equal(made.status, 200, JSON.stringify(made.json))
  assert.equal(made.json.status, 'running')
  const sent = engine.jobs.get('e1').request
  assert.equal(sent.section, '100-3700')
  assert.equal(sent.min_len, 7)
  assert.equal(sent.max_len, 30)
  assert.equal(sent.video_type, 'stream')
  assert.equal(sent.caption_prompt, 'two lines please')       // the saved Profile caption prompt
  assert.equal(engine.jobs.get('e1').user, 'user_a')           // the engine sees the user, never browser input
  const second = await api('POST', '/jobs', { body: { source: { ref: engine.upRef }, range: { start: 0, end: 12 }, duration: 12, settings: { format: 'twitch' } } })
  assert.equal(second.status, 200, JSON.stringify(second.json))
  const third = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 60 }, settings: {} } })
  assert.equal(third.status, 429)                              // 2 active per user
  engine.ids = [made.json.id, second.json.id]
})

test('finished jobs are imported as Reclipper clips', async () => {
  const router = require('../clipper_router')
  await router.tick()                                           // poll 1: running
  let list = (await api('GET', '/jobs')).json.jobs
  assert.equal(list.find(job => job.id === engine.ids[0]).status, 'running')
  assert.ok(list.find(job => job.id === engine.ids[0]).progress > 0)
  await router.tick()                                           // poll 2: done but still cutting
  assert.equal((await api('GET', `/jobs/${engine.ids[0]}`)).json.status, 'running')
  await router.tick()                                           // poll 3: all cut -> import
  const done = (await api('GET', `/jobs/${engine.ids[0]}`)).json
  assert.equal(done.status, 'done', JSON.stringify(done))
  assert.equal(done.clips.length, 2)
  assert.equal(done.summary.checked, 5)
  assert.match(done.summary.warnings[0], /Only 2 of 5/)
  assert.equal(done.rejected[0].reason, 'sponsor read')

  const { CLIPS_DIR, DATA_DIR, PROJECTS_FILE, readJson } = require('../main')
  const first = done.clips[0]
  assert.ok(fs.existsSync(path.join(CLIPS_DIR, `${first.clip_id}.mp4`)))
  assert.ok(fs.existsSync(path.join(CLIPS_DIR, `${first.clip_id}_thumb.jpg`)))
  const projects = readJson(PROJECTS_FILE, [])
  const project = projects.find(p => p.project_id === first.project_id)
  assert.ok(project, 'the project is registered')
  assert.ok(!/_rep|repurpose/i.test(project.project_id + project.clips[0].analysis_source), 'not listed on the Reclipper Projects page')
  assert.equal(project.user_id, 'user_a')
  const clip = project.clips[0]
  assert.equal(clip.hook, 'wait for it 1')
  assert.deepEqual(clip.overlay_texts, ['wait for it 1', 'Moment 1'])
  assert.match(clip.clip_caption, /^he really did that\n\n【 VIDEO CREDIT: Garage Clips 】.*\n\nAll rights belong to their respective owners\./s)   // R166: credit after paragraph 1, no hashtags
  assert.doesNotMatch(clip.clip_caption, /#/)
  assert.equal(clip.credit.owner, 'Garage Clips')
  assert.match(clip.analysis_breakdown, /ONE-LINE SUMMARY\nSomething happens\./)
  assert.equal(clip.source_w, 640)
  assert.equal(clip.start_time, 5100)                           // position in the ORIGINAL video
  assert.equal(clip.editor_payload.format, 'reddit')            // Blur + hook
  assert.equal(clip.editor_payload.aiBottomText, undefined)
  // R168: a Blur clip starts from the Blur card of the account's format defaults
  assert.deepEqual([clip.editor_payload.fontKey, clip.editor_payload.fontSize, clip.editor_payload.fontSizeSet, clip.editor_payload.textStyle, clip.editor_payload.captionKit.template], ['sansation', 21, true, 'plain', 'classic-yellow'])

  // the subtitle words were seeded, so the editor never runs speech recognition
  // (read straight from the cache file: peekClipWords hides words that still wait for their R154 re-timing)
  const seeded = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'captions', `${first.clip_id}.json`), 'utf8'))
  assert.deepEqual(seeded.words.map(w => w.word), ['no', 'way'])

  assert.ok(engine.deleted.includes('job:e1'), 'the engine copy is removed')

  // the second job (an upload, Twitch-style): hidden text, upload removed from the engine
  await router.tick(); await router.tick()
  const twitch = (await api('GET', `/jobs/${engine.ids[1]}`)).json
  assert.equal(twitch.status, 'done', JSON.stringify(twitch))
  const twitchProject = readJson(PROJECTS_FILE, []).find(p => p.project_id === twitch.clips[0].project_id)
  assert.notEqual(twitchProject.clips[0].editor_payload.textHidden, true)
  assert.equal(twitchProject.clips[0].editor_payload.format, 'twitch')
  assert.deepEqual(twitchProject.clips[0].editor_payload.twitch.camBox, [0.7, 0.05, 0.28, 0.3])
  // R168: Twitch starts from its own card (its own text size and alignment), not Blur's
  assert.deepEqual([twitchProject.clips[0].editor_payload.fontSize, twitchProject.clips[0].editor_payload.textAlign, twitchProject.clips[0].editor_payload.fontKey], [19, 'left', undefined])
  assert.ok(engine.deleted.includes('/work/uploads/u/abc_video.mp4'))
  // the project's format is stored on the clip and cannot be overwritten by an editor session or lost
  const twitchClip = twitchProject.clips[0]
  assert.equal(twitchClip.format, 'twitch'); assert.equal(twitchClip.clipper.format, 'twitch')
  await api('POST', '/export/save-draft', { body: { clip_id: twitchClip.clip_id, editor_payload: { format: 'meme', textHidden: false, editedAt: Date.now() } } })
  assert.equal(readJson(PROJECTS_FILE, []).find(p => p.project_id === twitchProject.project_id).clips[0].editor_payload.format, 'twitch', 'a saved draft cannot turn it into meme')
  // a clip an old editor session stamped "meme", with no format on the clip: repaired from its job on start
  const projectsNow = readJson(PROJECTS_FILE, [])
  const old = projectsNow.find(p => p.project_id === twitchProject.project_id).clips[0]
  delete old.format; delete old.clipper.format; old.editor_payload.format = 'meme'; old.editor_payload.editedAt = 1
  require('../main').writeJson(PROJECTS_FILE, projectsNow)
  require('../main').backfillClipperFormats()
  const repaired = readJson(PROJECTS_FILE, []).find(p => p.project_id === twitchProject.project_id).clips[0]
  assert.equal(repaired.format, 'twitch'); assert.equal(repaired.editor_payload.format, 'twitch'); assert.ok(repaired.editor_payload.editedAt > 1)

  // another user sees nothing; deleting removes the files and the projects
  assert.equal((await api('GET', '/jobs', { token: tokenB })).json.jobs.length, 0)
  assert.equal((await api('DELETE', `/jobs/${engine.ids[0]}`, { token: tokenB })).status, 404)
  assert.equal((await api('DELETE', `/jobs/${engine.ids[0]}`)).status, 200)
  assert.ok(!fs.existsSync(path.join(CLIPS_DIR, `${first.clip_id}.mp4`)))
  assert.ok(!readJson(PROJECTS_FILE, []).some(p => p.project_id === first.project_id))
})

test('failures are explained in plain words', async () => {
  const router = require('../clipper_router')
  engine.mode = 'fail'
  const failing = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 60 }, settings: {} } })
  assert.equal(failing.status, 200)
  await router.tick(); await router.tick()
  const failed = (await api('GET', `/jobs/${failing.json.id}`)).json
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'Private video')

  engine.mode = 'restart'
  const lost = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 60 }, settings: {} } })
  await router.tick()
  const lostJob = (await api('GET', `/jobs/${lost.json.id}`)).json
  assert.equal(lostJob.status, 'failed')
  assert.match(lostJob.error, /restarted/)

  engine.mode = 'empty'
  const empty = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 60 }, settings: {} } })
  await router.tick(); await router.tick()
  const none = (await api('GET', `/jobs/${empty.json.id}`)).json
  assert.equal(none.status, 'done')
  assert.equal(none.clips.length, 0)
})

test('the engine being off is reported, not hidden', async () => {
  const router = require('../clipper_router')
  router._test.resetStatusCache()
  const saved = process.env.CLIP_ENGINE_URL
  process.env.CLIP_ENGINE_URL = 'http://127.0.0.1:1'
  assert.equal((await api('GET', '/status')).json.connected, false)
  const probe = await api('POST', '/probe', { body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } })
  assert.equal(probe.status, 503)
  process.env.CLIP_ENGINE_URL = saved
})

test('a running project shows the engine\'s progress, warns when nothing moves, and can be stopped', async () => {
  const router = require('../clipper_router')
  const store = require('../clipper_store')
  engine.mode = 'slow'
  const made = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 3600 }, settings: {} } })
  assert.equal(made.status, 200, JSON.stringify(made.json))
  await router.tick()
  let job = (await api('GET', `/jobs/${made.json.id}`)).json
  assert.equal(job.status, 'running')
  assert.equal(job.message, 'Listening to the speech: 12:30 of 1:00:00')
  assert.ok(job.elapsed_seconds >= 0); assert.equal(job.stalled_minutes, 0)
  // nothing new for 45 minutes: the page is told
  store.updateJob(made.json.id, { last_change_at: new Date(Date.now() - 45 * 60000).toISOString() })
  job = (await api('GET', `/jobs/${made.json.id}`)).json
  assert.ok(job.stalled_minutes >= 44, JSON.stringify(job))
  // stop it
  assert.equal((await api('POST', `/jobs/${made.json.id}/cancel`, { token: tokenB })).status, 404)
  assert.equal((await api('POST', `/jobs/${made.json.id}/cancel`)).status, 200)
  assert.ok(engine.cancelled.length >= 1)
  await router.tick()
  job = (await api('GET', `/jobs/${made.json.id}`)).json
  assert.equal(job.status, 'failed'); assert.equal(job.error, 'Stopped.')
  assert.equal((await api('POST', `/jobs/${made.json.id}/cancel`)).status, 409, 'a stopped project cannot be stopped again')
  assert.equal((await api('DELETE', `/jobs/${made.json.id}`)).status, 200)
  engine.mode = 'normal'
})

test('there is no queue (R149); a project with no news for a long time is stopped', async () => {
  const store = require('../clipper_store')
  const router = require('../clipper_router')
  const ago = ms => new Date(Date.now() - ms).toISOString()
  const base = { settings: {}, range: { start: 0, end: 60 } }
  const running = store.addJob({ ...base, user_id: 'user_a', engine_job_id: 'blk1', status: 'running', source: { name: 'Podcast ep 4' }, message: 'Getting the video', run_started_at: ago(3 * 3600e3), last_change_at: ago(50 * 60e3) })
  const waiting = store.addJob({ ...base, user_id: 'user_a', engine_job_id: 'blk2', status: 'queued', source: { name: 'Mine' } })
  const others = store.addJob({ ...base, user_id: 'user_b', engine_job_id: 'blk3', status: 'queued', source: { name: 'Theirs' } })

  const mine = await api('GET', `/jobs/${waiting.id}`)
  assert.ok(!('blocked_by' in mine.json) && !('position' in mine.json), 'no queue position and no blocker any more')

  // no news for 50 minutes while the engine says it is running: stopped once, with a plain message afterwards
  engine.jobs.set('blk1', { id: 'blk1', user: 'user_a', polls: 5 })
  engine.mode = 'slow'
  await router._test.syncJob(store.getJob(running.id))
  assert.ok(engine.cancelled.includes('blk1'))
  assert.ok(store.getJob(running.id).auto_stop_at)
  await router._test.syncJob(store.getJob(running.id))
  const after = store.getJob(running.id)
  assert.equal(after.status, 'failed')
  assert.match(after.error, /no progress for 45 minutes/)
  engine.mode = 'normal'
  for (const job of [running, waiting, others]) store.removeJob(job.id)
})

test('R153: a Twitch clip with no streamer camera is made as Reddit, decided per clip', async () => {
  assert.equal(map.twitchFallback({ found: false, face: [0.3, 0.2, 0.3, 0.5] }), 'blur', 'a face seen but not a camera window')
  assert.equal(map.twitchFallback({ found: false, face: null, note: 'no face found' }), 'blur', 'no face at all')
  assert.equal(map.twitchFallback({ found: true, cam_box: [0.7, 0.6, 0.28, 0.3] }), '')
  assert.equal(map.twitchFallback({ found: false, error: 'boom' }), '', 'a failed detection never decides')
  assert.equal(map.twitchFallback(undefined), '')
  assert.equal(map.normaliseSettings({ format: 'twitch', canvas: '1:1' }).canvas, '1:1', 'Twitch takes any output size (R160)')
  const { PROJECTS_FILE, readJson } = require('../main')
  const router = require('../clipper_router')
  const run = async (facecam, extra = {}) => {
    engine.facecam = facecam
    const made = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 60 }, settings: { format: 'twitch', ...extra } } })
    assert.equal(made.status, 200, JSON.stringify(made.json))
    await router.tick(); await router.tick(); await router.tick()
    const job = (await api('GET', `/jobs/${made.json.id}`)).json
    assert.equal(job.status, 'done', JSON.stringify(job))
    const all = readJson(PROJECTS_FILE, [])
    const clips = job.clips.map(item => all.find(p => p.project_id === item.project_id).clips[0])
    return { job, clips }
  }
  const camera = { found: true, cam_box: [0.7, 0.05, 0.28, 0.3] }
  const none = { found: false, face: null, note: 'no face found' }
  // Clip 1 has the streamer's camera, clip 2 has none: one project, two layouts.
  const mixed = await run({ ...camera, clips: { 1: camera, 2: none } })
  const [one, two] = mixed.clips
  assert.equal(one.editor_payload.format, 'twitch'); assert.equal(one.twitch.found, true); assert.equal(one.clipper.fallback_from, undefined)
  assert.equal(two.editor_payload.format, 'reddit'); assert.equal(two.format, 'reddit'); assert.equal(two.clipper.format, 'blur'); assert.equal(two.clipper.fallback_from, 'twitch')
  assert.equal(two.editor_payload.twitch, undefined)
  assert.equal(two.editor_payload.canvas, undefined, 'Reddit made from a Twitch project is 9:16')
  // R160: any output size and a layout. A wide frame starts side by side, a picked layout wins, a plain portrait one stays the stack.
  const wide = await run(camera, { canvas: '16:9' })
  assert.ok(wide.clips.every(clip => clip.editor_payload.canvas === '16:9' && clip.editor_payload.twitch.variant === 'side'))
  const circle = await run(camera, { canvas: '9:16', twitchLayout: 'circle' })
  assert.ok(circle.clips.every(clip => clip.editor_payload.twitch.variant === 'circle' && clip.editor_payload.canvas === undefined))
  const stack = await run(camera, { canvas: '4:5' })
  assert.ok(stack.clips.every(clip => clip.editor_payload.twitch.variant === undefined && clip.editor_payload.canvas === '4:5'))
  assert.ok(mixed.job.summary.warnings.some(text => /1 of 2 clips have no streamer camera and use the Reddit layout/.test(text)), JSON.stringify(mixed.job.summary.warnings))
  // Every clip has none: all Reddit.
  const nobody = await run({ ...none, clips: { 1: none, 2: none } })
  assert.ok(nobody.clips.every(clip => clip.editor_payload.format === 'reddit'))
  assert.ok(nobody.job.summary.warnings.some(text => /2 of 2 clips/.test(text)))
  // A detection that crashed for a clip keeps Twitch (never guesses); an engine without per-clip answers keeps Twitch too.
  const failed = await run({ ...camera, clips: { 1: { found: false, error: 'boom' }, 2: camera } })
  assert.ok(failed.clips.every(clip => clip.editor_payload.format === 'twitch'))
  const old = await run({ found: false, face: null })
  assert.ok(old.clips.every(clip => clip.editor_payload.format === 'twitch'))
  assert.ok(old.clips.every(clip => clip.twitch.found === false))
  assert.ok(!old.job.summary.warnings.some(text => /no streamer camera/.test(text)))
  engine.facecam = undefined
})

test('R165: the camera is looked for in the real clip too, and that answer wins over the 360p analysis copy', async () => {
  const { PROJECTS_FILE, readJson } = require('../main')
  const router = require('../clipper_router')
  const run = async () => {
    const made = await api('POST', '/jobs', { body: { source: { url: 'https://youtu.be/dQw4w9WgXcQ' }, range: { start: 0, end: 60 }, settings: { format: 'twitch' } } })
    assert.equal(made.status, 200, JSON.stringify(made.json))
    await router.tick(); await router.tick(); await router.tick()
    const job = (await api('GET', `/jobs/${made.json.id}`)).json
    assert.equal(job.status, 'done', JSON.stringify(job))
    const all = readJson(PROJECTS_FILE, [])
    return job.clips.map(item => all.find(p => p.project_id === item.project_id).clips[0])
  }
  const none = { found: false, face: null, note: 'no face found' }
  const sharp = { found: true, cam_box: [0.62, 0.03, 0.34, 0.3], face: [0.7, 0.06, 0.1, 0.2], support: 0.8 }
  // the analysis copy saw nothing, the sharp clip finds the camera -> a Twitch clip with the sharp clip's box
  engine.facecam = { ...none, clips: { 1: none, 2: none } }; engine.clipFacecam = sharp; engine.facecamCalls = 0
  const found = await run()
  assert.ok(engine.facecamCalls >= 2)
  assert.ok(found.every(clip => clip.editor_payload.format === 'twitch' && clip.twitch.found === true && clip.editor_payload.twitch.camBox[0] === 0.62), 'the sharp clip\'s box is used')
  // the analysis copy found a camera, the sharp clip says there is none -> Reddit
  engine.facecam = { found: true, cam_box: [0.7, 0.05, 0.28, 0.3], clips: { 1: { found: true, cam_box: [0.7, 0.05, 0.28, 0.3] }, 2: { found: true, cam_box: [0.7, 0.05, 0.28, 0.3] } } }; engine.clipFacecam = none
  const gone = await run()
  assert.ok(gone.every(clip => clip.editor_payload.format === 'reddit'))
  // the engine cannot look at the clip (404 here) -> the older answer decides, as before
  engine.clipFacecam = undefined
  const kept = await run()
  assert.ok(kept.every(clip => clip.editor_payload.format === 'twitch'))
  engine.facecam = undefined; engine.clipFacecam = undefined
})

test('tear down', async () => {
  app.close(); stub.close()
  setTimeout(() => process.exit(0), 100).unref()
})
