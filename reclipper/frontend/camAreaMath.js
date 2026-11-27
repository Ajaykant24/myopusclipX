// R150: the maths behind the "Camera area" picker (CamAreaPicker.jsx). Everything is in fractions of the FULL source frame,
// so the picker draws rectangles with percentages and the numbers go straight into the Twitch settings (twitchLayout.js).
import { camBoxForSize, sanitizeTwitch, twitchGeometry } from './twitchLayout.js'

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

// A pointer position inside the frame element -> fractions (0-1), clamped.
export function framePoint(clientX, clientY, rect) {
  return {
    fx: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
    fy: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
  }
}

// Slide the camera rectangle by (dx, dy) fractions, staying inside the frame.
export function moveCamBox(box, dx, dy) {
  const [x, y, w, h] = box
  return [clamp(x + dx, 0, 1 - w), clamp(y + dy, 0, 1 - h), w, h]
}

// Drag the bottom-right corner to (fx, fy): the top-left corner stays, the shape stays the panel's shape.
export function resizeCamBox(box, fx, fy, split, srcW, srcH, variant = 'stack', canvasId) {
  const [x, y] = box
  const wanted = Math.max(0.05, Math.min(fx - x, 1 - x))
  const sized = camBoxForSize(wanted, split, srcW, srcH, box, variant, canvasId)           // centred on the old box with the new width
  const [, , w, h] = sized
  // pin the top-left corner back, then keep it inside the frame
  return [clamp(x, 0, 1 - w), clamp(y, 0, 1 - h), w, h]
}

// The gameplay rectangle (fractions of the frame) the export will actually use.
export function gameRect(twitch, srcW, srcH, canvasId) {
  const geo = twitchGeometry(twitch, srcW, srcH, canvasId)
  return { x: geo.game.x / srcW, y: geo.game.y / srcH, w: geo.game.w / srcW, h: geo.game.h / srcH }
}

export function camRect(twitch, srcW, srcH, canvasId) {
  const geo = twitchGeometry(twitch, srcW, srcH, canvasId)
  return { x: geo.cam.x / srcW, y: geo.cam.y / srcH, w: geo.cam.w / srcW, h: geo.cam.h / srcH }
}

// Slide the gameplay rectangle: its centre moves by (dx, dy).
export function moveGame(twitch, dx, dy, srcW, srcH, canvasId) {
  const r = gameRect(twitch, srcW, srcH, canvasId)
  // (moving the window by hand switches "follow the action" off: the clipper's choice wins)
  return sanitizeTwitch({ ...twitch, focusX: clamp(r.x + r.w / 2 + dx, 0, 1), focusY: clamp(r.y + r.h / 2 + dy, 0, 1), gameFollow: false, gameManual: true })
}

// Drag the gameplay rectangle's bottom-right corner to (fx, fy): the centre stays, the zoom follows the new width.
export function resizeGame(twitch, fx, fy, srcW, srcH, canvasId) {
  const base = twitchGeometry({ ...sanitizeTwitch(twitch), gameZoom: 1, focusY: 0.5 }, srcW, srcH, canvasId).game
  const r = gameRect(twitch, srcW, srcH, canvasId)
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  const halfW = Math.max(0.02, Math.abs(fx - cx))
  const halfH = Math.max(0.02, Math.abs(fy - cy))
  // the rectangle keeps the panel's shape, so either distance can set the width: use the larger of the two
  const wFromW = halfW * 2
  const wFromH = (halfH * 2 * (base.w / base.h) * srcH) / srcW
  const newW = Math.max(wFromW, wFromH)
  const zoom = clamp(base.w / srcW / newW, 1, 3)
  return sanitizeTwitch({ ...twitch, focusX: clamp(cx, 0, 1), focusY: clamp(cy, 0, 1), gameZoom: zoom, gameFollow: false, gameManual: true })
}

// R164: drag one Podcast split panel: the picture follows the pointer, so the panel's box over the source moves the other way. `start` = both
// panels' boxes ([x, y, w, h] fractions) as they are when the drag begins; `dx` / `dy` = the pointer's move as fractions of the panel's whole
// source picture (stage px / media box size). Returns both boxes (the other one is pinned where it was, so nothing jumps).
export function dragDuoPanel(start, which, dx, dy) {
  return { ...start, [which]: moveCamBox(start[which], -dx, -dy) }
}

// ── Podcast split (R150): two panel boxes, each locked to its panel's shape ──
import { OUT_W as SPLIT_W, TOP_H as SPLIT_TOP_H, OUT_H as SPLIT_H, splitGeometry, splitPanelAspects } from './splitLayout.js'

export const SPLIT_ASPECT_TOP = SPLIT_W / SPLIT_TOP_H
export const SPLIT_ASPECT_BOTTOM = SPLIT_W / (SPLIT_H - SPLIT_TOP_H)
// R160: the two panels' shapes in any output size (a wide frame puts them side by side)
export const splitAspects = splitPanelAspects

// Drag a box's bottom-right corner to (fx, fy): the top-left stays, the box keeps the panel's shape and stays inside the frame.
export function resizeBoxToAspect(box, fx, fy, panelAspect, srcW, srcH) {
  const [x, y] = box
  let w = clamp(fx - x, 0.05, 1 - x)
  let h = (w * srcW) / (srcH * panelAspect)
  if (y + h > 1) { h = 1 - y; w = (h * srcH * panelAspect) / srcW }
  if (h < 0.05) { h = 0.05; w = (h * srcH * panelAspect) / srcW }
  return [x, y, Math.min(w, 1 - x), h]
}

// The two panels' crops as fractions of the frame: { top, bottom } (what the export will cut).
export function panelRects(settings, srcW, srcH, canvasId, t = 0) {
  const geo = splitGeometry(settings, srcW, srcH, t, canvasId)
  const frac = c => ({ x: c.x / srcW, y: c.y / srcH, w: c.w / srcW, h: c.h / srcH })
  return { top: frac(geo.top), bottom: frac(geo.bottom) }
}
