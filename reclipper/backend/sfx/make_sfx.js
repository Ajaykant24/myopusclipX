// Makes the sound-effect library from scratch with ffmpeg: no downloaded sounds, so nothing to
// license. Run once after changing a recipe and commit the output:
//
//   node sfx/make_sfx.js
//
// Writes backend/sfx/<id>.wav (mixed into downloads by main.js) and frontend/public/sfx/<id>.mp3
// (played by the editor's preview; MP3 because every browser decodes it, AAC not). Every sound is
// brought to the same loudness, so SFX_GAIN in sfx.js sets how far under the voice they all sit.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')

const RATE = 48000
const BACKEND_DIR = __dirname
const FRONTEND_DIR = path.join(__dirname, '..', '..', 'frontend', 'public', 'sfx')
// Loudness every sound is brought to (RMS over the sound), and the peak it may never pass.
const TARGET_RMS_DB = -18
const MAX_PEAK_DB = -1

// Each recipe is an ffmpeg -filter_complex graph ending in [out], mono at RATE.
// aevalsrc expressions: t = time in seconds. Pitch sweeps are written as the integral of the
// frequency, so they glide smoothly instead of clicking.
const RECIPES = {
  // Air rushing past: two noise bands, the low one peaking first and the high one after,
  // which the ear hears as something sweeping by.
  whoosh: {
    duration: 0.6,
    graph: [
      'anoisesrc=d=0.6:c=pink:r=48000:a=1:seed=11,bandpass=f=500:width_type=o:w=1.6,volume=\'pow(sin(PI*min(t/0.42\\,1)),2)\':eval=frame[lo]',
      'anoisesrc=d=0.6:c=white:r=48000:a=0.6:seed=12,bandpass=f=2600:width_type=o:w=1.4,volume=\'pow(sin(PI*max(0\\,min((t-0.12)/0.48\\,1))),2)\':eval=frame[hi]',
      '[lo][hi]amix=inputs=2:normalize=0,afade=t=out:st=0.5:d=0.1[out]',
    ].join(';'),
  },
  // A bubble pop: a quick downward pitch blip.
  pop: {
    duration: 0.14,
    graph: 'aevalsrc=\'sin(2*PI*900*(1-exp(-18*t))/18)*exp(-38*t)*min(1\\,t/0.002)\':s=48000:d=0.14,lowpass=f=5000[out]',
  },
  // A short, crisp tick.
  click: {
    duration: 0.06,
    graph: 'aevalsrc=\'(0.6*sin(2*PI*2200*t)+0.4*sin(2*PI*3400*t))*exp(-120*t)*min(1\\,t/0.0008)\':s=48000:d=0.06,highpass=f=800[out]',
  },
  // A bright bell: a fundamental with two softer overtones, ringing out.
  ding: {
    duration: 1.1,
    graph: 'aevalsrc=\'(sin(2*PI*1318.5*t)+0.45*sin(2*PI*2637*t)*exp(-3*t)+0.18*sin(2*PI*3955.5*t)*exp(-6*t))*exp(-4.2*t)*min(1\\,t/0.004)\':s=48000:d=1.1,afade=t=out:st=0.95:d=0.15[out]',
  },
  // A deep cinematic hit: a sub tone falling in pitch, with a short thump of low noise on top.
  boom: {
    duration: 1.4,
    graph: [
      'aevalsrc=\'sin(2*PI*(42*t+(110-42)*(1-exp(-9*t))/9))*exp(-2.6*t)*min(1\\,t/0.003)\':s=48000:d=1.4[sub]',
      'anoisesrc=d=1.4:c=brown:r=48000:a=1:seed=21,lowpass=f=220,volume=\'exp(-22*t)\':eval=frame[thump]',
      '[sub][thump]amix=inputs=2:weights=1 0.8:normalize=0,afade=t=out:st=1.2:d=0.2[out]',
    ].join(';'),
  },
  // Builds tension and ends exactly on its moment: a rising tone and rising hiss, swelling up.
  riser: {
    duration: 1.5,
    endsOnMoment: true,
    graph: [
      'aevalsrc=\'sin(2*PI*(180*(exp(2.08*t)-1)/2.08))*pow(t/1.5\\,2)\':s=48000:d=1.5[tone]',
      'anoisesrc=d=1.5:c=white:r=48000:a=1:seed=31,highpass=f=1800,lowpass=f=9000,volume=\'pow(t/1.5\\,3)*0.5\':eval=frame[hiss]',
      '[tone][hiss]amix=inputs=2:normalize=0,afade=t=out:st=1.47:d=0.03[out]',
    ].join(';'),
  },
}

function ffmpeg(args) {
  return execFileSync('ffmpeg', ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function measure(file) {
  // volumedetect prints to stderr: mean_volume is the RMS level, max_volume the peak.
  const output = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  const mean = Number(/mean_volume:\s*(-?[\d.]+) dB/.exec(output)?.[1])
  const peak = Number(/max_volume:\s*(-?[\d.]+) dB/.exec(output)?.[1])
  if (!Number.isFinite(mean) || !Number.isFinite(peak)) throw new Error(`could not measure ${file}`)
  return { mean, peak }
}

function main() {
  fs.mkdirSync(FRONTEND_DIR, { recursive: true })
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-'))
  try {
    for (const [id, recipe] of Object.entries(RECIPES)) {
      const raw = path.join(temp, `${id}.wav`)
      ffmpeg(['-y', '-filter_complex', recipe.graph, '-map', '[out]', '-ac', '1', '-ar', String(RATE), '-t', String(recipe.duration), raw])
      const { mean, peak } = measure(raw)
      const gain = Math.min(TARGET_RMS_DB - mean, MAX_PEAK_DB - peak)
      const wav = path.join(BACKEND_DIR, `${id}.wav`)
      const mp3 = path.join(FRONTEND_DIR, `${id}.mp3`)
      ffmpeg(['-y', '-i', raw, '-af', `volume=${gain.toFixed(2)}dB`, '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', '-map_metadata', '-1', '-bitexact', wav])
      ffmpeg(['-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', '-map_metadata', '-1', mp3])
      const after = measure(wav)
      console.log(`${id.padEnd(7)} ${recipe.duration}s  rms ${after.mean.toFixed(1)} dB  peak ${after.peak.toFixed(1)} dB`)
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

if (require.main === module) main()

module.exports = { RECIPES }
