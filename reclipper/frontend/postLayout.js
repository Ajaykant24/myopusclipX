// Layout of a meme post (Posts.jsx) on the 1080x1350 canvas of the finished image, laid out like a
// Reel (Projects.jsx buildRepurposePreview / computeLogoPlacement / makeOverlayImage, at the Reels
// download's scale of 1080/405): the picture in the middle 80% of the width, the text on screen
// left-aligned above it, and the logo left-aligned above the text at two thirds of the picture's
// width, with the account-name watermark on the picture (accountWatermark.js).
//
// The page's preview and the downloaded image both come from this one layout: the overlay PNG it
// draws (text, logo, watermark) is shown in the preview and sent to the server for the download
// (backend/posts_router.js), and the picture box it computes is where the server places the picture.

import { overlayFont, overlayFontSpec, overlayRenderedSize } from './overlayFonts'
import { drawAccountWatermark } from './accountWatermark'

export const POST_W = 1080
export const POST_H = 1350
// The Reels stage is 405 px wide; its download is 1080.
const K = POST_W / 405
const PICTURE_MAX_W = Math.round(POST_W * 0.8) // VIDEO_SIDE_MARGIN_RATIO 0.10 each side
const PICTURE_MIN_W = 540
const TEXT_WIDTH_RATIO = 1 // the full picture width, like the Reels text on screen
const TEXT_PICTURE_GAP = Math.round(24 * K) // TEXT_VIDEO_GAP
const LOGO_TEXT_GAP = Math.round(33 * K) // LOGO_TEXT_GAP
const LOGO_WIDTH_RATIO = 1.4 / 3 // a third of the video's width x DEFAULT_LOGO_SCALE 1.4
const MARGIN = 40
// The overlay is drawn at the finished image's size: twice the layout (backend/posts_router.js
// OUT_SCALE), so text, logo and watermark stay sharp on high-density phone screens.
export const POST_OUTPUT_SCALE = 2
export const DEFAULT_POST_FONT_SIZE = Math.round(19 * K) // OVERLAY_FONT_SIZE

// Greedy word wrap with the canvas's own measurements; a single word wider than the line stays whole.
function wrapLines(ctx, text, maxWidth) {
  const lines = []
  for (const paragraph of String(text || '').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line)
        line = word
      } else {
        line = next
      }
    }
    if (line) lines.push(line)
  }
  return lines
}

// The part of the logo that isn't transparent, as fractions of its size (Projects.jsx
// measureVisibleBounds), so its visible edge lines up with the picture like on a Reel.
const boundsCache = new WeakMap()
function visibleBounds(img) {
  if (boundsCache.has(img)) return boundsCache.get(img)
  let result = { l: 0, t: 0, r: 1, b: 1 }
  try {
    const scale = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight, 1))
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0, w, h)
    const { data } = ctx.getImageData(0, 0, w, h)
    let minX = w, minY = h, maxX = -1, maxY = -1
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (data[(y * w + x) * 4 + 3] > 96) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    if (maxX >= 0) result = { l: minX / w, t: minY / h, r: (maxX + 1) / w, b: (maxY + 1) / h }
  } catch { /* unreadable: the whole image counts */ }
  boundsCache.set(img, result)
  return result
}

const scratch = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null

