// Renders an Edit Decision List inside the export's ONE ffmpeg pass (main.js exportPreview calls these helpers):
//   videoStage(): zoom + shake -> white flashes -> animated stickers, chained onto the export's [composite] picture, BEFORE the text overlay and the
//                 subtitles (so text and captions never move or get covered by a zoom).
//   audioGraph(): the clip's voice + background music (sidechain-ducked under the voice) + sound effects -> -14 LUFS two-pass loudnorm.
// Levels come from the MEASURED voice (EBU R128), so the mix is right for loud and quiet clips alike.
const fs = require('fs')
const catalog = require('./catalog')
const { sanitizeEdl, hasEffects } = require('./edl')
const { soundStartTime, autoPlace, defaultZones, SAFE } = require('./rules')
const { voiceLoudness, run } = require('./moments')

const W = 1080
const H = 1920
const SR = 48000
const VOICE_VOLUME_DB = 0.9           // the export's default volume 1.11 raises the voice by about this much
const MUSIC_BELOW_VOICE_DB = 6        // the owner's rule: music 6 dB under the voice
const SFX_BELOW_VOICE_DB = 6          // ... and sound effects 6 dB under it on average
const SFX_PEAK_LIMIT = 0.7            // no sound effect peak above 0.7 x the voice's peak
const MAX_STICKER_INPUTS = 6
const TARGET_LUFS = -14
const TARGET_TP = -1.5                // aim a little under the -1 dBTP limit: the measured true peak lands at or below -1

const f3 = v => Number(v).toFixed(3)
const dbToLin = db => 10 ** (db / 20)

// ── preparation: which assets really exist, and how loud the voice is ──
// Where a sticker must NOT go, from this export's real layout (the editor's stage is 405 x 720): the text on screen, the subtitles' place,
// the facecam panel of the Twitch format. (A face is avoided where the format knows where it is: the facecam box.)
function zonesFromPayload(payload = {}) {
  const avoid = []
  const vt = payload.video_transform
  const tt = payload.text_transform
  const twitch = payload.format === 'twitch'
  const split = twitch ? Number(payload.twitch?.split) || 0.42 : 0
  if (twitch) avoid.push({ x0: 0, x1: 1, y0: 0, y1: Math.min(0.62, split + 0.02) })
  else if (!payload.text_hidden && tt && Number.isFinite(tt.y)) {
    const top = Math.max(0, tt.y / 720 - 0.01)
    const bottom = vt && Number.isFinite(vt.y) ? Math.max(top + 0.05, vt.y / 720 + 0.01) : top + 0.16
    avoid.push({ x0: Math.max(0, tt.x / 405 - 0.01), x1: Math.min(1, (tt.x + tt.w) / 405 + 0.01), y0: top, y1: bottom })
  } else avoid.push(defaultZones(payload.format || 'meme').avoid[0])
  if (payload.enable_captions !== false) {
    const y = Number(payload.caption_kit?.overrides?.y) || (twitch ? split : 0.7)
    avoid.push({ x0: 0.04, x1: 0.96, y0: Math.max(0, y - 0.08), y1: Math.min(1, y + 0.08) })
  }
  return { safe: SAFE, avoid }
}

async function prepare(rawEdl, { filePath, durationSec, hasAudio, zones }) {
  const edl = sanitizeEdl(rawEdl, durationSec)
  if (!edl || !hasEffects(edl)) return null
  if (zones) edl.stickers = autoPlace(edl.stickers, zones).filter(sticker => !sticker.skip)
  const cat = catalog.load()
  const sfx = edl.sfx.map(entry => ({ entry, sound: cat.sfxById.get(entry.id) })).filter(x => x.sound && fs.existsSync(catalog.assetPath(x.sound.file)))
  const stickers = edl.stickers.slice(0, MAX_STICKER_INPUTS).map(entry => ({ entry, asset: cat.stickerById.get(entry.id) }))
    .filter(x => x.asset && fs.existsSync(catalog.assetPath(x.asset.file)) && !/\.webm$/i.test(x.asset.file))
  const track = edl.music ? cat.musicById.get(edl.music.track_id) : null
  const music = track && fs.existsSync(catalog.assetPath(track.file)) ? { entry: edl.music, track } : null
  const voice = hasAudio ? await voiceLoudness(filePath).catch(() => ({ lufs: -70, truePeakDb: 0 })) : { lufs: -70, truePeakDb: 0 }
  const speech = hasAudio && voice.lufs > -50
  return { edl, sfx, stickers, music, voice, speech, durationSec }
}

