// Run with: npm test   (node's built-in test runner, no extra dependency)
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSourceLink } from './linkParse.js'
import { createRequire } from 'node:module'
import { twitchGeometry, twitchStage, camBoxForSize, sanitizeTwitch } from '../twitchLayout.js'
import { snapCentre, SNAP_RANGE } from '../snapGuides.js'
import { sanitizeFormatDefaults, effectiveFor, patchFormat, resetFormat, FORMAT_IDS } from '../formatDefaults.js'
import { formatTime, parseTime, planSplits, moveRange, MAX_PROJECT_SECONDS } from './timeUtil.js'

test('links from every supported platform are recognised', () => {
  const cases = [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'], ['youtu.be/dQw4w9WgXcQ?t=30', 'youtube'], ['https://youtube.com/shorts/abcdefghijk', 'youtube'],
    ['https://www.twitch.tv/videos/123456789', 'twitch'], ['https://clips.twitch.tv/FunnyClipSlug', 'twitch'],
    ['https://kick.com/streamer/videos/abc-123', 'kick'],
    ['https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing', 'drive'], ['https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp', 'drive'],
    ['https://www.dropbox.com/s/abc123/stream.mp4?dl=0', 'dropbox'], ['https://www.dropbox.com/scl/fi/xyz/podcast.mp4?rlkey=1', 'dropbox'],
  ]
  for (const [url, platform] of cases) assert.equal(parseSourceLink(url).platform, platform, url)
})

test('bad links are refused with a reason', () => {
  for (const url of ['https://vimeo.com/123', 'hello', 'https://www.twitch.tv/somechannel', 'https://kick.com/streamer', 'https://www.youtube.com/playlist?list=abc']) {
    const result = parseSourceLink(url)
    assert.equal(result.ok, false, url)
    assert.ok(result.reason.length > 5, url)
  }
})

test('time parsing and formatting', () => {
  assert.equal(formatTime(3723), '1:02:03')
  assert.equal(formatTime(59), '0:59')
  assert.equal(parseTime('1:02:03'), 3723)
  assert.equal(parseTime('62:03'), 3723)
  assert.equal(parseTime('1h2m'), 3720)
  assert.equal(parseTime('abc'), null)
})

test('a 2.5 hour video becomes three one-hour projects', () => {
  assert.deepEqual(planSplits(9000), [{ start: 0, end: 3600 }, { start: 3600, end: 7200 }, { start: 7200, end: 9000 }])
  assert.deepEqual(planSplits(1800), [{ start: 0, end: 1800 }])
})

test('the selected window never exceeds one hour', () => {
  const total = 9000
  let range = { start: 0, end: 3600 }
  range = moveRange(range, 'end', 8000, total)
  assert.ok(range.end - range.start <= MAX_PROJECT_SECONDS)
  assert.equal(range.end, 8000)
  range = moveRange(range, 'start', 0, total)
  assert.ok(range.end - range.start <= MAX_PROJECT_SECONDS)
  assert.equal(range.start, 0)
})

// The editor's Twitch preview and the server's export must cut the picture identically.
test('twitch layout: frontend geometry equals the backend export geometry', () => {
  const backend = createRequire(import.meta.url)('../../backend/twitch_layout.js')
  for (const [w, h] of [[1920, 1080], [1280, 720], [854, 480], [2560, 1440]]) {
    for (const split of [0.25, 0.42, 0.6]) for (const focusX of [0, 0.4, 1]) for (const camBox of [[0.7, 0.05, 0.28, 0.3], [0.02, 0.6, 0.25, 0.35], [0.4, 0.4, 0.2, 0.2]]) {
      const settings = { camBox, split, focusX }
      assert.deepEqual(twitchGeometry(settings, w, h), backend.geometry(settings, w, h))
      assert.deepEqual(sanitizeTwitch(settings), backend.sanitize(settings))
    }
  }
  assert.deepEqual(sanitizeTwitch({ camBox: [2, 2, 9, 9], split: 5 }), backend.sanitize({ camBox: [2, 2, 9, 9], split: 5 }))
})

test('twitch layout (R150): the hand-picked gameplay area matches the backend too', () => {
  const backend = createRequire(import.meta.url)('../../backend/twitch_layout.js')
  for (const settings of [{ camBox: [0.6, 0.55, 0.3, 0.35], split: 0.4, focusX: 0.3, focusY: 0.3, gameZoom: 2 }, { focusY: 0.9 }, { gameZoom: 1.5, focusX: 1 }, { gameZoom: 9, focusY: -2 }]) {
    for (const [w, h] of [[1920, 1080], [1280, 720], [1080, 1920]]) {
      assert.deepEqual(twitchGeometry(settings, w, h), backend.geometry(settings, w, h))
      assert.deepEqual(sanitizeTwitch(settings), backend.sanitize(settings))
    }
  }
})

test('twitch layout: stage panels fill the stage and the videos cover them', () => {
  const k = 405 / 1080
  const stage = twitchStage({ camBox: [0.7, 0.05, 0.28, 0.3], split: 0.42, focusX: 0.4 }, 1920, 1080, k)
  assert.ok(Math.abs(stage.camPanel.h + stage.gamePanel.h - 720) < 0.01)
  assert.ok(stage.camMedia.w >= stage.camPanel.w - 0.01 && stage.camMedia.h >= stage.camPanel.h - 0.01)
  assert.ok(stage.camMedia.offX >= -0.01 && stage.camMedia.offX + stage.camPanel.w <= stage.camMedia.w + 0.01)
  assert.ok(stage.gameMedia.offY + stage.gamePanel.h <= stage.gameMedia.h + 0.5)
  const box = camBoxForSize(0.3, 0.42, 1920, 1080)
  assert.ok(box[0] >= 0 && box[0] + box[2] <= 1 && box[1] >= 0 && box[1] + box[3] <= 1)
})

// A Clipper clip keeps its project's format, whatever its saved edits say.
import { clipFormat, clipperFormat, withClipperFormat } from '../formats.js'
test('clipFormat: Clipper clips use the project format; other clips are unchanged', () => {
  const make = (format, extra = {}) => ({ analysis_source: 'clipper', clipper: { format }, ...extra })
  assert.equal(clipFormat({ format: 'meme' }, make('blur')), 'reddit')
  assert.equal(clipFormat({ format: 'meme' }, make('twitch', { twitch: { camBox: [0, 0, 1, 1] } })), 'twitch')
  assert.equal(clipFormat({ format: 'reddit' }, make('meme')), 'meme')
  assert.equal(clipFormat({ format: 'twitch' }, make('twitch')), 'meme', 'an old baked Twitch clip has no facecam box and stays meme')
  assert.equal(clipFormat({ format: 'reddit' }, { analysis_source: 'repurpose_v2' }), 'reddit', 'Reclipper clips are unchanged')
  assert.equal(clipFormat({}, { background_type: 'blur' }), 'reddit')
  assert.equal(clipperFormat({ analysis_source: 'repurpose_v2' }), null)
  assert.equal(withClipperFormat({ format: 'meme', a: 1 }, make('blur')).format, 'reddit')
  assert.equal(withClipperFormat({ format: 'meme' }, { analysis_source: 'repurpose_v2' }).format, 'meme')
})

// Twitch text on screen: the middle of the text block sits at 45% of the frame (the camera / gameplay line), whatever its height.
import { TWITCH_TEXT_CENTER, TWITCH_TEXT_SIZE, twitchTextY } from '../twitchLayout.js'
test('twitchTextY centres the text block on the 45% line', () => {
  assert.equal(TWITCH_TEXT_CENTER, 0.45)
  assert.ok(TWITCH_TEXT_SIZE > 16)
  for (const h of [40, 90, 160]) assert.equal(twitchTextY(h, 720) + h / 2, 324)
})

