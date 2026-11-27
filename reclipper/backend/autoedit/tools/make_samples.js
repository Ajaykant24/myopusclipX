#!/usr/bin/env node
// Builds the before / after sample videos for the owner (tests/autoedit_samples/) through the REAL export route, and prints the quality checks.
//   STORAGE_DIR=<dir the API uses> API=http://localhost:8000 TOKEN=<user id> AUTOEDIT_ENABLED=1 node autoedit/tools/make_samples.js <out dir> [source.mp4 ...]
// Sources: the mp4s you pass become "talking" samples; the gaming / story / music-video / no-speech clips are generated here.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
process.env.AUTOEDIT_ENABLED = '1'
const { generateForClip } = require('..')
const synthWords = require('./synth_words')
const R = require('../render')
const QA = require('../qa')
const { fallbackPlan } = require('../plan')

const OUT = path.resolve(process.argv[2] || 'autoedit_samples')
const STORAGE = process.env.STORAGE_DIR
const API = process.env.API || 'http://localhost:8000'
const TOKEN = process.env.TOKEN || 'user_t'
const CLIPS = path.join(STORAGE, 'clips')
const PROJECTS = path.join(STORAGE, 'data', 'projects.json')
const OWNER_MUSIC = path.resolve(__dirname, '../assets/music/owner_funny_sneaky_01.mp3')
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 26 })

function generated() {
  const dir = path.join(OUT, '_sources')
  fs.mkdirSync(dir, { recursive: true })
  const out = {}
  // gaming: fast moving picture, engine hum + explosion bursts + a few voice-like callouts
  out.gaming = path.join(dir, 'gaming.mp4')
  ff('-f', 'lavfi', '-i', 'mandelbrot=s=1080x1920:r=30', '-f', 'lavfi', '-i', "aevalsrc='0.12*sin(2*PI*70*t)+0.45*(random(1)-0.5)*exp(-6*mod(t,4.7))+0.25*sin(2*PI*220*t)*gt(sin(2*PI*0.9*t),0.6)':s=48000:d=24",
    '-t', '24', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out.gaming)
  // story: slow picture, a calm voice-like tone with long pauses and one loud moment
  out.story = path.join(dir, 'story.mp4')
  ff('-f', 'lavfi', '-i', 'gradients=s=1080x1920:r=30:speed=0.02', '-f', 'lavfi', '-i', "aevalsrc='0.22*sin(2*PI*150*t)*gt(sin(2*PI*0.5*t),-0.2)+0.5*sin(2*PI*90*t)*between(t,14,14.6)':s=48000:d=26",
    '-t', '26', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out.story)
  // music video: the owner's music with a wave picture
  out.music_video = path.join(dir, 'music_video.mp4')
  ff('-i', OWNER_MUSIC, '-filter_complex', '[0:a]showwaves=s=1080x1920:mode=cline:colors=0xff5a1f|0xffd60a:rate=30[v]', '-map', '[v]', '-map', '0:a', '-t', '24', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out.music_video)
  // no speech: silent gameplay with a few sound events
  out.no_speech = path.join(dir, 'no_speech.mp4')
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*660*t)*exp(-30*mod(t-3.2,6))*gte(t,3.2)':s=48000:d=22",
    '-t', '22', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out.no_speech)
  return out
}

function registerClip(id, file, extra = {}) {
  fs.mkdirSync(CLIPS, { recursive: true })
  fs.copyFileSync(file, path.join(CLIPS, `${id}.mp4`))
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-frames:v', '1', '-vf', 'scale=270:480', path.join(CLIPS, `${id}_thumb.jpg`)])
  const projects = JSON.parse(fs.readFileSync(PROJECTS, 'utf8')).filter(p => p.project_id !== `proj_${id}_rep`)
  const base = projects.find(p => p.clips?.length)
  const clip = { ...JSON.parse(JSON.stringify(base.clips[0])), clip_id: id, clip_url: `/clips/${id}.mp4`, thumb_url: `/clips/${id}_thumb.jpg`, source_w: 1080, source_h: 1920, crop_w: 1080, crop_h: 1920, canvas_w: 1080, canvas_h: 1920, editor_payload: {}, ...extra }
  delete clip.twitch
  projects.unshift({ ...JSON.parse(JSON.stringify(base)), project_id: `proj_${id}_rep`, title: id, clips: [clip] })
  fs.writeFileSync(PROJECTS, JSON.stringify(projects))
}