// ── video ──
// Smooth in / hold / ease-out envelope (0..1) for one zoom starting at a
function zoomEnvelope(z) {
  const a = z.t
  const i = z.in
  const hold = z.hold
  const o = z.out
  return `(between(t,${f3(a)},${f3(a + i)})*(1-pow(1-(t-${f3(a)})/${f3(i)},3))+between(t,${f3(a + i)},${f3(a + i + hold)})+between(t,${f3(a + i + hold)},${f3(a + i + hold + o)})*(1-(t-${f3(a + i + hold)})/${f3(o)}))`
}

// `size` = the picture's real size: the output canvas is not always 1080x1920 (a 4:5, square or wide Reddit / Speaker clip), and zooming it
// back to 1080x1920 stretched the video and the text on it (R169).
function zoomShakeFilter(edl, { cx = 0.5, cy = 0.5 } = {}, size = { w: W, h: H }) {
  const W = size.w
  const H = size.h
  if (!edl.zooms.length && !edl.shakes.length) return ''
  // total scale: the zooms, plus a little extra room during a shake so it never shows the edge of the picture
  const parts = []
  for (const z of edl.zooms) parts.push(`${f3(z.to - 1)}*${zoomEnvelope(z)}`)
  for (const s of edl.shakes) parts.push(`${f3(Math.min(0.04, (s.amp * 2.4) / W))}*between(t,${f3(s.t)},${f3(s.t + s.dur)})`)
  const zExpr = `(1+${parts.join('+')})`
  const shakeX = edl.shakes.map(s => `${f3(s.amp)}*exp(-4*(t-${f3(s.t)})/${f3(s.dur)})*sin(2*PI*13*(t-${f3(s.t)}))*between(t,${f3(s.t)},${f3(s.t + s.dur)})`).join('+') || '0'
  const shakeY = edl.shakes.map(s => `${f3(s.amp * 0.7)}*exp(-4*(t-${f3(s.t)})/${f3(s.dur)})*sin(2*PI*17*(t-${f3(s.t)}))*between(t,${f3(s.t)},${f3(s.t + s.dur)})`).join('+') || '0'
  return `scale=w='trunc(${W}*${zExpr}/2)*2':h='trunc(${H}*${zExpr}/2)*2':eval=frame:flags=bilinear,`
    + `crop=${W}:${H}:x='${f3(cx)}*(iw-${W})+(${shakeX})':y='${f3(cy)}*(ih-${H})+(${shakeY})':exact=1`
}

// White flash: three quick boxes (60 % -> 35 % -> 15 %) over 0.15 s, which reads as an eased fade
function flashFilter(edl) {
  const boxes = []
  for (const f of edl.flashes) {
    const third = f.dur / 3
    ;[0.6, 0.35, 0.15].forEach((alpha, k) => boxes.push(`drawbox=x=0:y=0:w=iw:h=ih:color=white@${alpha}:t=fill:enable='between(t,${f3(f.t + k * third)},${f3(f.t + (k + 1) * third)})'`))
  }
  return boxes.join(',')
}

// Pop-in 0 -> 1.15 -> 1 (back ease, 0.25 s) with a -12deg -> -4deg tilt, a gentle float while it holds, pop-out to 0.8 + fade in the last 0.12 s
function stickerChain(index, st, inputIndex) {
  const { entry, asset } = st
  const c1 = 2.15
  const tau = 'min(1,t/0.25)'
  const back = `(1+${f3(c1 + 1)}*pow(${tau}-1,3)+${f3(c1)}*pow(${tau}-1,2))`
  const outStart = Math.max(0.3, entry.dur - 0.12)
  const scaleExpr = `max(0.02,${back}*(1-0.2*gt(t,${f3(outStart)})*(t-${f3(outStart)})/0.12))`
  const base = Math.round((W * entry.scale) / 2) * 2
  const rot = `-(12-8*min(1,t/0.25))*PI/180`
  const maxW = base * 1.17
  const maxH = maxW * (asset.height / asset.width)
  const box = Math.ceil(Math.hypot(maxW, maxH) / 2) * 2 + 4
  return `[${inputIndex}:v]format=rgba,scale=${base}:-2,fade=t=out:st=${f3(outStart)}:d=0.12:alpha=1,`
    + `scale=w='trunc(iw*${scaleExpr}/2)*2':h='trunc(ih*${scaleExpr}/2)*2':eval=frame,`
    // rotate fixes its output size once (at the start), so it is the size of the biggest the pop reaches (x1.17), turned
    + `rotate=a='${rot}':ow=${box}:oh=${box}:c=none,setpts=PTS+${f3(entry.t)}/TB[stk${index}]`
}