// R135: chunked, resumable, parallel upload logic (the server calls are faked).
import { uploadInChunks, fileKey, formatEta, formatSpeed } from './chunkUpload.js'
function fakeServer({ failFirstPutOf = [], lose404Once = false } = {}) {
  const got = new Map()
  const state = { started: 0, puts: 0, inflight: 0, maxInflight: 0, failed: new Set(), lost: false }
  return {
    state, got,
    api: {
      start: async ({ size }) => { state.started += 1; return { id: `s${state.started}`, chunk_size: 10, total: Math.ceil(size / 10), received: [...got.keys()] } },
      put: async (id, index, blob, { onBytes }) => {
        state.puts += 1
        state.inflight += 1; state.maxInflight = Math.max(state.maxInflight, state.inflight)
        await new Promise(resolve => setTimeout(resolve, 5))
        state.inflight -= 1
        if (lose404Once && !state.lost) { state.lost = true; got.clear(); throw Object.assign(new Error('gone'), { response: { status: 404 } }) }
        if (failFirstPutOf.includes(index) && !state.failed.has(index)) { state.failed.add(index); throw Object.assign(new Error('network'), { code: 'ERR_NETWORK' }) }
        onBytes?.(blob.size)
        got.set(index, blob.size)
      },
      complete: async id => ({ ref: `up_${id}`, bytes: [...got.values()].reduce((a, b) => a + b, 0) }),
    },
  }
}
const fakeFile = size => ({ name: 'v.mp4', size, lastModified: 7, slice: (a, b) => ({ size: b - a }) })

test('chunked upload sends every piece, in parallel, with progress, and completes', async () => {
  const server = fakeServer()
  const seen = []
  const result = await uploadInChunks({ file: fakeFile(95), api: server.api, parallel: 4, wait: async () => {}, onProgress: pct => seen.push(pct) })
  assert.equal(result.bytes, 95)
  assert.equal(server.got.size, 10)
  assert.ok(server.state.maxInflight > 1 && server.state.maxInflight <= 4, `in flight: ${server.state.maxInflight}`)
  assert.ok(seen.every((pct, i) => i === 0 || pct >= seen[i - 1]) && Math.max(...seen) <= 99)
})

test('a failed piece is retried; a resumed upload only sends what is missing; a lost session starts over once', async () => {
  const flaky = fakeServer({ failFirstPutOf: [3] })
  await uploadInChunks({ file: fakeFile(50), api: flaky.api, wait: async () => {} })
  assert.equal(flaky.state.puts, 6, '5 pieces + 1 retry')

  const resumed = fakeServer()
  resumed.got.set(0, 10); resumed.got.set(1, 10)
  await uploadInChunks({ file: fakeFile(50), api: resumed.api, wait: async () => {} })
  assert.equal(resumed.state.puts, 3, 'only the 3 missing pieces')

  const lost = fakeServer({ lose404Once: true })
  const result = await uploadInChunks({ file: fakeFile(30), api: lost.api, wait: async () => {} })
  assert.equal(lost.state.started, 2)
  assert.equal(result.bytes, 30)

})

test('upload helpers: file key, speed and time left', () => {
  assert.equal(fileKey({ name: 'a.mp4', size: 5, lastModified: 9 }), 'a.mp4|5|9')
  assert.equal(formatSpeed(5 * 1024 * 1024), '5.0 MB/s')
  assert.equal(formatSpeed(300 * 1024), '300 KB/s')
  assert.equal(formatEta(30), 'less than a minute left')
  assert.equal(formatEta(600), 'about 10 min left')
})

// R136: the upload never gives up on the network.
const netError = () => Object.assign(new Error('network'), { code: 'ERR_NETWORK' })

test('a long outage is waited out: hundreds of failures, then it finishes with every piece once', async () => {
  const server = fakeServer()
  let down = 300
  const api = { ...server.api, put: async (id, index, blob, opts) => { if (down > 0) { down -= 1; throw netError() } return server.api.put(id, index, blob, opts) } }
  const result = await uploadInChunks({ file: fakeFile(60), api, wait: async () => {} })
  assert.equal(result.bytes, 60)
  assert.equal(server.got.size, 6)
})

test('offline: nothing is sent until the network is back, then it carries on by itself', async () => {
  const server = fakeServer()
  let online = false
  let release = () => {}
  const attemptsWhileOffline = []
  const api = { ...server.api, put: async (id, index, blob, opts) => { if (!online) attemptsWhileOffline.push(index); return server.api.put(id, index, blob, opts) } }
  const states = []
  const done = uploadInChunks({
    file: fakeFile(40), api, wait: async () => {}, isOnline: () => online, untilOnline: () => new Promise(resolve => { release = resolve }),
    onProgress: (pct, info) => states.push(info.offline),
  })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(attemptsWhileOffline.length, 0, 'no requests while the browser says it is offline')
  assert.equal(server.got.size, 0)
  online = true; release()
  const result = await done
  assert.equal(result.bytes, 40)
  assert.ok(states.includes(true), 'the page was told it is offline')
})

test('a hung request is cut off by the stall watchdog and repeated', async () => {
  const server = fakeServer()
  let hung = 0
  const api = { ...server.api, put: (id, index, blob, opts) => {
    if (index === 1 && hung === 0) { hung += 1; return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'ERR_CANCELED' })))) }
    return server.api.put(id, index, blob, opts)
  } }
  const result = await uploadInChunks({ file: fakeFile(30), api, wait: async () => {}, stallMs: 40 })
  assert.equal(result.bytes, 30)
  assert.equal(hung, 1)
})

test('definite problems stop it (logged out, too big); a real cancel stops it', async () => {
  const server = fakeServer()
  for (const status of [401, 413, 400]) {
    const api = { ...server.api, put: async () => { throw Object.assign(new Error('no'), { response: { status } }) } }
    await assert.rejects(uploadInChunks({ file: fakeFile(30), api, wait: async () => {} }), error => error.response.status === status)
  }
  const controller = new AbortController()
  const slow = { ...server.api, put: (id, index, blob, opts) => new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'ERR_CANCELED' })))) }
  const pending = uploadInChunks({ file: fakeFile(30), api: slow, signal: controller.signal, wait: async () => {} })
  setTimeout(() => controller.abort(), 20)
  await assert.rejects(pending, error => error.canceled === true)
})

test('a bad network lowers how many pieces go at once; start and complete are retried too', async () => {
  const server = fakeServer()
  let failures = 6
  const api = { ...server.api, put: async (id, index, blob, opts) => { if (failures > 0) { failures -= 1; throw netError() } return server.api.put(id, index, blob, opts) } }
  await uploadInChunks({ file: fakeFile(200), api, parallel: 4, wait: async () => {} })
  assert.ok(server.state.maxInflight <= 4)

  let startFails = 3, completeFails = 3
  const flaky = {
    ...fakeServer().api,
    start: async body => { if (startFails-- > 0) throw netError(); return { id: 's1', chunk_size: 10, total: Math.ceil(body.size / 10), received: [] } },
    put: async () => {},
    complete: async () => { if (completeFails-- > 0) throw netError(); return { ref: 'up_ok' } },
  }
  const result = await uploadInChunks({ file: fakeFile(20), api: flaky, wait: async () => {} })
  assert.equal(result.ref, 'up_ok')
})

// R138: a failed page download is retried, then the app reloads once (never in a loop); other errors are not hidden.
import { isChunkError, loadWithRetry, reloadOnceForNewBuild } from '../lib/lazyPage.js'
const memory = new Map()
globalThis.sessionStorage = { getItem: key => (memory.has(key) ? memory.get(key) : null), setItem: (key, value) => memory.set(key, String(value)), removeItem: key => memory.delete(key) }
const chunkError = () => new TypeError('Failed to fetch dynamically imported module: https://x/assets/Clipper-abc.js')

test('chunk errors are recognised, other errors are not', () => {
  assert.ok(isChunkError(chunkError()))
  assert.ok(isChunkError(new Error('error loading dynamically imported module')))
  assert.ok(!isChunkError(new Error('x is not a function')))
})

test('a page download is retried, then reloads the app once, never twice within a minute', async () => {
  memory.clear()
  let tries = 0
  const ok = await loadWithRetry(async () => { tries += 1; if (tries < 3) throw chunkError(); return { default: 'page' } }, { retries: 3, wait: async () => {}, reload: () => assert.fail('no reload needed') })
  assert.equal(ok.module.default, 'page')
  assert.equal(tries, 3)

  let reloads = 0
  const gone = () => Promise.reject(chunkError())
  const first = await loadWithRetry(gone, { wait: async () => {}, reload: () => reloadOnceForNewBuild(1000, () => { reloads += 1 }) })
  assert.equal(first.pending, true)
  await assert.rejects(loadWithRetry(gone, { wait: async () => {}, reload: () => reloadOnceForNewBuild(2000, () => { reloads += 1 }) }), isChunkError)
  assert.equal(reloads, 1, 'one reload, then the error is shown instead of looping')
  await assert.rejects(loadWithRetry(async () => { throw new Error('boom') }, { wait: async () => {} }), /boom/)
})