// Positions of everything on the canvas. picture = { w, h } of the polished picture; trim = { top,
// bottom } in % of its height. If it doesn't all fit, the picture narrows (the text re-wraps and the
// logo follows), down to PICTURE_MIN_W.
export function layoutPost({ text, fontSize, fontKey, logoImg, picture, trim }) {
  const size = overlayRenderedSize(fontKey, Math.max(24, Number(fontSize) || DEFAULT_POST_FONT_SIZE))
  const lineHeight = size * 1.25
  const lineGap = Math.round(size * 0.18)
  const keep = Math.max(0.2, 1 - (Number(trim?.top) || 0) / 100 - (Number(trim?.bottom) || 0) / 100)
  const aspect = (picture?.w || 1) / ((picture?.h || 1) * keep)
  const bounds = logoImg ? visibleBounds(logoImg) : null
  const logoAspect = logoImg ? (logoImg.naturalHeight || 1) / (logoImg.naturalWidth || 1) : 0

  const measure = pictureW => {
    let lines = []
    if (scratch && String(text || '').trim()) {
      scratch.font = overlayFontSpec(fontKey, size)
      lines = wrapLines(scratch, text, pictureW * TEXT_WIDTH_RATIO)
    }
    const textH = lines.length ? lines.length * lineHeight + (lines.length - 1) * lineGap : 0
    const logoW = bounds ? pictureW * LOGO_WIDTH_RATIO : 0
    const logoH = logoW * logoAspect
    const logoVisibleH = bounds ? (bounds.b - bounds.t) * logoH : 0
    const pictureH = pictureW / aspect
    const height = (bounds ? logoVisibleH + LOGO_TEXT_GAP : 0) + (lines.length ? textH + TEXT_PICTURE_GAP : 0) + pictureH
    return { lines, textH, logoW, logoH, pictureH, height }
  }

  let pictureW = PICTURE_MAX_W
  let m = measure(pictureW)
  while (m.height > POST_H - MARGIN * 2 && pictureW > PICTURE_MIN_W) {
    pictureW = Math.max(PICTURE_MIN_W, Math.round(pictureW * 0.98))
    m = measure(pictureW)
  }
  // Still too tall for a very tall picture: it gives up width until it fits the height.
  if (m.height > POST_H - MARGIN * 2) {
    const over = m.height - (POST_H - MARGIN * 2)
    pictureW = Math.max(160, (m.pictureH - over) * aspect)
    m = measure(pictureW)
  }

  const pictureX = Math.round((POST_W - pictureW) / 2 / 2) * 2
  let y = Math.round((POST_H - m.height) / 2)
  const out = { fontKey, fontSize: size, lineHeight, lineGap, lines: m.lines, logo: null, text: null, picture: null }
  if (bounds) {
    const visibleTop = y
    const logoY = visibleTop - bounds.t * m.logoH
    out.logo = { x: pictureX - bounds.l * m.logoW, y: logoY, w: m.logoW, h: m.logoH }
    y = visibleTop + (bounds.b - bounds.t) * m.logoH + LOGO_TEXT_GAP
  }
  if (m.lines.length) {
    out.text = { x: pictureX, y, w: pictureW * TEXT_WIDTH_RATIO, h: m.textH }
    y += m.textH + TEXT_PICTURE_GAP
  }
  out.picture = { x: pictureX, y: Math.round(y), w: Math.round(pictureW / 2) * 2, h: Math.round(m.pictureH / 2) * 2 }
  return out
}

// Dark text on a light background, white otherwise (blur backgrounds are darkened, so white).
export function postTextColor(bgType, bgColor) {
  if (bgType === 'white') return '#111111'
  if (bgType === 'custom' && /^#[0-9a-f]{6}$/i.test(bgColor || '')) {
    const [r, g, b] = [1, 3, 5].map(index => parseInt(bgColor.slice(index, index + 2), 16))
    return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111111' : '#ffffff'
  }
  return '#ffffff'
}

// The overlay of the finished post (transparent PNG data URL, 2160x2700): logo, text on screen and
// watermark, from layoutPost's positions, drawn the way a Reel's overlay is (plain text, top
// baseline, left-aligned).
export function drawPostOverlay({ layout, textColor, logoImg, watermarkText }) {
  const canvas = document.createElement('canvas')
  canvas.width = POST_W * POST_OUTPUT_SCALE
  canvas.height = POST_H * POST_OUTPUT_SCALE
  const ctx = canvas.getContext('2d')
  // Everything below is in layout units (1080x1350).
  ctx.scale(POST_OUTPUT_SCALE, POST_OUTPUT_SCALE)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  if (layout.logo && logoImg) ctx.drawImage(logoImg, layout.logo.x, layout.logo.y, layout.logo.w, layout.logo.h)

  if (layout.text) {
    ctx.font = overlayFontSpec(layout.fontKey, layout.fontSize)
    ctx.fillStyle = textColor
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    layout.lines.forEach((line, index) => {
      ctx.fillText(line, layout.text.x, layout.text.y + index * (layout.lineHeight + layout.lineGap))
    })
  }

  drawAccountWatermark(ctx, watermarkText, layout.picture, overlayFont(layout.fontKey).stack)
  return canvas.toDataURL('image/png')
}