// Chains the video stages after `label` (the export's composite). `inputs` is the export's -i list: sticker pictures are appended to it.
// Returns { filter (starts with ';'), label } or null when there is nothing to draw.
function videoStage(ctx, { label, inputs, centre, size }) {
  const edl = ctx.edl
  const steps = []
  let current = label
  let n = 0
  const next = () => `[ae${n++}]`
  const zs = zoomShakeFilter(edl, centre, size && size.w > 0 && size.h > 0 ? size : undefined)
  if (zs) { const out = next(); steps.push(`${current}${zs}${out}`); current = out }
  const fl = flashFilter(edl)
  if (fl) { const out = next(); steps.push(`${current}${fl}${out}`); current = out }
  ctx.stickers.forEach((st, i) => {
    const inputIndex = inputs.filter(arg => arg === '-i').length
    inputs.push('-loop', '1', '-framerate', '30', '-t', f3(st.entry.dur + 0.2), '-i', catalog.assetPath(st.asset.file))
    steps.push(stickerChain(i, st, inputIndex))
    const out = next()
    const t0 = st.entry.t
    const float = `6*sin(2*PI*1.3*(t-${f3(t0)}))`
    steps.push(`${current}[stk${i}]overlay=x='${f3(st.entry.x)}*W-w/2':y='${f3(st.entry.y)}*H-h/2+${float}':enable='between(t,${f3(t0)},${f3(t0 + st.entry.dur)})':eof_action=pass:format=auto${out}`)
    current = out
  })
  if (!steps.length) return null
  return { filter: `;${steps.join(';')}`, label: current }
}

// ── audio ──
function levels(ctx) {
  const voiceDb = ctx.speech ? ctx.voice.lufs + VOICE_VOLUME_DB : null
  return { voiceDb }
}

