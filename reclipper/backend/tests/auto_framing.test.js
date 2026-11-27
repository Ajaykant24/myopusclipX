// R151: Auto framing: the first face track decides Speaker follow or Podcast split for an Auto clip, once.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-framing-'))
const main = require('../main')
const faceTrack = require('../facetrack')

test('decideAuto: two people for a good share of the clip -> split, otherwise speaker follow', () => {
  assert.equal(faceTrack.decideAuto({ pair: { share: 0.6 } }), 'split2')
  assert.equal(faceTrack.decideAuto({ pair: { share: 0.35 } }), 'split2')
  assert.equal(faceTrack.decideAuto({ pair: { share: 0.2 } }), 'speaker')
  assert.equal(faceTrack.decideAuto({ pair: null }), 'speaker')
  assert.equal(faceTrack.decideAuto(null), 'speaker')
})

test('an Auto clip keeps the layout its first track chose; other clips are left alone', () => {
  main.writeJson(main.PROJECTS_FILE, [{ project_id: 'p', user_id: 'u', clips: [
    { clip_id: 'a1', format: 'auto', editor_payload: { format: 'auto' } },
    { clip_id: 'c1', analysis_source: 'clipper', clipper: { format: 'auto' }, editor_payload: {} },
    { clip_id: 's1', format: 'speaker', editor_payload: { format: 'speaker' } },
  ] }])
  assert.equal(main.resolveAutoFormat('a1', 'split2'), 'split2')
  assert.equal(main.resolveAutoFormat('a1', 'speaker'), 'split2', 'decided once: a later track does not change it')
  assert.equal(main.resolveAutoFormat('c1', 'speaker'), 'speaker')
  assert.equal(main.resolveAutoFormat('s1', 'split2'), '', 'a Speaker clip is not an Auto clip')
  assert.equal(main.resolveAutoFormat('missing', 'split2'), '')
  const stored = main.readJson(main.PROJECTS_FILE, [])[0].clips
  assert.equal(stored[0].auto_format, 'split2')
  assert.equal(stored[2].auto_format, undefined)
})
