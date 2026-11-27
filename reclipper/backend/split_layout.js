// The "Podcast split" format (R150): two people stacked, each panel a crop around one face, with a thin divider between them
// (the repo NaufalRizqullah/opensource-clipping, MIT, has a 958 / 4 / 958 split; this is our own implementation).
// Pure maths + the ffmpeg graph, shared in spirit with frontend/splitLayout.js (helpers.test.mjs checks the two agree).
// Boxes are [x, y, w, h] as fractions of the SOURCE frame; a = the top panel, b = the bottom one (swap exchanges them).

const canvasLib = require('./canvas')

const W = 1080
const H = 1920
const TOP_H = 958          // the bottom panel is 962 px; its first 4 px are covered by the divider
const DIVIDER = 4
const DIVIDER_COLOUR = '0x8a8a8a'

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const num = (value, fallback) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback)
const round4 = value => Math.round(value * 10000) / 10000
const floorEven = value => Math.max(2, Math.floor(value / 2) * 2)
const round3 = value => Math.round(value * 1000) / 1000
const SNAP_SECONDS = 0.04     // a "jump" is a very quick slide, so the expression stays continuous
const MAX_KEYFRAMES = 200

// A person's track (R159): keyframes [t, dx, dy, snap] = how far that person's face is from its usual place, as fractions of the frame width / height.
function cleanTrack(raw) {
  if (!Array.isArray(raw)) return null
  const out = []
  for (const item of raw.slice(0, MAX_KEYFRAMES)) {
    if (!Array.isArray(item)) continue
    const [t, dx, dy] = [num(item[0], NaN), num(item[1], NaN), num(item[2], NaN)]
    if (![t, dx, dy].every(Number.isFinite)) continue
    out.push([round3(Math.max(0, t)), round4(clamp(dx, -0.5, 0.5)), round4(clamp(dy, -0.5, 0.5)), item[3] ? 1 : 0])
  }
  out.sort((a, b) => a[0] - b[0])
  // a person who never really moves needs no moving panel
  return out.length >= 2 && out.some(k => Math.abs(k[1]) > 0.004 || Math.abs(k[2]) > 0.004) ? out : null
}

function cleanBox(raw) {
  if (!Array.isArray(raw) || raw.length !== 4) return null
  let [x, y, w, h] = raw.map(value => num(value, NaN))
  if (![x, y, w, h].every(Number.isFinite)) return null
  w = clamp(w, 0.05, 1)
  h = clamp(h, 0.05, 1)
  x = clamp(x, 0, 1 - w)
  y = clamp(y, 0, 1 - h)
  return [x, y, w, h].map(round4)
}

// -> { a: box|null, b: box|null, swap }. A missing box means "the middle of that half of the frame" (see geometry).
function sanitize(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const out = { a: cleanBox(input.a), b: cleanBox(input.b), swap: input.swap === true }
  // R159: each person's own track (left a / right b) and the line between them (a panel never crosses it). Only when there is something to follow,
  // so every older request hashes as before.
  const ta = cleanTrack(input.ta)
  const tb = cleanTrack(input.tb)
  if (ta || tb) {
    if (ta) out.ta = ta
    if (tb) out.tb = tb
    out.fence = round4(clamp(num(input.fence, 0.5), 0, 1))
  }
  return out
}

// How far a person's face is from its usual place at time t: the same walk the ffmpeg expression does. -> [dx, dy]
function offsetAt(track, t) {
  if (!track || !track.length) return [0, 0]
  let dx = track[0][1]
  let dy = track[0][2]
  for (let i = 1; i < track.length; i++) {
    const [t1, x1, y1, snap] = track[i]
    const t0 = track[i - 1][0]
    const a = snap ? Math.max(0, t1 - SNAP_SECONDS) : t0
    const b = snap ? t1 : Math.max(t1, t0 + SNAP_SECONDS)
    const u = clamp((t - a) / Math.max(1e-6, b - a), 0, 1)
    dx += (x1 - track[i - 1][1]) * u
    dy += (y1 - track[i - 1][2]) * u
  }
  return [dx, dy]
}

// A sum of clip() ramps in pixels (never nested deeper than one level), wrapped in a clip to [lo, hi]: the crop's x or y over time.
function trackExpression(base, track, axis, scale, lo, hi) {
  const idx = axis === 'x' ? 1 : 2
  const px = value => Math.round(value * scale)
  let expr = String(base + px(track[0][idx]))
  for (let i = 1; i < track.length; i++) {
    const delta = px(track[i][idx]) - px(track[i - 1][idx])
    if (!delta) continue
    const [t1, , , snap] = track[i]
    const t0 = track[i - 1][0]
    const a = snap ? Math.max(0, t1 - SNAP_SECONDS) : t0
    const b = snap ? t1 : Math.max(t1, t0 + SNAP_SECONDS)
    expr += `${delta < 0 ? '-' : '+'}${Math.abs(delta)}*clip((t-${round3(a)})/${round3(Math.max(0.001, b - a))},0,1)`
  }
  return `clip(${expr},${lo},${hi})`
}

