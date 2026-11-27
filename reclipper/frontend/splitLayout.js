// The "Podcast split" format's picture (R150): two people stacked, each panel a crop around one face, a thin divider between.
// Pure maths shared by the editor stage and the Projects card; the export uses backend/split_layout.js (helpers.test.mjs checks they agree).
// Boxes are [x, y, w, h] as fractions of the SOURCE frame; a = the top panel, b = the bottom one (swap exchanges them).

import { size as canvasSize } from './canvas.js'

export const OUT_W = 1080
export const OUT_H = 1920
export const TOP_H = 958
export const DIVIDER = 4
export const DEFAULT_ZOOM = 3
export const ZOOM_MIN = 1.5
export const ZOOM_MAX = 5
// Same as the Twitch format: the picture fills the screen, so the text sits across it; 45% is the line between the two panels.
export const SPLIT_TEXT_CENTER = 0.2
export const splitTextY = (textHeight, stageHeight) => stageHeight * SPLIT_TEXT_CENTER - textHeight / 2
export const SPLIT_VIDEO_TRANSFORM = { scale: 1, ox: 0, oy: 0, x: 0, y: 0, w: 405, h: 720 }

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const num = (value, fallback) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback)
const round4 = value => Math.round(value * 10000) / 10000
const floorEven = value => Math.max(2, Math.floor(value / 2) * 2)
const round3 = value => Math.round(value * 1000) / 1000
const SNAP_SECONDS = 0.04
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

