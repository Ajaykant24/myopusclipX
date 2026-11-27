// Black borders around a clip's picture (letterbox / pillarbox), found with ffmpeg's cropdetect. Clipper clips come from long videos that are
// sometimes a phone video inside a 16:9 frame or a letterboxed movie; Reclipper crops such borders off, so Clipper clips should too.
// Deliberately NOT the motion-box detector Reclipper uses (that can cut into still parts of a game or a podcast): only near-black bars count,
// the answer must be the same across the clip, and anything small or odd returns null (nothing is cropped).
const { execFile } = require('child_process')

const MIN_BORDER = 0.04      // a border must take at least 4% of the width or height to be worth cropping
const MIN_AREA = 0.25        // never keep less than this share of the picture (a 9:16 phone video in a 16:9 frame is 32%; a mostly black clip is not "all border")

function parseCrops(text) {
  const out = []
  for (const match of String(text).matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)) out.push(match.slice(1, 5).map(Number))
  return out
}

// Pure: the most common crop box in the answers, validated against the file size. Returns { x, y, w, h } (even numbers) or null.
function pickBorderCrop(crops, fileW, fileH) {
  if (!crops.length || !(fileW > 0) || !(fileH > 0)) return null
  const counts = new Map()
  for (const crop of crops) counts.set(crop.join(':'), (counts.get(crop.join(':')) || 0) + 1)
  const [key, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  if (count < Math.max(3, crops.length * 0.6)) return null            // the bars are not steady: leave the picture alone
  let [w, h, x, y] = key.split(':').map(Number)
  x += x % 2; y += y % 2; w -= w % 2; h -= h % 2
  w = Math.min(w, fileW - x) & ~1
  h = Math.min(h, fileH - y) & ~1
  if (w < 2 || h < 2 || x < 0 || y < 0 || x + w > fileW || y + h > fileH) return null
  const bordersX = (fileW - w) / fileW
  const bordersY = (fileH - h) / fileH
  if (bordersX < MIN_BORDER && bordersY < MIN_BORDER) return null
  if ((w * h) / (fileW * fileH) < MIN_AREA) return null
  return { x, y, w, h }
}

function detectBorderCrop(filePath, fileW, fileH, { timeoutMs = 30000 } = {}) {
  return new Promise(resolve => {
    // 2 frames a second over the first 30 s; limit 24 = "near black"; round 2 = even sizes; reset 0 = keep the largest box seen so far per run.
    execFile('ffmpeg', ['-hide_banner', '-nostats', '-t', '30', '-i', filePath, '-vf', 'fps=2,cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-'],
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && !stderr) return resolve(null)
        try { resolve(pickBorderCrop(parseCrops(stderr), fileW, fileH)) } catch { resolve(null) }
      })
  })
}

module.exports = { detectBorderCrop, pickBorderCrop, parseCrops }
