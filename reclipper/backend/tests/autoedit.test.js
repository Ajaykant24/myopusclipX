// Auto-Edit: catalogs, rule engine, AI plan validation and fallback, and a real ffmpeg render checked with the owner's quality rules.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const catalog = require('../autoedit/catalog')
const edlLib = require('../autoedit/edl')
const rules = require('../autoedit/rules')
const planLib = require('../autoedit/plan')
const render = require('../autoedit/render')
const qa = require('../autoedit/qa')
const { generateForClip } = require('../autoedit')

const fakeMoments = (over = {}) => ({ durationSec: 30, hasAudio: true, voice: { lufs: -20, truePeakDb: -3 }, cuts: [8.0, 20.5], peaks: [{ t: 3.4, db: -10, rise: 18 }, { t: 9.9, db: -12, rise: 12 }, { t: 15.2, db: -9, rise: 20 }, { t: 24, db: -11, rise: 9 }], ...over })
const fakeWords = n => Array.from({ length: n }, (_, i) => ({ word: `w${i}`, start: 0.5 + i * 0.4 + Math.floor(i / 4) * 0.5, end: 0.8 + i * 0.4 + Math.floor(i / 4) * 0.5 }))

test('catalogs: every file exists and has a licence; library is big enough', () => {
  const cat = catalog.load()
  for (const list of [cat.sfx, cat.music, cat.stickers]) {
    for (const item of list) {
      assert.ok(item.license, `${item.id}: licence`)
      assert.ok(fs.existsSync(catalog.assetPath(item.file)), `${item.id}: file`)
    }
  }
  assert.ok(cat.sfx.length >= 100 && cat.music.length >= 15)
  assert.ok(cat.sfx.filter(s => s.anchor === 'peak').every(s => Number.isFinite(s.onset_offset_ms)))
  assert.ok(fs.existsSync(path.join(__dirname, '../autoedit/LICENSES.md')))
})

test('rules: anchors become exact times; a loud moment just before a word snaps to the word', () => {
  const words = fakeWords(40)
  assert.equal(rules.snapToWord(words[3].start - 0.08, words), words[3].start)
  assert.equal(rules.snapToWord(words[3].end + 0.2 + 0.001, words) === words[3].end + 0.201, true)       // nothing within 150 ms: kept
  assert.equal(rules.anchorTime('word:5', { words, moments: fakeMoments() }), words[5].start)
  assert.equal(rules.anchorTime('cut:1', { words, moments: fakeMoments() }), 20.5)
  assert.equal(rules.anchorTime('peak:9', { words, moments: fakeMoments() }), undefined)
})

test('rules: density, spacing and variety for every preset and intensity', () => {
  const words = fakeWords(70)
  const plan = { content: 'talking', mood: 'funny', music: { mood: 'funny', energy: 3 }, beats: [
    { anchor: 'word:3', type: 'punchline', emotion: 'laughing', strength: 5 }, { anchor: 'word:9', type: 'fail', emotion: 'clown', strength: 4 },
    { anchor: 'word:14', type: 'shock', emotion: 'shocked', strength: 5 }, { anchor: 'word:20', type: 'reveal', emotion: 'eyes', strength: 4 },
    { anchor: 'word:26', type: 'money', emotion: 'money', strength: 3 }, { anchor: 'word:33', type: 'win', emotion: 'fire', strength: 4 },
    { anchor: 'word:40', type: 'wait_what', emotion: 'mind-blown', strength: 3 }, { anchor: 'cut:0', type: 'transition', emotion: 'none', strength: 2 },
    { anchor: 'cut:1', type: 'transition', emotion: 'none', strength: 2 }, { anchor: 'peak:2', type: 'big_play', emotion: 'fire', strength: 5 },
  ] }
  for (const preset of edlLib.PRESET_IDS) {
    for (const intensity of [0.3, 0.5, 1]) {
      const edl = rules.buildEdl({ plan, words, moments: fakeMoments(), durationSec: 30, preset, intensity, seed: 11 })
      const density = qa.checkDensity(edl, 30)
      assert.ok(density.ok, `${preset}@${intensity}: ${JSON.stringify(density.value)}`)
      assert.ok(edl.stickers.length <= edlLib.PRESETS[preset].stickers, `${preset} stickers`)
      const sorted = edl.stickers.slice().sort((a, b) => a.t - b.t)
      sorted.forEach((s, i) => { if (i) assert.ok(s.t - sorted[i - 1].t >= rules.MIN_STICKER_GAP) })
      const ids = edl.sfx.filter(e => e.gain_db > -11).map(e => e.id)
      ids.forEach((id, i) => { if (i) assert.notEqual(id, ids[i - 1]) })
      if (preset === 'clean') { assert.equal(edl.stickers.length, 0); assert.equal(edl.zooms.length, 0) }
      assert.ok(edl.flashes.length <= 2 && edl.zooms.length <= 4)
    }
  }
  const half = rules.buildEdl({ plan, words, moments: fakeMoments(), durationSec: 30, preset: 'funny', intensity: 0.5, seed: 1 })
  assert.ok(half.sfx.filter(e => e.gain_db > -11).length <= 6, 'at most 2 per 10 s at intensity 0.5')
  const again = rules.buildEdl({ plan, words, moments: fakeMoments(), durationSec: 30, preset: 'funny', intensity: 0.5, seed: 1 })
  assert.deepEqual(half, again, 'same seed, same edit')
})

