// The account-name watermark (the name saved on the Post page or in Profile): small, centred near
// the bottom of the video or picture, white and see-through with a soft shadow, so it reads on any
// footage without covering the content. One look for posts (postLayout.js) and Reels (the card
// download in Projects.jsx, the editor's export and preview).

import { loadDefaultWatermark } from './lib/client'

const SIZE_RATIO = 0.032
const MIN_SIZE_PX = 20
const OPACITY = 0.42
const BOTTOM_RATIO = 0.05

export function accountWatermarkText() {
  return String(loadDefaultWatermark().text || '').trim()
}

// Size and centre of the watermark for a frame { x, y, w, h } (in any unit).
function placement(frame, minSize) {
  const size = Math.max(minSize, frame.w * SIZE_RATIO)
  return { size, x: frame.x + frame.w / 2, y: frame.y + frame.h - frame.h * BOTTOM_RATIO - size / 2 }
}

// The frame to place the watermark in when a bottom text (second text on screen) sits over the
// video's lower part: the frame ends where that text starts, so the watermark moves up above it
// instead of under the text. blockTop in the same units as frame; null = no bottom text.
export function watermarkFrameAbove(frame, blockTop) {
  if (blockTop == null || !(blockTop < frame.y + frame.h)) return frame
  return { ...frame, h: Math.max(frame.h * 0.2, blockTop - 4 - frame.y) }
}

// Draws it on a canvas; frame is in that canvas's pixels.
export function drawAccountWatermark(ctx, text, frame, fontStack) {
  const value = String(text || '').trim()
  if (!value || !frame || !(frame.w > 0)) return
  const { size, x, y } = placement(frame, MIN_SIZE_PX)
  ctx.save()
  ctx.font = `600 ${size}px ${fontStack}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.globalAlpha = OPACITY
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
  ctx.shadowBlur = size / 5
  ctx.shadowOffsetY = Math.max(1, size / 20)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(value, x, y)
  ctx.restore()
}

// The same as CSS for a DOM preview: frame in stage px, `scale` = download px per stage px (so the
// minimum size matches the download's).
export function accountWatermarkStyle(frame, scale, fontStack) {
  const { size, y } = placement(frame, MIN_SIZE_PX / scale)
  return {
    position: 'absolute',
    left: frame.x,
    width: frame.w,
    top: y - size / 2,
    height: size,
    lineHeight: `${size}px`,
    textAlign: 'center',
    fontFamily: fontStack,
    fontWeight: 600,
    fontSize: size,
    color: '#ffffff',
    opacity: OPACITY,
    textShadow: `0 ${Math.max(1, size / 20)}px ${size / 5}px rgba(0, 0, 0, 0.55)`,
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    userSelect: 'none',
  }
}
