// Run: npm test  (from backend/). Needs python3; the engine's tests run too (caption-kit/tests).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const kit = require('../caption_kit')
const { cleanWords, stripPunctuation } = require('../captions')

const KIT_DIR = path.join(__dirname, '..', 'caption-kit')
const ENV = { ...process.env, PYTHONPATH: path.join(KIT_DIR, 'vendor'), PYTHONDONTWRITEBYTECODE: '1' }

test('the kit\'s own Python tests pass', () => {
  const out = execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: KIT_DIR, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  assert.ok(out === '' || typeof out === 'string')
})

test('assFilter escapes like the engine\'s ffmpeg_filter (spaces, quotes, Windows drive letters)', () => {
  const samples = [
    ['/tmp/a b/captions.ass', '/srv/caption kit/fonts'],
    ["/tmp/it's here/c.ass", '/srv/fonts'],
    ['C:\\Users\\me\\My Clips\\c.ass', 'C:\\kit\\fonts'],
    ['D:/clips/with space/c.ass', 'D:/kit/fonts'],
  ]
  for (const [ass, fonts] of samples) {
    const py = execFileSync('python3', ['-c', 'import sys; from caption_engine import ffmpeg_filter; print(ffmpeg_filter(sys.argv[1], sys.argv[2]), end="")', ass, fonts], { cwd: KIT_DIR, env: ENV, encoding: 'utf8' })
    assert.equal(kit.assFilter(ass, fonts), py, `${ass}`)
  }
  assert.equal(kit.assFilter('C:\\Users\\me\\c.ass', 'C:\\kit\\fonts'), "ass='C\\:/Users/me/c.ass':fontsdir='C\\:/kit/fonts'")
})

test('cleanWords: no punctuation, case kept, sentence ends remembered', () => {
  assert.equal(stripPunctuation("Don't stop, now!"), "Don't stop now")
  const words = cleanWords([
    { word: 'Hello,', start: 0, end: 0.4 },
    { word: 'world.', start: 0.5, end: 0.9 },
    { word: 'Really?!', start: 1.0, end: 1.4 },
    { word: 'it', start: 1.5, end: 1.6, sentence_end: true },
    { word: '...', start: 1.7, end: 1.8 },
    { word: 'NASA', start: 2.0, end: 2.4 },
  ])
  assert.deepEqual(words.map(w => w.word), ['Hello', 'world', 'Really', 'it', 'NASA'])
  assert.deepEqual(words.map(w => Boolean(w.sentence_end)), [false, true, true, true, false])
})

test('normalizeKit maps old styles, drops unknown keys and bad values', async () => {
  const mapped = await kit.normalizeKit({ template: 'mc_aqua', mode: 'phrase', overrides: { y: 5, size: 0.1, color: '#ff00aa', evil: 'x', active: { color: '00ff00', box: { color: 'zzzzzz' } } } })
  assert.equal(mapped.template, 'vibrant-cyan')
  assert.equal(mapped.mode, 'line')
  assert.deepEqual(mapped.overrides, { y: 0.95, size: 0.1, color: 'FF00AA', active: { color: '00FF00' } })
  assert.deepEqual(await kit.normalizeKit(null), { template: 'karaoke-pop', mode: null, overrides: {} })
  assert.equal((await kit.normalizeKit({ template: 'nope' })).template, 'karaoke-pop')
})

test('normalizeKit keeps the sideways position x and clamps it', async () => {
  assert.deepEqual((await kit.normalizeKit({ template: 'karaoke-pop', overrides: { x: 0.3, y: 0.6 } })).overrides, { y: 0.6, x: 0.3 })
  assert.equal((await kit.normalizeKit({ template: 'karaoke-pop', overrides: { x: 9 } })).overrides.x, 0.95)
  assert.equal((await kit.normalizeKit({ template: 'karaoke-pop', overrides: { x: 'a' } })).overrides.x, undefined)
})

test('the page\'s catalog JSON is exactly the engine\'s catalog and the page maps old styles the same way', async () => {
  const engine = await kit.catalog()
  const page = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'captionTemplates.json'), 'utf8'))
  assert.equal(engine.length, 40)
  assert.deepEqual(page.templates.map(t => [t.id, t.name, t.description, t.mode]), engine.map(t => [t.id, t.name, t.description, t.mode]))
  for (const t of page.templates) assert.ok(fs.existsSync(path.join(__dirname, '..', '..', 'frontend', 'public', 'caption-previews', t.thumb)), t.thumb)
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'captionKit.js'), 'utf8')
  for (const [from, to] of Object.entries(kit.LEGACY_TEMPLATES)) assert.match(source, new RegExp(`${from}: '${to}'`))
})

test('a clip\'s subtitles build for every template and mode at 1080x1920', async () => {
  const words = JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'examples', 'sample-words.json'), 'utf8')).words
    .map(w => ({ word: stripPunctuation(w.text), start: w.start, end: w.end, ...(/[.?!]$/.test(w.text) ? { sentence_end: true } : {}) }))
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cktest-'))
  for (const t of await kit.catalog()) {
    for (const mode of kit.MODES) {
      const file = await kit.buildAssFile({ words, kit: { template: t.id, mode, overrides: {} }, width: 1080, height: 1920, dir })
      const ass = fs.readFileSync(file, 'utf8')
      assert.match(ass, /PlayResX: 1080/)
      assert.ok((ass.match(/Dialogue:/g) || []).length > 5, `${t.id} ${mode}`)
    }
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the slam and auto-emoji switches pass through, the emoji pictures are bundled, and the export filter lays them over the picture', async () => {
  const on = await kit.normalizeKit({ template: 'keyword-flash', overrides: { slam: true, emoji: { on: true }, bogus: 1 } })
  assert.deepEqual(on.overrides, { slam: { on: true }, emoji: { on: true } })
  assert.deepEqual((await kit.normalizeKit({ template: 'keyword-flash', overrides: { slam: false } })).overrides, {})
  const words = [{ word: 'I', start: 0, end: 0.2 }, { word: 'made', start: 0.2, end: 0.5 }, { word: '5000', start: 0.5, end: 1.0 }, { word: 'dollars', start: 1.0, end: 1.5 }, { word: 'with', start: 1.5, end: 1.7 }]
  assert.deepEqual(await kit.buildEmojiOverlays({ words, kit: { template: 'keyword-flash', overrides: {} }, width: 1080, height: 1920 }), [], 'off means no emoji')
  const overlays = await kit.buildEmojiOverlays({ words, kit: on, width: 1080, height: 1920 })
  assert.equal(overlays[0].file, 'dollar_banknote.png')
  assert.ok(fs.existsSync(kit.emojiPath(overlays[0].file)))
  const inputs = ['-i', 'clip.mp4']
  const stage = kit.emojiStage({ overlays, inputs, label: '[composite]' })
  assert.equal(inputs.filter(arg => arg === '-i').length, 2)
  assert.match(stage.filter, /overlay=x=540-w\/2/)
  assert.match(stage.filter, /enable='between\(t,1\.050/)
  assert.equal(stage.label, '[emo0]')
  const ass = fs.readFileSync(await kit.buildAssFile({ words, kit: on, width: 1080, height: 1920 }), 'utf8')
  assert.match(ass, /fscx160/)
})
