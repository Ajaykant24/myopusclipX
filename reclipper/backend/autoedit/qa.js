// Automatic quality checks for an Auto-Edit export (the owner's list): sync, loudness, music level, stickers vs faces / text / subtitles, density.
// Used by tests/autoedit.test.js and tools/make_samples.js. Everything is measured on real renders, not assumed.
const fs = require('fs')
const os = require('os')
const path = require('path')
const catalog = require('./catalog')
const render = require('./render')
const { run } = require('./moments')
const { soundStartTime, stickerBox, SAFE, MIN_SFX_GAP, MIN_STICKER_GAP } = require('./rules')
const { PRESETS } = require('./edl')

const SR = 48000

async function decodeMono(file) {
  const { stdout } = await new Promise((resolve, reject) => require('child_process').execFile('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve({ stdout: out }))))
  return new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
}

async function ebur(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'])
  const i = [...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()
  const p = [...stderr.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].pop()
  return { lufs: i ? Number(i[1]) : -70, truePeakDb: p ? Number(p[1]) : 0 }
}

// Renders one stem of the audio graph (voice / music / sfx) to a wav, through the SAME graph the export uses.
async function renderStem(ctx, { filePath, mainAudioFilter, sourceHasAudio, durationSec, stems, outFile, customCtx }) {
  const useCtx = customCtx || ctx
  const graph = render.audioGraph(useCtx, { mainAudioFilter, sourceHasAudio, durationSec, firstInputIndex: 1, loudnorm: 'none', stems })
  await run('ffmpeg', ['-v', 'error', '-y', '-i', filePath, ...graph.inputs, '-filter_complex', graph.filter, '-map', graph.label, '-ac', '2', '-ar', String(SR), outFile], 120000)
  return outFile
}

// 1. Sync: each peak-anchored sound effect, alone through the real graph, must hit within 40 ms of its moment.
async function checkSync(ctx, base) {
  const results = []
  for (const item of ctx.sfx.filter(x => x.sound.anchor === 'peak').slice(0, 8)) {
    const one = { ...ctx, sfx: [item], music: null }
    const out = path.join(os.tmpdir(), `qa_sync_${Math.random().toString(36).slice(2)}.wav`)
    await renderStem(ctx, { ...base, stems: { noVoice: true, noMusic: true }, outFile: out, customCtx: one })
    const x = await decodeMono(out)
    fs.unlinkSync(out)
    const k = Math.round(0.003 * SR)
    let best = 0
    let bestAt = 0
    let acc = 0
    const env = new Float32Array(x.length)
    for (let i = 0; i < x.length; i += 1) { acc += Math.abs(x[i]) - (i >= k ? Math.abs(x[i - k]) : 0); env[i] = acc / k }
    for (let i = 0; i < env.length; i += 1) if (env[i] > best) { best = env[i]; bestAt = i }
    const hitAt = bestAt / SR
    results.push({ id: item.entry.id, moment: item.entry.t, hitAt: Math.round(hitAt * 1000) / 1000, errorMs: Math.round(Math.abs(hitAt - item.entry.t) * 1000) })
  }
  return { name: 'sfx peaks land on their moment (±40 ms)', ok: results.every(r => r.errorMs <= 40), value: results, expected: '<= 40 ms' }
}

// 2. Loudness of the finished file, and the music level against the voice
async function checkLoudness(finalFile, ctx, base) {
  const final = await ebur(finalFile)
  const checks = [
    { name: 'final loudness -14 LUFS ±1', ok: Math.abs(final.lufs + 14) <= 1, value: final.lufs, expected: '-14 ±1' },
    { name: 'true peak <= -1 dBTP', ok: final.truePeakDb <= -0.9, value: final.truePeakDb, expected: '<= -1' },
  ]
  if (ctx.music && ctx.speech) {
    const dir = os.tmpdir()
    const tag = Math.random().toString(36).slice(2)
    const voiceOut = await renderStem(ctx, { ...base, stems: { noMusic: true, noSfx: true }, outFile: path.join(dir, `qa_v_${tag}.wav`) })
    const noDuck = { ...ctx, music: { ...ctx.music, entry: { ...ctx.music.entry, duck: false } } }
    const musicOut = await renderStem(ctx, { ...base, stems: { noVoice: true, noSfx: true }, outFile: path.join(dir, `qa_m_${tag}.wav`), customCtx: noDuck })
    const v = await ebur(voiceOut)
    const m = await ebur(musicOut)
    const duckedOut = ctx.music.entry.duck ? await renderStem(ctx, { ...base, stems: { noVoice: true, noSfx: true }, outFile: path.join(dir, `qa_d_${tag}.wav`) }) : null
    const d = duckedOut ? await ebur(duckedOut) : null
    fs.unlinkSync(voiceOut); fs.unlinkSync(musicOut); if (duckedOut) fs.unlinkSync(duckedOut)
    const diff = v.lufs - m.lufs
    const want = -ctx.music.entry.gain_db      // 14 dB under the voice by default (18 for gameplay)
    if (d) checks.push({ name: 'music ducked further while the voice speaks (>= 3 dB lower than its resting level)', ok: m.lufs - d.lufs >= 3, value: Math.round((m.lufs - d.lufs) * 10) / 10, expected: '>= 3' })
    checks.push({ name: `music ${want} dB below the voice (±1.5, before ducking)`, ok: Math.abs(diff - want) <= 1.5, value: Math.round(diff * 10) / 10, expected: `${want} ±1.5` })
  }
  return checks
}

// 3 + 4. Stickers: inside the safe area, never on the text / subtitles / a known face box; one at a time, 2.5 s apart
function checkStickers(edl, zones, faces = []) {
  const cat = catalog.load()
  const issues = []
  const sorted = edl.stickers.slice().sort((a, b) => a.t - b.t)
  sorted.forEach((s, i) => {
    const box = stickerBox(s, cat.stickerById.get(s.id))
    if (box.x0 < SAFE.x0 - 0.001 || box.x1 > SAFE.x1 + 0.001 || box.y0 < SAFE.y0 - 0.001 || box.y1 > SAFE.y1 + 0.001) issues.push(`${s.id}@${s.t}: outside the safe area`)
    for (const a of [...(zones?.avoid || []), ...faces]) {
      if (box.x0 < a.x1 && box.x1 > a.x0 && box.y0 < a.y1 && box.y1 > a.y0) issues.push(`${s.id}@${s.t}: overlaps a text / subtitle / face zone`)
    }
    if (i > 0 && s.t - sorted[i - 1].t < MIN_STICKER_GAP) issues.push(`${s.id}@${s.t}: closer than ${MIN_STICKER_GAP}s to the previous sticker`)
    if (i > 0 && s.t < sorted[i - 1].t + sorted[i - 1].dur) issues.push(`${s.id}@${s.t}: two stickers on screen at once`)
  })
  return { name: 'stickers: safe area, no text / subtitle / face overlap, one at a time', ok: issues.length === 0, value: issues, expected: 'none' }
}

function checkDensity(edl, durationSec) {
  const preset = PRESETS[edl.preset]
  const moments = [...new Set(edl.sfx.filter(e => e.gain_db > -11).map(e => Math.round(e.t * 100)))].sort((a, b) => a - b)
  const per10 = (moments.length / Math.max(1, durationSec)) * 10
  const allowed = 4 * edl.intensity * preset.sfxScale + 0.5
  let tooClose = 0
  for (let i = 1; i < moments.length; i += 1) if ((moments[i] - moments[i - 1]) / 100 < MIN_SFX_GAP) tooClose += 1
  return { name: 'sfx density and spacing', ok: per10 <= allowed + 1e-9 && tooClose === 0, value: { momentsPer10s: Math.round(per10 * 10) / 10, allowed: Math.round(allowed * 10) / 10, tooClose }, expected: 'within the preset' }
}

module.exports = { checkSync, checkLoudness, checkStickers, checkDensity, ebur, renderStem, decodeMono }
