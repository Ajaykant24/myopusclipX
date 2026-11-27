// Test helper: word timings for a clip when no speech-to-text is available here. Speech segments are found from the loudness and cut into
// ~0.35 s "words". (On the server the real Whisper words are used.)
const { rmsFrames } = require('../moments')
module.exports = async function synthWords(file) {
  const frames = await rmsFrames(file)
  const live = frames.filter(f => f.db > -60).map(f => f.db).sort((a, b) => a - b)
  const thr = (live[Math.floor(live.length / 2)] ?? -40) - 8
  const words = []
  let start = null
  frames.forEach((f, i) => {
    const on = f.db > thr
    if (on && start === null) start = f.t
    if ((!on || i === frames.length - 1) && start !== null) {
      for (let t = start; t < f.t - 0.1; t += 0.36) words.push({ word: `w${words.length}`, start: Math.round(t * 1000) / 1000, end: Math.round(Math.min(t + 0.32, f.t) * 1000) / 1000 })
      start = null
    }
  })
  return words
}
