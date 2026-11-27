// What is in a clip, found with ffmpeg only (no extra libraries): the voice loudness, the loud sudden moments ("peaks") and the hard cuts.
// The AI is shown these as numbered lists (peak:4, cut:2) and answers with the numbers; code turns them into exact seconds.
const { execFile } = require('child_process')

function run(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 128 * 1024 * 1024, timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error && !stdout && !stderr) return reject(error)
      resolve({ stdout: String(stdout), stderr: String(stderr), error })
    })
  })
}

// Loudness frames: one RMS value per 50 ms.
async function rmsFrames(filePath) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', filePath, '-vn', '-af',
    'aresample=16000,asetnsamples=n=800:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-'])
  const frames = []
  let t = null
  for (const line of stdout.split('\n')) {
    const a = /pts_time:([\d.]+)/.exec(line)
    if (a) { t = Number(a[1]); continue }
    const b = /RMS_level=(-?[\d.]+|-inf)/.exec(line)
    if (b && t !== null) { frames.push({ t, db: b[1] === '-inf' ? -90 : Math.max(-90, Number(b[1])) }); t = null }
  }
  return frames
}

// Integrated loudness (EBU R128, gated) and true peak of the clip's own sound.
async function voiceLoudness(filePath) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', filePath, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'])
  const i = [...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()
  const p = [...stderr.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].pop()
  return { lufs: i ? Number(i[1]) : -70, truePeakDb: p ? Number(p[1]) : 0 }
}

// Hard cuts: scene-change score above the threshold, measured on a tiny copy of the picture.
async function sceneCuts(filePath, threshold = 0.35) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', filePath, '-an', '-vf', `scale=160:-2,select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'])
  return [...stderr.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1])).filter(t => t > 0.3)
}

// Loud sudden moments: a frame well above the clip's usual level that also jumped up from the 200 ms before it.
function findPeaks(frames, { minRise = 6, minAbove = 5, gap = 0.5, max = 12 } = {}) {
  if (frames.length < 8) return []
  const live = frames.filter(f => f.db > -60).map(f => f.db).sort((a, b) => a - b)
  const median = live.length ? live[Math.floor(live.length / 2)] : -40
  const smooth = frames.map((f, i) => {
    const slice = frames.slice(Math.max(0, i - 1), i + 2)
    return slice.reduce((s, x) => s + x.db, 0) / slice.length
  })
  const found = []
  for (let i = 3; i < frames.length - 2; i += 1) {
    const before = Math.min(...smooth.slice(i - 4 < 0 ? 0 : i - 4, i))
    const rise = smooth[i] - before
    const isMax = smooth[i] >= Math.max(...smooth.slice(Math.max(0, i - 5), i + 6))
    if (isMax && rise >= minRise && smooth[i] >= median + minAbove) found.push({ t: frames[i].t, db: Math.round(smooth[i] * 10) / 10, rise: Math.round(rise * 10) / 10 })
  }
  // strongest first, then keep them apart, then back in time order
  found.sort((a, b) => b.rise - a.rise)
  const kept = []
  for (const p of found) if (kept.every(k => Math.abs(k.t - p.t) >= gap)) kept.push(p)
  return kept.slice(0, max).sort((a, b) => a.t - b.t)
}

async function probeDuration(filePath) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath], 15000)
    const v = Number(String(stdout).trim())
    return Number.isFinite(v) && v > 0 ? v : 0
  } catch { return 0 }
}

async function analyseMoments(filePath, { durationSec, hasAudio = true } = {}) {
  const started = Date.now()
  if (!durationSec) durationSec = await probeDuration(filePath)
  const [frames, voice, cuts] = await Promise.all([
    hasAudio ? rmsFrames(filePath).catch(() => []) : Promise.resolve([]),
    hasAudio ? voiceLoudness(filePath).catch(() => ({ lufs: -70, truePeakDb: 0 })) : Promise.resolve({ lufs: -70, truePeakDb: 0 }),
    sceneCuts(filePath).catch(() => []),
  ])
  return {
    durationSec: Number(durationSec) || (frames.length ? frames[frames.length - 1].t : 0),
    hasAudio: hasAudio && frames.length > 0 && voice.lufs > -60,
    voice,
    peaks: findPeaks(frames),
    // share of the clip that is loud (a steady wall of sound = music; with gaps and jumps = gameplay / talking)
    activeFraction: frames.length ? frames.filter(f => f.db > -45).length / frames.length : 0,
    cuts: cuts.slice(0, 12),
    analysisMs: Date.now() - started,
  }
}

module.exports = { analyseMoments, probeDuration, findPeaks, rmsFrames, voiceLoudness, sceneCuts, run }