// R140: the Box text is the same in every format: white box with black text (black box on a White background),
// an optional Box colour, a roomy box, and Clipper clips start with Box / centred / 17 (Twitch 22).
import { boxPaint, clipperTextDefaults, redditTextPaint } from '../formats.js'

test('boxPaint: white box with black text, black box on a white background, a chosen colour, contrast text', () => {
  assert.deepEqual(boxPaint('blur', '#ffffff'), { textColor: '#000000', boxFill: '#FFFFFF' })
  assert.deepEqual(boxPaint('black', '#ffffff'), { textColor: '#000000', boxFill: '#FFFFFF' }, 'only a White background flips it')
  assert.deepEqual(boxPaint('custom', '#ffffff'), { textColor: '#000000', boxFill: '#FFFFFF' })
  assert.deepEqual(boxPaint('white', '#000000'), { textColor: '#FFFFFF', boxFill: '#000000' })
  assert.deepEqual(boxPaint('blur', '#ffffff', { boxColor: '#ffd60a' }), { textColor: '#000000', boxFill: '#FFD60A' })
  assert.deepEqual(boxPaint('blur', '#ffffff', { boxColor: '#111827' }), { textColor: '#FFFFFF', boxFill: '#111827' }, 'light text on a dark box')
  assert.deepEqual(boxPaint('blur', '#ff0000', { boxColor: '#ffffff', textColorSet: true }), { textColor: '#ff0000', boxFill: '#FFFFFF' }, 'a text colour the clipper picked wins')
  assert.ok(!/rgba/.test(boxPaint('blur', '#fff').boxFill), 'the box is fully opaque')
  assert.deepEqual(redditTextPaint('box', 'blur', '#ffffff'), boxPaint('blur', '#ffffff'))
})

test('Clipper clips start with Box, centred, 17 (Twitch 22); other clips are unchanged', () => {
  assert.deepEqual(clipperTextDefaults({ analysis_source: 'clipper' }, 'meme'), { style: 'box', align: 'center', size: 17 })
  assert.deepEqual(clipperTextDefaults({ analysis_source: 'clipper' }, 'reddit'), { style: 'box', align: 'center', size: 17 })
  assert.deepEqual(clipperTextDefaults({ analysis_source: 'clipper' }, 'twitch'), { style: 'box', align: 'center', size: 22 })
  assert.equal(clipperTextDefaults({ analysis_source: 'repurpose_v2' }, 'meme'), null)
})

import { anchorFromBlockLeft, blockLeftFromAnchor, clampBlockLeft, visibleRect, validTextPos } from '../textPlacement.js'

test('text anchor: wrapping changes never move the visible box sideways', () => {
  // A centred block 300 wide at left 52 (centre 202): a wider/narrower block keeps the centre.
  const ax = anchorFromBlockLeft(52, 300, 'center')
  assert.equal(ax, 202)
  assert.equal(blockLeftFromAnchor(ax, 360, 'center') + 180, 202)
  assert.equal(blockLeftFromAnchor(ax, 240, 'center') + 120, 202)
  // Left aligned keeps the left edge, right aligned the right edge.
  assert.equal(blockLeftFromAnchor(anchorFromBlockLeft(40, 300, 'left'), 200, 'left'), 40)
  assert.equal(blockLeftFromAnchor(anchorFromBlockLeft(40, 300, 'right'), 200, 'right') + 200, 340)
})

test('text anchor: the visible box (not the empty block) is kept inside the stage', () => {
  // block 380 wide, visible text 120 wide, centred: the visible box reaches both edges of a 405 stage.
  const farLeft = clampBlockLeft(-500, 380, 120, 'center', 405, 0)
  assert.equal(visibleRect(farLeft, 380, 120, 'center').x, 0)
  const farRight = clampBlockLeft(900, 380, 120, 'center', 405, 0)
  assert.equal(visibleRect(farRight, 380, 120, 'center').x + 120, 405)
  assert.equal(clampBlockLeft(10, 380, 120, 'center', 405, 0), 10)
  assert.equal(validTextPos({ ax: '10', top: 5 }).ax, 10)
  assert.equal(validTextPos({ ax: 'x', top: 5 }), null)
  assert.equal(validTextPos(null), null)
})

import { textBlockWidth, bottomTextPlacement } from '../formats.js'
test('each format has its own text block width and bottom text place', () => {
  const stage = { stageW: 405, frameW: 324, ratio: 1 }
  assert.equal(textBlockWidth('twitch', stage), 405)           // no side margin on Twitch
  assert.equal(textBlockWidth('twitch', { ...stage, ratio: 0.5 }), 202.5)
  assert.equal(textBlockWidth('reddit', stage), 364.5)         // 90% of the screen
  assert.equal(textBlockWidth('meme', stage), 324)             // the video frame
  assert.equal(textBlockWidth('meme', { ...stage, floating: true }), 324)
  assert.equal(bottomTextPlacement('meme'), 'under-frame')
  assert.equal(bottomTextPlacement('reddit'), 'under-video')
  assert.equal(bottomTextPlacement('twitch'), 'stage-bottom')
})

// R150: the Camera area picker's maths.
import { framePoint, moveCamBox, resizeCamBox, gameRect, camRect, moveGame, resizeGame } from '../camAreaMath.js'
test('camera area picker: the camera rectangle moves, resizes in the panel shape and stays inside the frame', () => {
  const box = [0.6, 0.5, 0.2, 0.3]
  const moved = moveCamBox(box, 0.5, 0.9)
  assert.ok(moved[0] + moved[2] <= 1.0001 && moved[1] + moved[3] <= 1.0001 && moved[0] >= 0)
  const split = 0.42
  const resized = resizeCamBox(box, 0.95, 0.9, split, 1920, 1080)
  const [x, y, w, h] = resized
  assert.ok(x >= 0 && y >= 0 && x + w <= 1.0001 && y + h <= 1.0001)
  assert.ok(Math.abs((w * 1920) / (h * 1080) - 1080 / (Math.round((1920 * split) / 2) * 2)) < 0.03, 'keeps the panel shape')
  assert.ok(Math.abs(x - 0.6) < 0.02, 'the top-left corner stays put')
  assert.deepEqual(framePoint(150, 60, { left: 100, top: 10, width: 200, height: 100 }), { fx: 0.25, fy: 0.5 })
})

test('camera area picker: the gameplay rectangle moves and zooms by hand and the geometry follows', () => {
  const base = { camBox: [0.7, 0.62, 0.28, 0.3], split: 0.42, focusX: 0.5 }
  const r0 = gameRect(base, 1920, 1080)
  const moved = moveGame(base, -0.2, 0.0, 1920, 1080)
  const r1 = gameRect(moved, 1920, 1080)
  assert.ok(r1.x < r0.x)
  const zoomed = resizeGame(base, r0.x + r0.w / 2 + 0.1, r0.y + r0.h / 2 + 0.1, 1920, 1080)
  assert.ok(zoomed.gameZoom > 1 && zoomed.gameZoom <= 3)
  const r2 = gameRect(zoomed, 1920, 1080)
  assert.ok(r2.w < r0.w && r2.x >= 0 && r2.x + r2.w <= 1.0001 && r2.y >= 0 && r2.y + r2.h <= 1.0001)
  const c = camRect(base, 1920, 1080)
  assert.ok(c.x >= 0 && c.x + c.w <= 1.0001)
})