// The default for a panel with no box: the middle of the left (a) or right (b) half, in the panel's shape.
function defaultBox(which, srcW, srcH, panelW, panelH) {
  const aspect = panelW / panelH
  const w = 0.5
  const h = clamp((w * srcW) / (srcH * aspect), 0.05, 1)
  return [which === 'a' ? 0 : 0.5, clamp((1 - h) / 2, 0, 1 - h), w, h].map(round4)
}

// Where the two panels sit in an outW x outH frame (R160): one above the other on a portrait or square frame (958 + 4 + 958 on 1080x1920),
// side by side on a wide one. The divider belongs to the second panel's first pixels, as before.
function panelRects(outW, outH) {
  if (outW > outH) {
    const firstW = floorEven((outW * TOP_H) / H)
    return { orient: 'h', first: { x: 0, y: 0, w: firstW, h: outH }, second: { x: firstW, y: 0, w: outW - firstW, h: outH }, divider: { x: firstW, y: 0, w: DIVIDER, h: outH } }
  }
  const firstH = floorEven((outH * TOP_H) / H)
  return { orient: 'v', first: { x: 0, y: 0, w: outW, h: firstH }, second: { x: 0, y: firstH, w: outW, h: outH - firstH }, divider: { x: 0, y: firstH, w: outW, h: DIVIDER } }
}

// Pixel crops of both panels from a source of srcW x srcH, and where they sit in the frame (canvasId = canvas.js id).
function geometry(settings, srcW, srcH, t = 0, canvasId = canvasLib.DEFAULT_CANVAS) {
  const s = sanitize(settings)
  const { w: outW, h: outH } = canvasLib.size(canvasId)
  const rects = panelRects(outW, outH)
  const crop = (box, which, rect) => {
    const [bx, by, bw, bh] = box || defaultBox(which, srcW, srcH, rect.w, rect.h)
    const w = Math.min(floorEven(bw * srcW), floorEven(srcW))
    const h = Math.min(floorEven(bh * srcH), floorEven(srcH))
    const x0 = Math.max(0, Math.min(Math.floor(bx * srcW), srcW - w))
    const y0 = Math.max(0, Math.min(Math.floor(by * srcH), srcH - h))
    const track = which === 'a' ? s.ta : s.tb
    if (!track) return { x: x0, y: y0, w, h }
    // The panel follows its person, but never crosses the line between the two people (unless its box already did).
    const fence = Math.round((s.fence ?? 0.5) * srcW)
    const xLo = which === 'a' ? 0 : Math.max(0, Math.min(fence, x0))
    const xHi = which === 'a' ? Math.min(srcW - w, Math.max(fence - w, x0)) : srcW - w
    const [dx, dy] = offsetAt(track, t)
    return {
      x: Math.round(clamp(x0 + dx * srcW, xLo, xHi)), y: Math.round(clamp(y0 + dy * srcH, 0, srcH - h)), w, h,
      // the same walk as ffmpeg expressions (the export crops with these)
      ex: trackExpression(x0, track, 'x', srcW, xLo, xHi), ey: trackExpression(y0, track, 'y', srcH, 0, srcH - h),
    }
  }
  const topBox = s.swap ? s.b : s.a
  const botBox = s.swap ? s.a : s.b
  return {
    outW, outH, orient: rects.orient, first: rects.first, second: rects.second, divider: rects.divider,
    topH: rects.first.h, botH: rects.second.h,
    top: crop(topBox, s.swap ? 'b' : 'a', rects.first),
    bottom: crop(botBox, s.swap ? 'a' : 'b', rects.second),
  }
}

// The graph: reads `src` and ends in [composite], an outW x outH yuv420p 30 fps picture. No trailing ';'.
function buildGraph({ src = '[0:v]', geo, enhance = { before: '', scaleFlags: '', after: '' }, look = '', zoom = '' }) {
  const flags = enhance.scaleFlags || ''
  const panel = (label, c, rect, out) => `${label}crop=${c.w}:${c.h}:${c.ex ? `x='${c.ex}'` : `x=${c.x}`}:${c.ey ? `y='${c.ey}'` : `y=${c.y}`},scale=${rect.w}:${rect.h}:force_original_aspect_ratio=increase${flags},crop=${rect.w}:${rect.h},setsar=1${out}`
  const d = geo.divider
  return (
    `${src}${enhance.before}split=2[sa][sb];`
    + `${panel('[sa]', geo.top, geo.first, '[ptop]')};`
    + `${panel('[sb]', geo.bottom, geo.second, '[pbot]')};`
    + `[ptop][pbot]${geo.orient === 'h' ? 'hstack' : 'vstack'}=inputs=2,drawbox=x=${d.x}:y=${d.y}:w=${d.w}:h=${d.h}:color=${DIVIDER_COLOUR}:t=fill,format=yuv420p,fps=30${zoom}${enhance.after || ''}${look}[composite]`
  )
}

module.exports = { W, H, TOP_H, DIVIDER, SNAP_SECONDS, sanitize, offsetAt, trackExpression, panelRects, geometry, buildGraph }