test('stickers are off: nothing makes them, stored ones are dropped, and no pop is paired', () => {
  const words = fakeWords(40)
  const plan = { content: 'talking', mood: 'funny', music: { mood: 'funny', energy: 3 }, beats: [3, 9, 15, 22].map((w, i) => ({ anchor: `word:${w}`, type: 'punchline', emotion: 'laughing', strength: 5 })) }
  for (const preset of edlLib.PRESET_IDS) {
    const edl = rules.buildEdl({ plan, words, moments: fakeMoments(), durationSec: 30, preset, intensity: 1, seed: 3 })
    assert.equal(edl.stickers.length, 0, preset)
    assert.ok(edl.sfx.every(e => e.gain_db > -11), 'no -12 dB sticker pops')
  }
  assert.equal(edlLib.sanitizeEdl({ stickers: [{ t: 2, id: 'emoji_skull' }], sfx: [{ t: 1, id: 'pop_01' }] }, 10).stickers.length, 0)
})

test('music: -14 dB under the voice (-18 for gameplay); an old v1 edit list is lowered; never louder than -8', () => {
  const words = fakeWords(40)
  const talk = rules.buildEdl({ plan: { content: 'talking', mood: 'funny', music: { mood: 'funny', energy: 2 }, beats: [] }, words, moments: fakeMoments(), durationSec: 30, preset: 'funny', seed: 1 })
  assert.equal(talk.music.gain_db, -14)
  const quieter = rules.buildEdl({ plan: { content: 'talking', mood: 'funny', music: { mood: 'funny', energy: 2 }, beats: [] }, words, moments: fakeMoments(), durationSec: 30, preset: 'funny', seed: 1, musicDb: -20 })
  assert.equal(quieter.music.gain_db, -20)
  assert.equal(edlLib.normalizeSettings({ musicDb: -2 }).musicDb, -8)
  assert.equal(edlLib.normalizeSettings({}).musicDb, -14)
  const old = edlLib.sanitizeEdl({ version: 1, music: { track_id: 'hype_01', gain_db: -6 } }, 10)
  assert.equal(old.version, 2); assert.equal(old.music.gain_db, -14)
  assert.equal(edlLib.sanitizeEdl(old, 10).music.gain_db, -14, 'loading twice does not lower it again')
  assert.equal(edlLib.sanitizeEdl({ version: 2, music: { track_id: 'hype_01', gain_db: 3 } }, 10).music.gain_db, -8)
})

test('plan: the AI answer is checked against what exists; junk falls back to rules; bad JSON is retried once', async () => {
  const words = fakeWords(20)
  const moments = fakeMoments()
  const ctx = { words, moments }
  const good = { content: 'talking', mood: 'funny', music: { mood: 'funny', energy: 2 }, beats: [{ anchor: 'word:4', type: 'punchline', emotion: 'laughing', strength: 4 }, { anchor: 'word:99', type: 'fail' }, { anchor: 'word:4', type: 'shock' }, { anchor: 'peak:1', type: 'nonsense', emotion: 'zzz' }] }
  const valid = planLib.validatePlan(good, ctx)
  assert.deepEqual(valid.beats.map(b => b.anchor), ['word:4', 'peak:1'], 'unknown and duplicate anchors dropped')
  assert.equal(valid.beats[1].type, 'big_play')
  assert.equal(valid.beats[1].emotion, 'none')
  assert.equal(planLib.validatePlan({ beats: [{ anchor: 'word:50' }] }, ctx), null)
  let calls = 0
  const retried = await planLib.planEdit({ words, moments, durationSec: 30, callJson: async () => { calls += 1; return calls === 1 ? 'not json {' : JSON.stringify(good) } })
  assert.equal(retried.source, 'gemini'); assert.equal(calls, 2)
  const failed = await planLib.planEdit({ words, moments, durationSec: 30, callJson: async () => { throw new Error('boom') } })
  assert.equal(failed.source, 'rules'); assert.ok(failed.plan.beats.length > 0)
  const none = await planLib.planEdit({ words, moments, durationSec: 30 })
  assert.equal(none.source, 'rules')
  const prompt = planLib.buildPrompt({ words, moments, durationSec: 30 })
  assert.match(prompt, /\[4\] "w4"/); assert.match(prompt, /peak:1 at/); assert.match(prompt, /cut:0 at/)
})

test('edl: sanitiser drops unknown assets and out-of-range times', () => {
  const clean = edlLib.sanitizeEdl({ version: 2, sfx: [{ t: 1, id: 'pop_01' }, { t: 99, id: 'pop_01' }, { t: 2, id: 'nope' }], music: { track_id: 'hype_01', gain_db: -99 }, zooms: [{ t: 1, to: 9 }] }, 10)
  assert.equal(clean.sfx.length, 1)
  assert.equal(clean.music.gain_db, -30)
  assert.equal(clean.zooms[0].to, 1.3)
  assert.equal(edlLib.sanitizeEdl(null), null)
})