// R150: the Speaker format's maths: the editor stage and the export must follow the same path.
import { sanitizeSpeaker, speakerGeometry, centreAt as spCentre, xAt as spX, speakerSettings, speakerStage, trackKeyframes } from '../speakerLayout.js'
test('speaker layout: frontend maths equals the backend export maths', () => {
  const backend = createRequire(import.meta.url)('../../backend/speaker_layout.js')
  const track = { follow: 'face', kf: [[0, 0.3, 1], [2, 0.3, 0], [4, 0.6, 0], [5, 0.85, 1], [8, 0.85, 0], [9, 2, 1], ['x', 1]] }
  assert.deepEqual(sanitizeSpeaker(track), backend.sanitize(track))
  assert.deepEqual(sanitizeSpeaker({ follow: 'lock', lockX: 3 }), backend.sanitize({ follow: 'lock', lockX: 3 }))
  for (const [w, h] of [[1920, 1080], [1280, 720], [720, 1280], [1000, 2400], [2560, 1440]]) {
    const g = speakerGeometry(w, h)
    const bg = backend.geometry(w, h)
    assert.deepEqual([g.w, g.h, g.axis, g.max], [bg.w, bg.h, bg.axis, bg.max])
    for (const t of [0, 1, 2.5, 3.9, 4.99, 5, 7, 12]) {
      assert.equal(spX(track, w, h, t), backend.xAt(track, w, h, t))
      assert.ok(Math.abs(spCentre(track, t) - backend.centreAt(track, t)) < 1e-12)
    }
  }
})

test('speaker layout: the track of a speed becomes the settings, and the stage box covers the screen', () => {
  const track = { keyframes: [{ t: 0, cx: 0.5, snap: true }], variants: { calm: [{ t: 0, cx: 0.4, snap: true }, { t: 3, cx: 0.45, snap: false }] } }
  assert.deepEqual(trackKeyframes(track, 'calm'), [[0, 0.4, 1], [3, 0.45, 0]])
  assert.deepEqual(trackKeyframes(track, 'snappy'), [[0, 0.5, 1]], 'a missing speed falls back to the default keyframes')
  assert.equal(speakerSettings({ follow: 'lock', lockX: 0.2 }, track).kf, undefined)
  const st = speakerStage({ follow: 'lock', lockX: 0.5 }, 1920, 1080, 405, 0)
  assert.ok(st.mediaH >= 719 && st.mediaH <= 723 && st.mediaW > 405)
  assert.ok(st.offX >= 0 && st.offX + 405 <= st.mediaW + 1)
})

// R150: the Podcast split's maths: the editor stage and the export must cut the same panels.
import { DEFAULT_ZOOM as SPLIT_DEFAULT_ZOOM, sanitizeSplit, splitGeometry, splitSettings, splitBoxesFromPair, splitStage } from '../splitLayout.js'
test('split layout: frontend geometry equals the backend export geometry', () => {
  const backend = createRequire(import.meta.url)('../../backend/split_layout.js')
  for (const settings of [{}, { a: [0.05, 0.2, 0.4, 0.4], b: [0.55, 0.2, 0.4, 0.4] }, { a: [0.9, 0.9, 0.9, 5], swap: true }, { b: [0.5, 0.1, 0.5, 0.6], swap: true }]) {
    for (const [w, h] of [[1920, 1080], [1280, 720], [854, 480]]) {
      assert.deepEqual(splitGeometry(settings, w, h), backend.geometry(settings, w, h))
      assert.deepEqual(sanitizeSplit(settings), backend.sanitize(settings))
    }
  }
})

test('split layout: boxes from the face pair keep each person in their own half and in the panel shape', () => {
  const pair = { a: [0.28, 0.4, 0.1, 0.25], b: [0.72, 0.42, 0.1, 0.25] }
  const { a, b } = splitBoxesFromPair(pair, 1920, 1080, SPLIT_DEFAULT_ZOOM)
  assert.ok(a[0] + a[2] <= 0.5 + 1e-6 && b[0] >= 0.5 - 1e-6, 'neither box crosses the middle')
  for (const box of [a, b]) {
    assert.ok(box[0] >= 0 && box[1] >= 0 && box[0] + box[2] <= 1.0001 && box[1] + box[3] <= 1.0001)
    assert.ok(Math.abs((box[2] * 1920) / (box[3] * 1080) - 1080 / 958) < 0.06 || Math.abs((box[2] * 1920) / (box[3] * 1080) - 1080 / 962) < 0.06)
  }
  assert.ok(a[0] <= 0.28 && 0.28 <= a[0] + a[2] && b[0] <= 0.72 && 0.72 <= b[0] + b[2], 'each face is inside its box')
  const settings = splitSettings({}, { pair }, 1920, 1080)
  assert.deepEqual(settings.a, a)
  assert.deepEqual(splitSettings({ a: [0, 0, 0.5, 0.5] }, { pair }, 1920, 1080).a, [0, 0, 0.5, 0.5], 'a box the clipper placed wins')
  const st = splitStage(settings, 1920, 1080, 405 / 1080)
  assert.ok(st.topMedia.w >= 405 - 1 && st.botMedia.h >= st.botPanel.h - 1)
})

// R150: camera-switch ("switch to who talks") settings: frontend and export maths agree, swap exchanges the first two speakers.
import { switchKeyframes } from '../speakerLayout.js'
test('speaker layout: the camera-switch timeline becomes crop keyframes and whole-picture ranges', () => {
  const backend = createRequire(import.meta.url)('../../backend/speaker_layout.js')
  const sw = { crop_w: 0.3164, speakers: ['S0', 'S1'], faces: { S0: 0.25, S1: 0.75, both: 0.5 }, keyframes: [{ t: 0, spk: 'S0', snap: true }, { t: 3, spk: 'both', snap: true }, { t: 6, spk: 'S1', snap: true }], pillarbox: [[3, 6]] }
  const { kf, pb } = switchKeyframes(sw, false)
  assert.deepEqual(kf, [[0, 0.25, 1], [3, 0.5, 1], [6, 0.75, 1]])
  assert.deepEqual(pb, [[3, 6]])
  assert.deepEqual(switchKeyframes(sw, true).kf.map(k => k[1]), [0.75, 0.5, 0.25])
  const settings = speakerSettings({ follow: 'speakers' }, null, sw)
  assert.deepEqual(settings, sanitizeSpeaker({ follow: 'speakers', kf, pb }))
  assert.deepEqual(sanitizeSpeaker(settings), backend.sanitize(settings))
  assert.equal(speakerSettings({ follow: 'speakers' }, { keyframes: [{ t: 0, cx: 0.4, snap: true }] }, null).follow, 'face', 'no timeline yet: follows the face')
  for (const t of [0, 1, 3.5, 5.9, 6, 9]) assert.ok(Math.abs(spCentre(settings, t) - backend.centreAt(settings, t)) < 1e-12)
})

// R150: output sizes: the editor/card and the export use the same table.
import * as canvasFront from '../canvas.js'
test('canvas sizes: frontend table equals the backend table; the stage is 405 wide in the canvas shape', () => {
  const backend = createRequire(import.meta.url)('../../backend/canvas.js')
  assert.deepEqual(canvasFront.CANVASES, backend.CANVASES)
  for (const id of Object.keys(backend.CANVASES)) assert.deepEqual(canvasFront.stage(id), backend.stage(id))
  assert.deepEqual(canvasFront.stage('9:16'), { w: 405, h: 720, scale: 1080 / 405, exportW: 1080, exportH: 1920 })
  assert.equal(canvasFront.stage('9:16').scale, 1920 / 720, 'the default scale is exactly the old EXPORT_SCALE')
  assert.deepEqual(canvasFront.size('nonsense'), { w: 1080, h: 1920 })
  assert.deepEqual(canvasFront.size('16:9'), { w: 1920, h: 1080 })
})

