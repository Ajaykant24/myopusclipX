// The Blur background's layout (Round 115): the video full width with a slow zoom (the zoom is the
// server's, backend/main.js BLUR_*), the text on screen floating on the blurred background just
// above it, and the text + video stack centred a little above the middle. No logo and no bottom
// text while the background is Blur; the account watermark and subtitles follow the video as usual.
// editor.jsx and Projects.jsx (card preview and download) both use this, so they place everything
// identically. All sizes are stage px (405 x 720; the export is 1080 x 1920).

import { blurSigma } from './blurBackground'

// Shape ("Video shape" in the Ratio tab). 'auto' keeps the source's aspect between 4:5 (tall) and
// 4:3 (wide): a 16:9 source is cut to 4:3 at its centre (ANCHOR 0.5), so it is taller on a phone and
// loses only the edges. The others force that shape; 'exact' is the source's own aspect (kept
// between 3:4 and 2:1 so there is always room for the text).
export const BLUR_MIN_ASPECT = 4 / 5
export const BLUR_MAX_ASPECT = 4 / 3
export const BLUR_ANCHOR = 0.5
export const BLUR_SHAPES = [
  { id: 'auto', label: 'Auto' },
  { id: '1:1', label: '1:1', aspect: 1 },
  { id: '4:5', label: '4:5', aspect: 4 / 5 },
  { id: '4:3', label: '4:3', aspect: 4 / 3 },
  { id: '16:9', label: '16:9', aspect: 16 / 9 },
  { id: 'exact', label: 'Exact' },
]
// The video's width can go down to half the screen (Instagram zooms Reels, so a clipper may want
// it narrower from the sides) and never past the screen's width.
export const BLUR_MIN_SCALE = 0.5
export const BLUR_MAX_SCALE = 1
// Gap between the bottom of the text and the top of the video (40 export px).
export const BLUR_TEXT_VIDEO_GAP = 15
// The whole stack sits this far above true centre; negative = below it (the video then sits a little
// lower than the middle, which the owner prefers: -10 is about 67 export px below true centre).
export const BLUR_STACK_LIFT = -10
// The text's block width: 90% of the width (972 export px), centred.
export const BLUR_TEXT_WIDTH_RATIO = 0.9

// The Video scale slider's value as the Blur video's width factor.
export function blurWidthScale(scale) {
  const value = Number(scale)
  return Math.min(BLUR_MAX_SCALE, Math.max(BLUR_MIN_SCALE, Number.isFinite(value) && value > 0 ? value : 1))
}

// The aspect (width / height) a shape asks for, or null for 'auto'.
export function blurShapeAspect(shape, sourceAspect) {
  if (shape === 'exact') return Math.min(2, Math.max(0.75, Number(sourceAspect) > 0 ? Number(sourceAspect) : 16 / 9))
  const found = BLUR_SHAPES.find(item => item.id === shape)
  return found?.aspect || null
}

// The video box for a source of this aspect (width / height): the media box the whole source is
// scaled to, and where the visible frame sits inside it (insets). The frame is stageW x the width
// scale wide; its position comes from blurStack and is centred sideways.
export function blurVideoBox(stageW, sourceAspect, { widthScale = 1, shape = 'auto' } = {}) {
  const aspect = Number(sourceAspect) > 0 ? Number(sourceAspect) : 16 / 9
  const target = blurShapeAspect(shape, aspect) || Math.min(BLUR_MAX_ASPECT, Math.max(BLUR_MIN_ASPECT, aspect))
  const w = stageW * blurWidthScale(widthScale)
  const h = w / target
  if (aspect > target) {
    // Wider than the shape: the sides are cut.
    const mediaH = h
    const mediaW = h * aspect
    return { w, h, mediaW, mediaH, insetL: (mediaW - w) * BLUR_ANCHOR, insetT: 0 }
  }
  // Taller than the shape: the top and bottom are cut.
  const mediaW = w
  const mediaH = w / aspect
  return { w, h, mediaW, mediaH, insetL: 0, insetT: (mediaH - h) / 2 }
}

// Where the text block and the video go: the stack (text, gap, video) centred vertically and lifted,
// then moved by `offsetY` (the clipper's up/down move). textHeight 0 (no text) leaves out the gap too.
// `bottomHeight` is a bottom text under the video (R142), part of the stack so it stays centred.
export function blurStack(stageH, textHeight, videoHeight, offsetY = 0, bottomHeight = 0) {
  const gap = textHeight > 0 ? BLUR_TEXT_VIDEO_GAP : 0
  const total = textHeight + gap + videoHeight + (bottomHeight > 0 ? BLUR_TEXT_VIDEO_GAP + bottomHeight : 0)
  const top = Math.max(8, (stageH - total) / 2 - BLUR_STACK_LIFT + (Number(offsetY) || 0))
  return { textY: top, videoY: top + textHeight + gap }
}

// The editor's and the card's preview of the blurred background: the video cover-scaled, drawn
// larger than the stage so the blur has no soft edges (at least 10%, more for a stronger blur),
// blurred like the download (the strength curve of blurBackground.js, scaled to the 405-wide stage),
// darker and a little more saturated. MUST match the server's BLUR_* background (backend/main.js).
export function blurPreviewStyle(strength, stageW = 405) {
  const sigma = blurSigma(strength)
  return {
    transform: `scale(${Math.max(1.1, 1 + (4 * sigma) / 1080).toFixed(3)})`,
    filter: `blur(${((sigma * stageW) / 1080).toFixed(1)}px) brightness(0.78) saturate(1.3)`,
  }
}