// The whole audio graph. firstInputIndex = the ffmpeg input number the first audio asset will get; the caller appends `inputs` after its own.
// loudnorm: null (measure pass: prints the stats) | { measured... } (final pass, linear) | 'none'.
function audioGraph(ctx, { mainAudioFilter, sourceHasAudio, durationSec, firstInputIndex, loudnorm = 'none', stems = {} }) {
  const inputs = []
  const parts = []
  const format = `aformat=sample_rates=${SR}:channel_layouts=stereo`
  const duration = Math.max(0.5, Number(durationSec) || ctx.durationSec || 1)
  const { voiceDb } = levels(ctx)
  let next = firstInputIndex

  if (sourceHasAudio) parts.push(`[0:a]${mainAudioFilter},${format}[voice]`)
  else parts.push(`anullsrc=r=${SR}:cl=stereo,atrim=0:${f3(duration)}[voice]`)
  // The ducking key is the voice brought to a fixed reference level, so a quiet voice ducks the music as much as a loud one.
  const keyGain = voiceDb != null ? Math.max(-12, Math.min(12, -20 - voiceDb)) : 0
  parts.push('[voice]asplit=2[vmix][vraw]', `[vraw]volume=${keyGain.toFixed(2)}dB[vkey]`)
  const mix = ['[vmix]']

  if (ctx.music && !stems.noMusic) {
    const { entry, track } = ctx.music
    const length = track.duration
    const copies = duration > length ? Math.min(7, Math.ceil((duration - length) / Math.max(1, length - 1.5)) + 1) : 1
    const idx = []
    for (let i = 0; i < copies; i += 1) { inputs.push('-i', catalog.assetPath(track.file)); idx.push(next++) }
    // loop with a 1.5 s crossfade between repeats (the generated loops are seamless; the owner's track is not)
    let chain = `[${idx[0]}:a]${format}[mc0]`
    parts.push(chain)
    let last = 'mc0'
    for (let i = 1; i < copies; i += 1) {
      parts.push(`[${idx[i]}:a]${format}[mc${i}]`)
      parts.push(`[${last}][mc${i}]acrossfade=d=1.5:c1=tri:c2=tri[mx${i}]`)
      last = `mx${i}`
    }
    // level: the voice's loudness - 6 dB (+ the clip's own trim), from the track's own loudness; no voice: a fixed bed
    // (entry.gain_db is relative to the voice: -6 by default, -10 for gameplay)
    const targetLufs = voiceDb != null ? voiceDb + entry.gain_db : -22 + (entry.gain_db + MUSIC_BELOW_VOICE_DB)
    const gainDb = targetLufs - track.lufs
    const fadeOutStart = Math.max(0, duration - entry.fade_out - entry.start)
    parts.push(`[${last}]atrim=${f3(entry.start)}:${f3(entry.start + duration)},asetpts=PTS-STARTPTS,afade=t=in:d=${f3(entry.fade_in)},afade=t=out:st=${f3(fadeOutStart)}:d=${f3(entry.fade_out)},volume=${gainDb.toFixed(2)}dB,adelay=${Math.round(Math.max(0, -entry.start) * 1000)}|${Math.round(Math.max(0, -entry.start) * 1000)}[music]`)
    if (entry.duck && ctx.speech) parts.push('[music][vkey]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=400:makeup=1[ducked]')
    else parts.push('[music]anull[ducked]', '[vkey]anullsink')
    mix.push('[ducked]')
  } else {
    parts.push('[vkey]anullsink')
  }

  if (!stems.noSfx) {
    const voicePeak = dbToLin(ctx.voice.truePeakDb || 0)
    ctx.sfx.forEach(({ entry, sound }, i) => {
      inputs.push('-i', catalog.assetPath(sound.file))
      const index = next++
      const start = soundStartTime(entry, sound)
      const skip = start < 0 ? -start : 0
      const delayMs = Math.max(0, Math.round(start * 1000))
      // average level 6 dB under the voice (the files are -16 LUFS); never louder than 0.7 x the voice's peak
      let gain = (voiceDb != null ? voiceDb - SFX_BELOW_VOICE_DB : -22) - sound.lufs + entry.gain_db
      const peakLin = dbToLin(sound.peak_db) * dbToLin(gain)
      if (ctx.speech && peakLin > SFX_PEAK_LIMIT * voicePeak) gain -= 20 * Math.log10(peakLin / (SFX_PEAK_LIMIT * voicePeak))
      const trim = skip > 0 ? `atrim=start=${f3(skip)},asetpts=PTS-STARTPTS,` : ''
      parts.push(`[${index}:a]${trim}${format},volume=${gain.toFixed(2)}dB,adelay=${delayMs}|${delayMs}[sfx${i}]`)
      mix.push(`[sfx${i}]`)
    })
  }
  const voiceLabel = stems.noVoice ? 'volume=0' : 'anull'
  parts.push(`${mix[0]}${voiceLabel}[vm]`)
  const labels = ['[vm]', ...mix.slice(1)]
  parts.push(`${labels.join('')}amix=inputs=${labels.length}:duration=first:dropout_transition=0:normalize=0[amix]`)
  if (loudnorm === 'none') parts.push(`[amix]atrim=0:${f3(duration)}[aout]`)
  else if (loudnorm === 'measure') parts.push(`[amix]atrim=0:${f3(duration)},loudnorm=I=${TARGET_LUFS}:TP=${TARGET_TP}:LRA=11:print_format=json[aout]`)
  else {
    const m = loudnorm
    parts.push(`[amix]atrim=0:${f3(duration)},loudnorm=I=${TARGET_LUFS}:TP=${TARGET_TP}:LRA=11:measured_I=${m.input_i}:measured_LRA=${m.input_lra}:measured_TP=${m.input_tp}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,alimiter=limit=0.85:attack=2:release=50:level=disabled,aresample=${SR}[aout]`)
  }
  return { inputs, filter: parts.join(';'), label: '[aout]' }
}

// Pass 1 of the two-pass loudnorm: runs only the audio (fast) and returns the stats the final pass needs.
async function measureLoudnorm(ctx, { filePath, mainAudioFilter, sourceHasAudio, durationSec }) {
  const graph = audioGraph(ctx, { mainAudioFilter, sourceHasAudio, durationSec, firstInputIndex: 1, loudnorm: 'measure' })
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', filePath, ...graph.inputs, '-filter_complex', graph.filter, '-map', graph.label, '-f', 'null', '-'], 120000)
  const start = stderr.lastIndexOf('{')
  const end = stderr.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('loudnorm measurement gave no result')
  const m = JSON.parse(stderr.slice(start, end + 1))
  const ok = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'].every(key => Number.isFinite(Number(m[key])))
  if (!ok) throw new Error('loudnorm measurement incomplete')
  return m
}

// NVENC only when the owner's machine asks for it (AUTOEDIT_ENCODER=nvenc) and the encoder really starts.
let nvencChecked = null
async function nvencAvailable() {
  if (process.env.AUTOEDIT_ENCODER !== 'nvenc') return false
  if (nvencChecked === null) {
    try { await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.2', '-c:v', 'h264_nvenc', '-f', 'null', '-'], 15000); nvencChecked = true } catch { nvencChecked = false }
  }
  return nvencChecked
}

module.exports = { prepare, zonesFromPayload, videoStage, audioGraph, measureLoudnorm, nvencAvailable, zoomShakeFilter, flashFilter, levels, TARGET_LUFS, TARGET_TP, MUSIC_BELOW_VOICE_DB, SFX_PEAK_LIMIT }