// R151: Auto framing is not a layout: it resolves to Speaker follow or the Podcast split.
import { isAutoClip, clipFormat as clipFormatAuto, formatById as formatByIdAuto } from '../formats.js'
test('auto framing: a clip shows its first face track\'s layout, the clipper\'s override wins, nothing returns "auto"', () => {
  const reclipper = extra => ({ clip_id: 'c', format: 'auto', ...extra })
  assert.equal(clipFormatAuto({ format: 'auto' }, reclipper()), 'speaker', 'unresolved: behaves as Speaker follow')
  assert.equal(clipFormatAuto({ format: 'auto' }, reclipper({ auto_format: 'split2' })), 'split2')
  assert.equal(clipFormatAuto({ format: 'auto', autoFormat: 'speaker' }, reclipper({ auto_format: 'split2' })), 'speaker', 'the clipper\'s choice wins')
  assert.equal(clipFormatAuto({ format: 'speaker' }, reclipper({ auto_format: 'split2' })), 'speaker', 'once saved as a concrete format it stays')
  const clipper = { analysis_source: 'clipper', format: 'auto', clipper: { format: 'auto' }, auto_format: 'split2' }
  assert.equal(clipFormatAuto({ format: 'meme' }, clipper), 'split2', 'a Clipper clip keeps its project format, resolved')
  assert.equal(clipFormatAuto({ format: 'auto', autoFormat: 'bogus' }, clipper), 'split2')
  assert.ok(isAutoClip(clipper) && isAutoClip(reclipper()) && !isAutoClip({ format: 'speaker' }))
  assert.equal(formatByIdAuto('auto').name, 'Auto framing')
})

// R153: the second (bottom) text exists only in the Meme format.
import { formatHasBottomText, FORMATS as ALL_FORMATS } from '../formats.js'
test('the bottom text exists in Meme only', () => {
  assert.equal(formatHasBottomText('meme'), true)
  for (const id of ['reddit', 'twitch', 'speaker', 'split2', 'auto', 'nope', undefined]) assert.equal(formatHasBottomText(id), false, String(id))
  for (const f of ALL_FORMATS) assert.equal(f.hasBottomText, f.id === 'meme', `${f.id} registry flag agrees with the rule`)
})

// R153: a clip with a source_crop is cropped to the box's shape in the preview (cover), never squashed into it.
import { sourceCropVideoStyle } from '../sourceCrop.js'
test('sourceCropVideoStyle covers the box instead of stretching the crop into it', () => {
  const clip = { source_w: 1920, source_h: 1080, source_crop: { x: 0, y: 0, w: 1920, h: 1080 } }
  // A 16:9 picture in a 9:16 box: scale by the HEIGHT (box 1080 x 1920 -> 1.7778 per file px), the sides are cropped.
  const style = sourceCropVideoStyle(clip, 1080, 1920)
  const pct = value => parseFloat(value)
  const w = pct(style.width) / 100 * 1080, h = pct(style.height) / 100 * 1920
  assert.ok(Math.abs(w / h - 1920 / 1080) < 1e-6, 'the picture keeps its own shape (no squash)')
  assert.ok(Math.abs(h - 1920) < 1e-6, 'its height fills the box')
  assert.ok(Math.abs(pct(style.left) / 100 * 1080 + (w - 1080) / 2) < 1e-6, 'centred')
  // The crop box off to the side of a bigger file: its centre lands on the box's centre.
  const off = { source_w: 2000, source_h: 1000, source_crop: { x: 1000, y: 0, w: 1000, h: 1000 } }
  const s2 = sourceCropVideoStyle(off, 500, 500)
  assert.ok(Math.abs(pct(s2.width) - 200) < 1e-6 && Math.abs(pct(s2.left) + 100) < 1e-6)
  // No size given: the old fill behaviour (box already has the crop's shape).
  assert.equal(sourceCropVideoStyle(off).width, '200%')
  assert.equal(sourceCropVideoStyle({ source_w: 10, source_h: 10 }, 1, 1), null)
})

// R153: follow people (Meme / Reddit boxes).
import { followAspect, followGeometry, followLeft, followPayload, followSettings, followVideoStyle } from '../followPeople.js'
test('follow people: when it applies, the box style and the export field', () => {
  const track = { found: true, keyframes: [{ t: 0, cx: 0.3, snap: 1 }, { t: 4, cx: 0.7, snap: 0 }] }
  const set = followSettings(track)
  assert.ok(set && set.kf.length === 2)
  assert.equal(followSettings({ found: false, keyframes: track.keyframes }), null)
  assert.equal(followSettings({ found: true, keyframes: [{ t: 0, cx: 0.5 }] }), null)
  // A 16:9 source in a 9:16 box has sideways slack; a 9:16 source in the same box has none.
  assert.ok(followGeometry(1920, 1080, 324, 576))
  assert.equal(followGeometry(720, 1280, 324, 576), null)
  assert.equal(followGeometry(1080, 1920, 324, 324), null, 'a tall source in a square box is cut top and bottom, nothing to follow')
  assert.equal(followAspect(324, 576), 0.55)
  // The video is as wide as the whole source scaled so the slice fills the box; left follows the track.
  const style = followVideoStyle(set, 1920, 1080, 324, 576, 0)
  const g = followGeometry(1920, 1080, 324, 576)
  assert.ok(Math.abs(parseFloat(style.width) - (1920 / g.w) * 100) < 1e-6)
  assert.ok(Math.abs(parseFloat(style.height) - (1080 / g.h) * 100) < 1e-6)
  assert.ok(parseFloat(followLeft(set, 1920, 1080, 324, 576, 4)) < parseFloat(followLeft(set, 1920, 1080, 324, 576, 0)), 'moving right shows a later part of the picture')
  const args = { on: true, settings: set, srcW: 1920, srcH: 1080, boxW: 324, boxH: 576, hasSourceCrop: false }
  assert.deepEqual(followPayload(args), { kf: set.kf })
  assert.equal(followPayload({ ...args, on: false }), null)
  assert.equal(followPayload({ ...args, hasSourceCrop: true }), null, 'a clip with file borders to crop off keeps the plain crop')
  assert.equal(followPayload({ ...args, boxW: 576, boxH: 324 }), null)
})

// R157: Auto framing is not offered any more; old clips still resolve to a concrete layout.
import { SELECTABLE_FORMATS } from '../formats.js'
test('Auto framing is no longer selectable, but an old Auto clip still resolves', () => {
  assert.deepEqual(SELECTABLE_FORMATS.map(f => f.id), ['meme', 'reddit', 'twitch', 'speaker', 'split2'])
  assert.equal(clipFormatAuto({ format: 'auto' }, { format: 'auto', auto_format: 'split2' }), 'split2')
  assert.equal(clipFormatAuto({ format: 'auto' }, { format: 'auto' }), 'speaker')
})

// R158: Speaker follow zoom and up / down pan: frontend and export maths agree, defaults leave the settings (and cache keys) unchanged.
import { speakerCropY } from '../speakerLayout.js'
test('speaker layout: zoom and pan', () => {
  const backend = createRequire(import.meta.url)('../../backend/speaker_layout.js')
  assert.deepEqual(sanitizeSpeaker({ follow: 'lock', lockX: 0.5, zoom: 1, panY: 0 }), { follow: 'lock', lockX: 0.5 }, 'defaults add nothing')
  const z = { follow: 'lock', lockX: 0.4, zoom: 2, panY: -0.5 }
  assert.deepEqual(sanitizeSpeaker(z), backend.sanitize(z))
  assert.equal(sanitizeSpeaker({ zoom: 9, panY: 9 }).zoom, 3); assert.equal(sanitizeSpeaker({ zoom: 9, panY: 9 }).panY, 1)
  for (const [w, h] of [[1920, 1080], [720, 1280], [1000, 2400]]) {
    for (const zoom of [1, 1.5, 2, 3]) {
      const g = speakerGeometry(w, h, 9 / 16, zoom)
      const bg = backend.geometry(w, h, 9 / 16, zoom)
      assert.deepEqual([g.w, g.h, g.axis, g.max, g.maxX, g.maxY], [bg.w, bg.h, bg.axis, bg.max, bg.maxX, bg.maxY])
      for (const pan of [-1, 0, 0.3, 1]) assert.equal(speakerCropY(g, pan), backend.cropY(bg, pan))
      assert.equal(spX({ ...z, zoom }, w, h, 1), backend.xAt({ ...z, zoom }, w, h, 1))
    }
  }
  const g2 = speakerGeometry(1920, 1080, 9 / 16, 2)
  assert.deepEqual([g2.w, g2.h], [302, 540])
  const st = speakerStage({ follow: 'lock', lockX: 0.5, zoom: 2 }, 1920, 1080, 405, 0)
  assert.ok(st.mediaW > 405 * 6 && st.offY > 0, 'zoomed in the picture is much bigger than the stage and can sit lower')
  // the export graph crops the zoomed window
  assert.match(backend.buildGraph({ settings: { follow: 'lock', lockX: 0.5, zoom: 2, panY: 0 }, srcW: 1920, srcH: 1080 }), /crop=302:540:x='\d+':y=270/)
})

