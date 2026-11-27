// R157: Meme is always a full 9:16 picture, every other format may choose its output size, Auto framing is gone (old clips are migrated).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'r157-test-'))
const map = require('../clipper_map')
const main = require('../main')
const { initialEditorPayload } = require('../repurpose_v2_router')

test('Clipper settings: only Meme is always 9:16, every other format keeps the chosen size (R160: Twitch and split too), Auto becomes Speaker follow', () => {
  const n = raw => map.normaliseSettings(raw)
  assert.equal(n({ format: 'meme', canvas: '1:1' }).canvas, '9:16')
  assert.equal(n({ format: 'twitch', canvas: '16:9' }).canvas, '16:9')
  assert.equal(n({ format: 'split2', canvas: '4:5' }).canvas, '4:5')
  assert.equal(n({ format: 'twitch', twitchLayout: 'circle' }).twitchLayout, 'circle')
  assert.equal(n({ format: 'twitch', twitchLayout: 'nonsense' }).twitchLayout, '')
  assert.equal(n({ format: 'blur', canvas: '1:1' }).canvas, '1:1')
  assert.equal(n({ format: 'speaker', canvas: '16:9' }).canvas, '16:9')
  assert.equal(n({ format: 'auto', canvas: '4:5' }).format, 'speaker')
  assert.equal(n({ format: 'auto', canvas: '4:5' }).canvas, '4:5')
})

test('Create page payload: Meme never stores a size, Reddit / Speaker do, an old Auto request becomes Speaker follow', () => {
  const user = { settings: {} }
  assert.equal(initialEditorPayload(user, { canvas: '1:1' }).canvas, undefined, 'no format sent = Meme')
  assert.equal(initialEditorPayload(user, { format: 'meme', canvas: '4:5' }).canvas, undefined)
  assert.equal(initialEditorPayload(user, { format: 'reddit', canvas: '4:5' }).canvas, '4:5')
  assert.equal(initialEditorPayload(user, { format: 'speaker', canvas: '16:9' }).canvas, '16:9')
  assert.equal(initialEditorPayload(user, { format: 'split2', canvas: '16:9' }).canvas, '16:9', 'the Podcast split takes any size (R160)')
  const old = initialEditorPayload(user, { format: 'auto', canvas: '1:1' })
  assert.equal(old.format, 'speaker'); assert.equal(old.canvas, '1:1')
})

test('migrateAutoClips: Auto clips become the layout they had resolved to; other clips are untouched', () => {
  const clip = (id, extra) => ({ clip_id: id, format: 'auto', editor_payload: { format: 'auto' }, ...extra })
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p', user_id: 'u', clips: [
    clip('plain'),
    clip('split', { auto_format: 'split2', split2: { zoom: 3, swap: false } }),
    clip('override', { auto_format: 'split2', editor_payload: { format: 'auto', autoFormat: 'speaker' } }),
    clip('clipper', { clipper: { format: 'auto', job: 'j' }, auto_format: 'speaker' }),
    { clip_id: 'meme', format: 'meme', editor_payload: { format: 'meme', canvas: '4:5' } },
  ] }])
  main.migrateAutoClips()
  const [plain, split, override, clipper, meme] = main.readJson(main.PROJECTS_FILE, [])[0].clips
  assert.equal(plain.format, 'speaker'); assert.equal(plain.editor_payload.format, 'speaker'); assert.ok(plain.editor_payload.speaker)
  assert.equal(split.format, 'split2'); assert.equal(split.editor_payload.format, 'split2'); assert.deepEqual(split.editor_payload.split2, { zoom: 3, swap: false })
  assert.equal(override.format, 'speaker'); assert.equal(override.editor_payload.autoFormat, undefined)
  assert.equal(clipper.clipper.format, 'speaker'); assert.ok(clipper.editor_payload.editedAt)
  assert.deepEqual(meme, { clip_id: 'meme', format: 'meme', editor_payload: { format: 'meme', canvas: '4:5' } }, 'a Meme clip keeps what it has, including an older size')
})

test('exit', () => { setTimeout(() => process.exit(0), 100).unref() })