async function exportClip(body) {
  const res = await fetch(`${API}/export/preview`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json()
  if (!res.ok) throw new Error(JSON.stringify(data).slice(0, 300))
  return data
}
const stats = file => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size', '-of', 'json', file]).toString()).format

async function sample(name, source, { stubContent, preset = 'funny', format = 'meme', ratio = 'original', speech = true, stub = false, twitch } = {}) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return { name, checks: [] }
  const id = `sample_${name}`
  const dir = path.join(OUT, name)
  fs.mkdirSync(dir, { recursive: true })
  registerClip(id, source)
  const durationSec = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', source]).toString())
  const words = speech ? await synthWords(source) : []
  if (words.length) require('../../captions').saveClipWords(id, path.join(CLIPS, `${id}.mp4`), path.join(STORAGE, 'data', 'captions'), words)
  const stubJson = stubContent ? async () => JSON.stringify({ content: stubContent, mood: 'clean', music: { mood: 'clean', energy: 2 }, beats: [] }) : !stub ? undefined : async () => JSON.stringify({ content: 'talking', mood: 'funny', music: { mood: 'funny', energy: 2 }, beats: [2, 12, 30, 52, 76].filter(i => i < words.length).map((i, k) => ({ anchor: `word:${i}`, type: ['punchline', 'shock', 'fail', 'reveal', 'wait_what'][k], emotion: ['laughing', 'shocked', 'skull', 'eyes', 'mind-blown'][k], strength: 5 - (k % 3) })) })
  const made = await generateForClip({ filePath: path.join(CLIPS, `${id}.mp4`), words, durationSec, format, split: twitch?.split, settings: { preset, intensity: 0.8 }, callJson: stubJson, seed: 21 })
  const edl = made.edl
  const common = { clip_id: id, ratio, text_hidden: true, enable_captions: false, bg_type: format === 'reddit' ? 'blur' : 'black', video_transform: { x: 0, y: 0, w: 405, h: 720 }, ...(format !== 'meme' ? { format } : {}), ...(twitch ? { twitch } : {}) }
  const before = await exportClip(common)
  const after = await exportClip({ ...common, auto_edit: edl })
  fs.copyFileSync(path.join(CLIPS, before.filename), path.join(dir, 'before.mp4'))
  fs.copyFileSync(path.join(CLIPS, after.filename), path.join(dir, 'after.mp4'))
  fs.writeFileSync(path.join(dir, 'edl.json'), JSON.stringify(edl, null, 1))
  // quality checks on the real render
  const ctx = await R.prepare(edl, { filePath: path.join(CLIPS, `${id}.mp4`), durationSec, hasAudio: true, zones: R.zonesFromPayload(common) })
  const base = { filePath: path.join(CLIPS, `${id}.mp4`), mainAudioFilter: 'aresample=48000,volume=1.11', sourceHasAudio: true, durationSec }
  if (!ctx) {   // nothing to add (a music video keeps its own music): the download is the untouched clip
    const summary = { name, preset, format, ratio, plan: made.source, counts: { sfx: 0, stickers: 0, zooms: 0, shakes: 0, flashes: 0, music: null }, note: 'nothing added: the clip already carries its own music', checks: [{ name: 'music video left untouched', ok: true, value: made.plan.content }] }
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(summary, null, 1))
    console.log(JSON.stringify(summary))
    return summary
  }
  const checks = [QA.checkDensity(edl, durationSec), QA.checkStickers(ctx.edl, R.zonesFromPayload(common))]
  if (ctx.sfx.length) checks.push(await QA.checkSync(ctx, base))
  checks.push(...await QA.checkLoudness(path.join(dir, 'after.mp4'), ctx, base))
  const summary = { name, preset, format, ratio, plan: made.source, counts: { sfx: edl.sfx.length, stickers: edl.stickers.length, zooms: edl.zooms.length, shakes: edl.shakes.length, flashes: edl.flashes.length, music: edl.music?.track_id || null },
    seconds: { before: before.timing.encode_s, after: after.timing.encode_s, extra: Math.round((after.timing.encode_s - before.timing.encode_s) * 10) / 10, per30sClip: Math.round(((after.timing.encode_s - before.timing.encode_s) * 30 / durationSec) * 10) / 10, measure: after.timing.autoedit_measure_s },
    sizeMB: Math.round(stats(path.join(dir, 'after.mp4')).size / 1e5) / 10, checks: checks.map(c => ({ name: c.name, ok: c.ok, value: Array.isArray(c.value) && c.value.length > 4 ? `${c.value.length} items` : c.value })) }
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(summary, null, 1))
  console.log(JSON.stringify(summary))
  return summary
}

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const gen = generated()
  const talk = process.argv.slice(3)
  const all = []
  if (talk[0]) all.push(await sample('talking_funny', talk[0], { preset: 'funny', stub: true }))
  all.push(await sample('gaming_hype', gen.gaming, { preset: 'hype', speech: false }))
  all.push(await sample('story', talk[1] || gen.story, { preset: 'story', stub: false }))
  all.push(await sample('music_video', gen.music_video, { preset: 'clean', speech: false, stubContent: 'music_video' }))
  all.push(await sample('no_speech', gen.no_speech, { preset: 'hype', speech: false }))
  // other layouts and ratios
  if (talk[2]) {
    all.push(await sample('format_reddit', talk[2], { preset: 'funny', format: 'reddit' }))
    all.push(await sample('format_twitch', gen.gaming, { preset: 'hype', format: 'twitch', twitch: { camBox: [0.65, 0.05, 0.3, 0.3], split: 0.42, focusX: 0.4 }, speech: false }))
    all.push(await sample('ratio_16x9', talk[2], { preset: 'funny', ratio: '16:9' }))
    all.push(await sample('ratio_1x1', talk[2], { preset: 'funny', ratio: '1:1' }))
  }
  if (!process.env.ONLY) fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(all, null, 1))
  const bad = all.flatMap(s => s.checks.filter(c => !c.ok).map(c => `${s.name}: ${c.name}`))
  console.log(bad.length ? `FAILED CHECKS:\n${bad.join('\n')}` : 'All checks passed')
})().catch(error => { console.error(error); process.exit(1) })