// R159: the Podcast split's per-person tracks: frontend and export maths agree; the engine's tracks become the settings.
import { splitOffsetAt } from '../splitLayout.js'
test('split layout: per-person tracks equal the backend, and the track becomes settings', () => {
  const backend = createRequire(import.meta.url)('../../backend/split_layout.js')
  const raw = { a: [0.05, 0.2, 0.2, 0.4], b: [0.7, 0.2, 0.2, 0.4], ta: [[0, 0, 0, 1], [2, 0, 0, 0], [4, 0.2, 0.1, 0]], tb: [[0, 0, 0, 1], [3, -0.1, 0, 0]], fence: 0.5 }
  assert.deepEqual(sanitizeSplit(raw), backend.sanitize(raw))
  assert.deepEqual(Object.keys(sanitizeSplit({ a: null })).sort(), ['a', 'b', 'swap'])
  for (const [w, h] of [[1920, 1080], [1280, 720]]) {
    for (const t of [0, 1, 2.5, 3.9, 5, 9]) {
      const strip = g => ({ ...g, top: (({ ex, ey, ...rest }) => rest)(g.top), bottom: (({ ex, ey, ...rest }) => rest)(g.bottom) })   // (the export also carries its ffmpeg expressions)
      assert.deepEqual(splitGeometry(raw, w, h, t), strip(backend.geometry(raw, w, h, t)))
      assert.deepEqual(splitOffsetAt(raw.ta, t).map(v => Math.round(v * 1e6)), backend.offsetAt(raw.ta, t).map(v => Math.round(v * 1e6)))
    }
  }
  const pair = { a: [0.25, 0.4, 0.12, 0.2], b: [0.75, 0.4, 0.12, 0.2] }
  const track = { pair, pair_tracks: { a: [{ t: 0, dx: 0, dy: 0, snap: true }, { t: 3, dx: 0.1, dy: 0, snap: false }], b: [{ t: 0, dx: 0, dy: 0, snap: true }] } }
  const withTracks = splitSettings({}, track, 1920, 1080)
  assert.equal(withTracks.ta.length, 2); assert.equal(withTracks.tb, undefined, 'a person who does not move has no track'); assert.equal(withTracks.fence, 0.5)
  assert.equal(splitSettings({ still: true }, track, 1920, 1080).ta, undefined, 'switched off')
  assert.equal(splitSettings({}, { pair }, 1920, 1080).ta, undefined, 'an older track without per-person data')
})

// ── R160: Twitch layouts and the Podcast split in every output size: the editor's numbers equal the export's ──
import { VARIANTS as TWITCH_VARIANTS, defaultVariant, isPipVariant, twitchTextCenter, twitchPanels } from '../twitchLayout.js'
import { CANVASES } from '../canvas.js'
import { splitPanelAspects, splitPanelRects } from '../splitLayout.js'

test('R160 twitch: every layout in every output size equals the backend export geometry', () => {
  const backend = createRequire(import.meta.url)('../../backend/twitch_layout.js')
  assert.deepEqual(TWITCH_VARIANTS, backend.VARIANTS)
  for (const canvas of Object.keys(CANVASES)) for (const variant of TWITCH_VARIANTS) for (const [w, h] of [[1920, 1080], [1280, 720], [1080, 1920]]) {
    for (const extra of [{}, { split: 0.3, pip: [0.2, 0.2] }, { split: 0.6, pip: [1, 1], focusX: 0.2, gameZoom: 2 }]) {
      const settings = { camBox: [0.7, 0.05, 0.28, 0.3], focusX: 0.4, variant, ...extra }
      assert.deepEqual(twitchGeometry(settings, w, h, canvas), backend.geometry(settings, w, h, canvas), `${variant} ${canvas} ${w}x${h}`)
      assert.deepEqual(sanitizeTwitch(settings), backend.sanitize(settings))
    }
  }
})

test('R160 twitch: the stage keeps panels inside the frame, a pip floats over full-frame gameplay, side by side tiles the width', () => {
  for (const canvas of Object.keys(CANVASES)) {
    const k = 405 / CANVASES[canvas].w
    const stageH = 405 * (CANVASES[canvas].h / CANVASES[canvas].w)
    for (const variant of TWITCH_VARIANTS) {
      const st = twitchStage({ camBox: [0.7, 0.05, 0.28, 0.3], variant }, 1920, 1080, k, canvas)
      for (const r of [st.camPanel, st.gamePanel]) assert.ok(r.left >= -0.01 && r.top >= -0.01 && r.left + r.w <= 405.01 && r.top + r.h <= stageH + 0.01, `${variant} ${canvas}`)
      // both pictures cover their panels
      assert.ok(st.camMedia.w >= st.camPanel.w - 0.01 && st.camMedia.h >= st.camPanel.h - 0.01)
      if (isPipVariant(variant)) {
        assert.ok(Math.abs(st.gamePanel.w - 405) < 0.01 && Math.abs(st.gamePanel.h - stageH) < 0.01)
        assert.ok(st.camPanel.radius > 0)
      } else if (variant === 'side') {
        assert.ok(Math.abs(st.camPanel.w + st.gamePanel.w - 405) < 0.01 && Math.abs(st.camPanel.h - stageH) < 0.01)
      } else {
        assert.ok(Math.abs(st.camPanel.h + st.gamePanel.h - stageH) < 0.01)
      }
    }
  }
})

test('R160 twitch: the facecam box takes the shape of its panel in every layout', () => {
  for (const canvas of ['9:16', '1:1', '16:9']) for (const variant of TWITCH_VARIANTS) {
    const box = camBoxForSize(0.3, 0.42, 1920, 1080, [0.7, 0.05, 0.28, 0.3], variant, canvas)
    const panel = twitchPanels(variant, CANVASES[canvas].w, CANVASES[canvas].h, 0.42).camPanel
    const boxAspect = (box[2] * 1920) / (box[3] * 1080)
    assert.ok(Math.abs(boxAspect - panel.w / panel.h) < 0.06, `${variant} ${canvas} ${boxAspect} vs ${panel.w / panel.h}`)
  }
})

test('R160 twitch: wide frames start side by side, text sits at the top except in the stack', () => {
  assert.equal(defaultVariant('16:9'), 'side')
  for (const id of ['9:16', '4:5', '3:4', '1:1']) assert.equal(defaultVariant(id), 'stack')
  assert.equal(twitchTextCenter('stack'), 0.45)
  for (const v of ['side', 'circle', 'rounded']) assert.ok(twitchTextCenter(v) < 0.3)
})

test('R160 split: the editor numbers equal the export in every output size, wide frames put the panels side by side', () => {
  const backend = createRequire(import.meta.url)('../../backend/split_layout.js')
  for (const canvas of Object.keys(CANVASES)) for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
    const raw = { a: [0.05, 0.28, 0.35, 0.5], b: [0.6, 0.28, 0.3, 0.5] }
    assert.deepEqual(splitGeometry(raw, w, h, 0, canvas), backend.geometry(raw, w, h, 0, canvas), `${canvas} ${w}x${h}`)
    const empty = {}
    assert.deepEqual(splitGeometry(empty, w, h, 0, canvas), backend.geometry(empty, w, h, 0, canvas), `default boxes ${canvas}`)
    const rects = splitPanelRects(CANVASES[canvas].w, CANVASES[canvas].h)
    assert.deepEqual(rects, backend.panelRects(CANVASES[canvas].w, CANVASES[canvas].h))
    assert.equal(rects.orient, CANVASES[canvas].w > CANVASES[canvas].h ? 'h' : 'v')
  }
  assert.ok(splitPanelAspects('16:9').a < 1.2 && splitPanelAspects('9:16').a > 1.1)
  const st = splitStage({}, 1920, 1080, 405 / 1920, 0, '16:9')
  assert.ok(Math.abs(st.topPanel.w + st.botPanel.w - 405) < 0.01 && Math.abs(st.botPanel.left - st.topPanel.w) < 0.01)
})