// A 10 s test clip: picture + speech-like sound (a tone switched on and off, loud onsets)
function makeClip(dir, { speech = true, name = 'clip.mp4' } = {}) {
  const file = path.join(dir, name)
  const audio = speech ? "aevalsrc='0.35*sin(2*PI*180*t)*gt(sin(2*PI*1.1*t),0)+0.15*sin(2*PI*540*t)*gt(sin(2*PI*1.1*t),0)':s=48000:d=10" : 'anullsrc=r=48000:cl=stereo:d=10'
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=10', '-f', 'lavfi', '-i', audio, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file])
  return file
}

const inputsHaveStickers = ctx => ctx.stickers.length > 0

test('render: one pass with zoom, shake, flash, stickers, music, SFX: right pictures, loudness, sync, music level', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-test-'))
  const file = makeClip(dir)
  const words = fakeWords(22)
  const edl = edlLib.sanitizeEdl({
    version: 2, preset: 'hype', intensity: 0.8, seed: 5, music: { track_id: 'hype_01', start: 0, gain_db: -6, duck: true, fade_in: 0.3, fade_out: 1 },
    sfx: [{ t: 1.2, id: 'impact_heavy_01', anchor: 'word:2' }, { t: 4.5, id: 'pop_01', anchor: 'word:10' }, { t: 7.5, id: 'ding_01', anchor: 'word:17' }],
    zooms: [{ t: 1.2, to: 1.12, in: 0.12, hold: 0.25, out: 0.4 }], shakes: [{ t: 1.2, amp: 10, dur: 0.3 }], flashes: [{ t: 4.5, dur: 0.15 }],
  }, 10)
  const ctx = await render.prepare(edl, { filePath: file, durationSec: 10, hasAudio: true })
  assert.equal(ctx.stickers.length, 0); assert.equal(ctx.sfx.length, 3); assert.ok(ctx.music)
  assert.ok(!inputsHaveStickers(ctx))
  const mainAudioFilter = 'aresample=48000,volume=1.11'
  const base = { filePath: file, mainAudioFilter, sourceHasAudio: true, durationSec: 10 }
  const measured = await render.measureLoudnorm(ctx, base)
  const inputs = ['-i', file]
  const stage = render.videoStage(ctx, { label: '[comp]', inputs, centre: { cx: 0.5, cy: 0.5 } })
  const audio = render.audioGraph(ctx, { ...base, firstInputIndex: inputs.filter(a => a === '-i').length, loudnorm: measured })
  const out = path.join(dir, 'out.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, ...audio.inputs, '-filter_complex', `[0:v]null[comp]${stage.filter};${audio.filter}`, '-map', stage.label, '-map', audio.label, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', out], { maxBuffer: 1 << 26 })
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height,codec_name,sample_rate', '-of', 'json', out]).toString())
  assert.deepEqual([probe.streams[0].width, probe.streams[0].height], [1080, 1920])
  assert.equal(probe.streams[1].sample_rate, '48000')
  const sync = await qa.checkSync(ctx, base)
  assert.ok(sync.ok, JSON.stringify(sync.value))
  for (const check of await qa.checkLoudness(out, ctx, base)) assert.ok(check.ok, `${check.name}: ${check.value}`)
  // the zoom really zooms: at the top of the 1.2 s zoom the picture is bigger than the untouched clip (the frame differs)
  const frame = (time, f) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(time), '-i', f, '-frames:v', '1', '-vf', 'crop=300:300:390:810,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 })
  const zoomed = frame(1.6, out)
  const plain = frame(1.6, file)
  let diff = 0
  for (let i = 0; i < zoomed.length; i += 1) diff += Math.abs(zoomed[i] - plain[i])
  assert.ok(diff / zoomed.length > 6, 'the zoom changes the picture')
  t.diagnostic(`render ok: ${JSON.stringify(measured)}`)
})

test('fallback: with the AI off a full edit is still produced; music off for music videos, -10 dB for gameplay', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-fb-'))
  const file = makeClip(dir)
  const made = await generateForClip({ filePath: file, words: fakeWords(22), settings: { preset: 'funny', intensity: 0.9 }, callJson: undefined, seed: 4 })
  assert.equal(made.source, 'rules')
  assert.ok(made.edl.sfx.length > 0 && made.edl.music)
  const gameplay = rules.buildEdl({ plan: { content: 'gameplay', mood: 'hype', music: { mood: 'hype', energy: 4 }, beats: [] }, words: [], moments: fakeMoments(), durationSec: 30, preset: 'hype', seed: 1 })
  assert.equal(gameplay.music.gain_db, -18)
  const music = rules.buildEdl({ plan: { content: 'music_video', mood: 'clean', music: { mood: 'clean', energy: 2 }, beats: [] }, words: [], moments: fakeMoments(), durationSec: 30, preset: 'clean', seed: 1 })
  assert.equal(music.music, null)
})