export function sanitizeSplit(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const out = { a: cleanBox(input.a), b: cleanBox(input.b), swap: input.swap === true }
  // R159: each person's own track (left a / right b) and the line between them. Only when there is something to follow.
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
export function splitOffsetAt(track, t) {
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

// What the editor stores for the clip: the choices; boxes only once someone moved them (otherwise they come from the face pair).
export function sanitizeSplitChoice(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  return { ...sanitizeSplit(input), zoom: round4(clamp(num(input.zoom, DEFAULT_ZOOM), ZOOM_MIN, ZOOM_MAX)), ...(input.still === true ? { still: true } : {}) }
}

// Where the two panels sit in an outW x outH frame (R160): stacked on a tall or square frame, side by side on a wide one. Identical to backend/split_layout.js.
export function splitPanelRects(outW, outH) {
  if (outW > outH) {
    const firstW = floorEven((outW * TOP_H) / OUT_H)
    return { orient: 'h', first: { x: 0, y: 0, w: firstW, h: outH }, second: { x: firstW, y: 0, w: outW - firstW, h: outH }, divider: { x: firstW, y: 0, w: DIVIDER, h: outH } }
  }
  const firstH = floorEven((outH * TOP_H) / OUT_H)
  return { orient: 'v', first: { x: 0, y: 0, w: outW, h: firstH }, second: { x: 0, y: firstH, w: outW, h: outH - firstH }, divider: { x: 0, y: firstH, w: outW, h: DIVIDER } }
}
export const splitPanelAspects = canvasId => {
  const { w, h } = canvasSize(canvasId)
  const r = splitPanelRects(w, h)
  return { a: r.first.w / r.first.h, b: r.second.w / r.second.h }
}

function defaultBox(which, srcW, srcH, panelW, panelH) {
  const aspect = panelW / panelH
  const w = 0.5
  const h = clamp((w * srcW) / (srcH * aspect), 0.05, 1)
  return [which === 'a' ? 0 : 0.5, clamp((1 - h) / 2, 0, 1 - h), w, h].map(round4)
}

// A box around a face ([cx, cy, w, h] fractions) in a panel of height panelH: `zoom` face-heights tall, the panel's shape, kept inside
// [lo, hi] sideways so the other person never gets in. Shrinks around the face rather than sliding (like the Twitch camera box).
export function boxAroundFace(face, srcW, srcH, panelH, zoom, lo = 0, hi = 1, panelW = OUT_W) {
  const k = (panelW / panelH) * (srcH / srcW)          // box width / box height, in fractions of the frame
  const [cx, cy, , fh] = face
  const centreY = cy + fh * 0.1
  let h = Math.min(1, fh * zoom)
  h = Math.min(h, 2 * Math.min(centreY, 1 - centreY), (2 * Math.min(cx - lo, hi - cx)) / k)
  h = Math.max(h, Math.min(fh * 1.35, 1))
  h = Math.min(h, 1, (hi - lo) / k)
  const w = h * k
  return [clamp(cx - w / 2, lo, hi - w), clamp(centreY - h / 2, 0, 1 - h), w, h].map(round4)
}

// The two boxes from the face pair the engine found ({ a, b } = [cx, cy, w, h]) and a zoom.
export function splitBoxesFromPair(pair, srcW, srcH, zoom = DEFAULT_ZOOM, canvasId) {
  const mid = (pair.a[0] + pair.b[0]) / 2
  const { w, h } = canvasSize(canvasId)
  const r = splitPanelRects(w, h)
  return {
    a: boxAroundFace(pair.a, srcW, srcH, r.first.h, zoom, 0, mid, r.first.w),
    b: boxAroundFace(pair.b, srcW, srcH, r.second.h, zoom, mid, 1, r.second.w),
  }
}

// The settings the export (and the stage) use: boxes the clipper placed win, else boxes from the pair, else the middle of each half.
export function splitSettings(choice, track, srcW, srcH, canvasId) {
  const c = sanitizeSplitChoice(choice)
  const pair = track?.pair
  const derived = pair ? splitBoxesFromPair(pair, srcW, srcH, c.zoom, canvasId) : { a: null, b: null }
  // R159: each panel follows its own person (unless the clipper switched that off): the engine's per-person tracks as [t, dx, dy, snap].
  const follow = pair && track?.pair_tracks && !c.still
  const asKeyframes = list => (Array.isArray(list) ? list.map(f => [f.t, f.dx, f.dy, f.snap ? 1 : 0]) : null)
  return sanitizeSplit({
    a: c.a || derived.a, b: c.b || derived.b, swap: c.swap,
    ...(follow ? { ta: asKeyframes(track.pair_tracks.a), tb: asKeyframes(track.pair_tracks.b), fence: (pair.a[0] + pair.b[0]) / 2 } : {}),
  })
}

export function splitGeometry(settings, srcW, srcH, t = 0, canvasId) {
  const s = sanitizeSplit(settings)
  const { w: outW, h: outH } = canvasSize(canvasId)
  const rects = splitPanelRects(outW, outH)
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
    const [dx, dy] = splitOffsetAt(track, t)
    return { x: Math.round(clamp(x0 + dx * srcW, xLo, xHi)), y: Math.round(clamp(y0 + dy * srcH, 0, srcH - h)), w, h }
  }
  const topBox = s.swap ? s.b : s.a
  const botBox = s.swap ? s.a : s.b
  return {
    outW, outH, orient: rects.orient, first: rects.first, second: rects.second, divider: rects.divider,
    topH: rects.first.h, botH: rects.second.h,
    top: crop(topBox, s.swap ? 'b' : 'a', rects.first), bottom: crop(botBox, s.swap ? 'a' : 'b', rects.second),
  }
}

// Where each panel's video sits on a stage `k` times the 1080-wide frame: the source cover-scaled to the panel, shifted so the crop is centred.
export function splitStage(settings, srcW, srcH, k, t = 0, canvasId) {
  const geo = splitGeometry(settings, srcW, srcH, t, canvasId)
  const media = (crop, rect) => {
    const scale = Math.max(rect.w / crop.w, rect.h / crop.h)
    return {
      w: srcW * scale * k, h: srcH * scale * k,
      offX: (crop.x * scale + (crop.w * scale - rect.w) / 2) * k,
      offY: (crop.y * scale + (crop.h * scale - rect.h) / 2) * k,
    }
  }
  const panel = r => ({ left: r.x * k, top: r.y * k, w: r.w * k, h: r.h * k })
  return {
    ...geo,
    topPanel: panel(geo.first), botPanel: panel(geo.second),
    topMedia: media(geo.top, geo.first), botMedia: media(geo.bottom, geo.second),
  }
}