test('R160 split: boxes made from a face pair take the panel shape of the output size', () => {
  const pair = { a: [0.28, 0.45, 0.1, 0.2], b: [0.72, 0.45, 0.1, 0.2] }
  for (const canvas of ['9:16', '1:1', '16:9']) {
    const { a } = splitBoxesFromPair(pair, 1920, 1080, 3, canvas)
    const aspect = splitPanelAspects(canvas).a
    assert.ok(Math.abs((a[2] * 1920) / (a[3] * 1080) - aspect) < 0.05, canvas)
  }
})

// ── R162: Speaker follow and the Podcast split work on the smart-cropped picture ──
import { cropTag, expandBoxForCrop, layoutSize } from '../sourceCrop.js'

test('R162 smart crop: layout size, tags and the card video box for a cropped clip', () => {
  const clip = { source_w: 720, source_h: 1280, source_crop: { x: 0, y: 438, w: 720, h: 404 } }
  assert.deepEqual(layoutSize(clip, true, 720, 1280), { w: 720, h: 404 }, 'Speaker / split work on the crop')
  assert.deepEqual(layoutSize(clip, false, 720, 1280), { w: 720, h: 1280 }, 'other layouts keep the file')
  assert.deepEqual(layoutSize({ source_w: 720, source_h: 1280 }, true, 720, 1280), { w: 720, h: 1280 }, 'no crop, no change')
  assert.equal(cropTag(clip), '0.438.720.404'); assert.equal(cropTag({}), '')
  // a media box with the crop's shape grows to the whole file: the picture inside it is the crop
  const box = { l: 0, t: 0, w: 405, h: 720, mediaW: 405 * (720 / 404) * (404 / 720) * 1, mediaH: 405 * 404 / 720, insetL: 0, insetT: 0 }
  const grown = expandBoxForCrop({ ...box, mediaW: 405, mediaH: 404 * 405 / 720 }, clip)
  assert.ok(Math.abs(grown.mediaW - 405) < 0.01, 'the crop spans the whole width, so the file is as wide as the crop')
  assert.ok(Math.abs(grown.mediaH - 1280 * 405 / 720) < 0.01)
  assert.ok(Math.abs(grown.insetT - 438 * 405 / 720) < 0.01, 'and the crop starts 438 file rows down')
  assert.equal(expandBoxForCrop(box, {}), box)
  // the no-size video style puts the crop box exactly on the media box
  const style = sourceCropVideoStyle(clip)
  assert.equal(style.width, '100%'); assert.ok(Math.abs(parseFloat(style.height) - (1280 / 404) * 100) < 0.01); assert.ok(Math.abs(parseFloat(style.top) - (-438 / 404) * 100) < 0.01)
})

// ── R163: the Twitch gameplay window follows the action: the editor's numbers equal the export's ──
import { cleanGameTrack, gameTrackFromEngine } from '../twitchLayout.js'

test('R163 twitch: the action track is cleaned like the backend, and its geometry matches at every moment', () => {
  const backend = createRequire(import.meta.url)('../../backend/twitch_layout.js')
  const gt = [[0, 0.15, 0.4, 0], [1, 0.15, 0.4, 0], [2, 0.85, 0.7, 1], [4, 0.85, 0.7, 0], [9, 5, -2, 0]]
  assert.deepEqual(cleanGameTrack(gt), backend.sanitize({ gt }).gt)
  assert.equal(cleanGameTrack([[0, 0.5, 0.5], [3, 0.5, 0.5]]), null)
  assert.deepEqual(sanitizeTwitch({ gt, gameFollow: false }), backend.sanitize({ gt, gameFollow: false }))
  for (const canvas of ['9:16', '16:9', '1:1']) for (const variant of ['stack', 'side', 'circle']) for (const extra of [{}, { gameZoom: 2 }]) {
    const settings = { camBox: [0.7, 0.05, 0.28, 0.3], gt, variant, ...extra }
    for (const t of [0, 0.5, 1.5, 3, 12]) {
      const mine = twitchGeometry(settings, 1920, 1080, canvas, t)
      const theirs = backend.geometry(settings, 1920, 1080, canvas, t)
      const { ex, ey, ...game } = theirs.game
      assert.deepEqual(mine.game, game, `${variant} ${canvas} t=${t}`)
      assert.deepEqual({ ...mine, game: undefined }, { ...theirs, game: undefined })
    }
  }
})

test('R163 twitch: the stage window moves with the track and the engine answer is converted', () => {
  const gt = [[0, 0.15, 0.5, 0], [1, 0.15, 0.5, 0], [2, 0.85, 0.5, 0], [4, 0.85, 0.5, 0]]
  const k = 405 / 1080
  const a = twitchStage({ gt }, 1920, 1080, k, '9:16', 0)
  const b = twitchStage({ gt }, 1920, 1080, k, '9:16', 3)
  assert.ok(b.gameMedia.offX > a.gameMedia.offX + 50, 'later the window is further right')
  assert.deepEqual(twitchStage({}, 1920, 1080, k, '9:16', 3).gameMedia, twitchStage({}, 1920, 1080, k, '9:16', 0).gameMedia, 'no track, no movement')
  assert.equal(gameTrackFromEngine(null), null)
  assert.equal(gameTrackFromEngine({ found: false, keyframes: [] }), null)
  assert.deepEqual(gameTrackFromEngine({ found: true, keyframes: [{ t: 0, fx: 0.2, fy: 0.5, snap: false }, { t: 2, fx: 0.8, fy: 0.5, snap: true }] }), [[0, 0.2, 0.5, 0], [2, 0.8, 0.5, 1]])
})

// ── R164: the Blur video moves on its own; Podcast split panels are dragged ──
import { blurShiftX, blurShiftY } from '../blurShift.js'
import { dragDuoPanel, panelRects as duoPanelRects } from '../camAreaMath.js'

test('R164 Blur: the video shift defaults to nothing and is clamped so the video stays on screen', () => {
  assert.equal(blurShiftX({}, 300, 405), 0); assert.equal(blurShiftX(undefined, 300, 405), 0)
  assert.equal(blurShiftY({}, 200, 250, 720), 0)
  // sideways: a 300 px wide video starts centred (52 px from the left); at least 30 px must stay on screen
  assert.equal(blurShiftX({ vx: 40 }, 300, 405), 40)
  const far = blurShiftX({ vx: 9999 }, 300, 405); const farLeft = blurShiftX({ vx: -9999 }, 300, 405)
  assert.ok(52.5 + far <= 405 - 30 + 0.5 && 52.5 + far >= 405 - 30 - 1, 'pushed right, the video stops with 30 px of it still showing')
  assert.ok(52.5 + farLeft + 300 >= 30 - 1 && 52.5 + farLeft + 300 <= 31, 'the left end stops with 30 px still showing')
  // up / down: relative to where the stack put the video
  const videoY = 250                                     // where the stack put the video
  const down = blurShiftY({ vy: 9999 }, 200, videoY, 720)
  assert.ok(videoY + down <= 720 - 30 && videoY + down >= 720 - 30 - 1)
  const up = blurShiftY({ vy: -9999 }, 200, videoY, 720)
  assert.ok(videoY + up + 200 >= 30 - 1 && videoY + up + 200 <= 31)
  assert.equal(blurShiftY({ vy: -25 }, 200, videoY, 720), -25)
})

test('R164 Podcast split: dragging a panel moves its box the other way, pins the other one, and stays inside the picture', () => {
  const start = { top: [0.1, 0.2, 0.3, 0.5], bottom: [0.6, 0.2, 0.3, 0.5] }
  const moved = dragDuoPanel(start, 'top', 0.05, -0.1)          // pointer right and up -> the box goes left and down
  assert.deepEqual(moved.bottom, start.bottom, 'the other panel is pinned where it was')
  assert.ok(Math.abs(moved.top[0] - 0.05) < 1e-9 && Math.abs(moved.top[1] - 0.3) < 1e-9)
  assert.deepEqual(moved.top.slice(2), [0.3, 0.5], 'size unchanged')
  const edge = dragDuoPanel(start, 'bottom', -5, 5)
  assert.ok(edge.bottom[0] <= 1 - edge.bottom[2] + 1e-9 && edge.bottom[1] >= 0 && edge.bottom[1] <= 1 - edge.bottom[3] + 1e-9, 'never leaves the picture')
  // the boxes the editor starts from come out of the geometry in both layouts
  for (const canvas of ['9:16', '16:9']) {
    const rects = duoPanelRects({ a: [0.05, 0.28, 0.35, 0.5], b: [0.6, 0.28, 0.3, 0.5] }, 1920, 1080, canvas)
    for (const box of [rects.top, rects.bottom]) assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 1.0001 && box.y + box.h <= 1.0001, canvas)
  }
})

test('R164 twitch: a hand-placed gameplay window (gameManual) matches the backend, and the picker drags set it', async () => {
  const backend = createRequire(import.meta.url)('../../backend/twitch_layout.js')
  const { moveGame, resizeGame } = await import('../camAreaMath.js')
  for (const settings of [{ camBox: [0.7, 0.04, 0.27, 0.29], focusX: 0.9 }, { camBox: [0.7, 0.04, 0.27, 0.29], focusX: 0.9, gameManual: true }]) {
    for (const canvas of ['9:16', '16:9']) {
      assert.deepEqual(twitchGeometry(settings, 1280, 720, canvas), backend.geometry(settings, 1280, 720, canvas))
      assert.deepEqual(sanitizeTwitch(settings), backend.sanitize(settings))
    }
  }
  const plain = { camBox: [0.7, 0.04, 0.27, 0.29], split: 0.42, focusX: 0.5 }
  assert.equal(moveGame(plain, 0.1, 0, 1280, 720).gameManual, true)
  assert.equal(resizeGame(plain, 0.6, 0.6, 1280, 720).gameManual, true)
  assert.ok(twitchGeometry({ ...plain, focusX: 0.9, gameManual: true }, 1280, 720).game.x > twitchGeometry({ ...plain, focusX: 0.9 }, 1280, 720).game.x)
})


test('centre guides: a box snaps to the middle of the stage, each axis on its own (R168)', () => {
  const stage = { stageW: 405, stageH: 720 }
  // right on the middle after a drag of 3 px sideways: snaps sideways only
  const side = snapCentre({ cx: 202.5 + 3, cy: 500, ...stage })
  assert.deepEqual([side.v, side.h], [true, false])
  assert.ok(Math.abs(side.dx + 3) < 1e-9 && side.dy === 0)
  // both axes close: both snap, and the nudge lands the centre exactly in the middle
  const both = snapCentre({ cx: 202.5 - 5, cy: 360 + 7, ...stage })
  assert.deepEqual([both.v, both.h], [true, true])
  assert.ok(Math.abs(202.5 - 5 + both.dx - 202.5) < 1e-9 && Math.abs(360 + 7 + both.dy - 360) < 1e-9)
  // outside the range (and exactly at it) nothing snaps
  const far = snapCentre({ cx: 202.5 + SNAP_RANGE, cy: 360 - SNAP_RANGE - 1, ...stage })
  assert.deepEqual([far.v, far.h, far.dx, far.dy], [false, false, 0, 0])
  // a wider range (the subtitles work in screen pixels) and bad input
  assert.equal(snapCentre({ cx: 202.5 + 12, cy: 0, ...stage, threshold: 14 }).v, true)
  assert.deepEqual(snapCentre({ cx: NaN, cy: undefined, ...stage }), { dx: 0, dy: 0, v: false, h: false })
})


test('format defaults: the app and the server validate the same way; a change touches only its own format (R168)', () => {
  const backend = createRequire(import.meta.url)('../../backend/format_defaults.js')
  const messy = {
    meme: { text: { font: 'comic', size: 99, style: 'plain', align: 'left', color: '#ABCDEF' }, bg: { type: 'white', color: '#112233' }, canvas: '1:1' },
    reddit: { text: { size: '14' }, bg: { type: 'custom', color: 'blue' }, canvas: '16:9', subtitles: { template: 'classic-yellow', mode: 'words' } },
    twitch: { layout: 'circle', canvas: '4:5', zoom: 3 }, speaker: { zoom: 9 }, split2: { zoom: 0.1 }, other: { x: 1 },
  }
  assert.deepEqual(sanitizeFormatDefaults(messy), backend.sanitizeFormatDefaults(messy))
  assert.deepEqual(sanitizeFormatDefaults('not json'), backend.sanitizeFormatDefaults('not json'))
  assert.deepEqual(Object.keys(sanitizeFormatDefaults({})), FORMAT_IDS)
  const saved = patchFormat(patchFormat({}, 'meme', { text: { font: 'quicksand' } }), 'meme', { text: { size: 22 } })
  assert.deepEqual(saved.meme.text, { font: 'quicksand', size: 22 })                   // text fields merge
  assert.deepEqual(saved.twitch, {})                                                    // nothing leaks to another format
  assert.equal(patchFormat(saved, 'twitch', { layout: 'rounded' }).meme.text.size, 22)
  assert.equal(patchFormat(patchFormat({}, 'twitch', { layout: 'circle' }), 'twitch', { layout: null }).twitch.layout, undefined)   // null clears a field
  assert.deepEqual(resetFormat(saved, 'meme').meme, {})
  // what a format starts with: its saved values over the older global defaults over the built-ins
  const legacy = { textSize: 18, reddit: { textStyle: 'box', textAlign: 'left', textSize: 13, bgType: 'black', bgColor: '#000000' }, canvas: '4:5' }
  assert.equal(effectiveFor({}, 'meme', legacy).text.size, 18)
  assert.deepEqual([effectiveFor({}, 'reddit', legacy).text.style, effectiveFor({}, 'reddit', legacy).bg.type, effectiveFor({}, 'speaker', legacy).canvas], ['box', 'black', '4:5'])
  assert.equal(effectiveFor({ meme: { text: { size: 24 } } }, 'meme', legacy).text.size, 24)
  assert.equal(effectiveFor({ meme: { text: { size: 24 } } }, 'reddit', legacy).text.size, 13)
  assert.equal(effectiveFor({}, 'twitch', legacy).text.size, 22)
  assert.equal(effectiveFor({}, 'meme', legacy).canvas, undefined)                      // Meme is always 9:16
})


test('Twitch: the gameplay window never holds the camera, the camera panel never holds gameplay, and app == server (R170)', () => {
  const backend = createRequire(import.meta.url)('../../backend/twitch_layout.js')
  const boxes = [[0.7, 0.05, 0.28, 0.3], [0.02, 0.05, 0.25, 0.28], [0.72, 0.65, 0.26, 0.3], [0.03, 0.66, 0.26, 0.3], [0.35, 0.02, 0.3, 0.3], [0.5, 0.5, 0.45, 0.45], [0.6, 0.1, 0.38, 0.6]]
  const sizes = [[1280, 720], [1920, 1080], [854, 480]]
  for (const camBox of boxes) for (const [w, h] of sizes) for (const focusX of [0.1, 0.5, 0.9]) for (const variant of ['stack', 'side']) {
    const settings = { camBox, split: 0.42, focusX, variant: variant === 'stack' ? undefined : variant }
    const app = twitchGeometry(settings, w, h, variant === 'side' ? '16:9' : '9:16')
    const srv = backend.geometry(settings, w, h, variant === 'side' ? '16:9' : '9:16')
    assert.deepEqual(app.game, srv.game, JSON.stringify({ camBox, w, h, focusX, variant }))
    assert.deepEqual(app.cam, srv.cam)
    const cam = app.cam
    const g = app.game
    const overlap = g.x < cam.x + cam.w && g.x + g.w > cam.x && g.y < cam.y + cam.h && g.y + g.h > cam.y
    assert.equal(overlap, false, `camera inside the gameplay window: ${JSON.stringify({ camBox, w, h, focusX, variant, g, cam })}`)
    assert.ok(g.w >= 2 && g.h >= 2 && g.x >= 0 && g.y >= 0 && g.x + g.w <= w && g.y + g.h <= h, 'window inside the picture')
    assert.ok(cam.x >= 0 && cam.y >= 0 && cam.x + cam.w <= w && cam.y + cam.h <= h, 'camera crop inside the picture')
  }
})
