// ── PROJECTS MANAGER BOARD: Projects.jsx ──
// - Purpose: This is your projects folder library dashboard page.
// - Features: 
//   1. Displays completed and active background processing clips side-by-side using Bento Grids.
//   2. Calculates math scaling between small preview displays (720px high) and high-res MP4 video output (1920px high).
//   3. Builds transparent title hook PNG overlay images on-the-fly inside the browser using HTML5 Canvas.
//   4. Supports multi-selection checkboxes for batch bulk-deletion.
// - Editing Tip: If you want to customize titles, warning descriptions in the delete dialog, or search box placeholders, look at the returned JSX layout at the bottom of this file.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cropTag, expandBoxForCrop, layoutSize, sourceCrop, sourceCropCoverStyle, sourceCropVideoStyle } from './sourceCrop'
import { BLUR_TEXT_VIDEO_GAP, blurPreviewStyle, blurStack, blurVideoBox } from './blurLayout'
import { blurShiftX, blurShiftY } from './blurShift'
import { drawFloatingText, floatingSizeFactor, floatingVisibleWidth, layoutFloatingText } from './floatingText'
import { blockLeftFromAnchor, clampBlockLeft, textTopAboveVideo, validTextPos } from './textPlacement'
import { TWITCH_BOTTOM_TEXT_MARGIN, bottomTextPlacement, boxPaint, formatHasBottomText, isAutoClip, clipFormat, clipperTextDefaults, isDuoFormat, isRedditFormat, isSpeakerFormat, isTwitchFormat, redditTextPaint, textBlockWidth, withClipperFormat } from './formats'
import { DEFAULT_CANVAS, normalize as canvasNormalize, stage as canvasStage } from './canvas'
import { SPLIT_VIDEO_TRANSFORM, sanitizeSplitChoice, splitSettings, splitStage, splitTextY } from './splitLayout'
import { followAspect, followGeometry, followLeft, followPayload, followSettings, followVideoStyle } from './followPeople'
import { SPEAKER_VIDEO_TRANSFORM, sanitizeSpeakerChoice, speakerFitStage, speakerSettings, speakerStage, speakerTextY } from './speakerLayout'
import { TWITCH_TEXT_SIZE, TWITCH_VIDEO_TRANSFORM, gameTrackFromEngine, sanitizeTwitch, twitchTextY, twitchStage } from './twitchLayout'
import { captionKitFromEdits, captionKitPayload } from './captionKit'
import { accountWatermarkText, drawAccountWatermark, watermarkFrameAbove } from './accountWatermark'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, API_BASE, resolveUrl, scopedKey, resolveLogoValue, SETTINGS_SYNCED_EVENT, setServerDefaultLogo, fetchProjectLibrary, fetchFaceTrack, fetchActionTrack, fetchSpeakerSwitch, expandProjectLogos, LOGO_REF_PREFIX, campaignDeclinedNote, variationForClip, loadDefaultTextSize, loadDefaultRedWordsEnabled, loadDefaultKeyWordColor } from './lib/client'
import { soundEffectsForExport } from './soundEffects'
import { progressBarForExport } from './progressBar'
import {
  DEFAULT_OVERLAY_FONT,
  overlayFont,
  overlayFontSpec,
  overlayRenderedSize,
  useOverlayFontReady,
} from './overlayFonts'
import { capitalizeKeyWords, drawHighlightedLine, effectiveRedWords, highlightSet, isKeyWordColorId, keyWordHex } from './highlightWords'

// ── PREVIEW CANVAS CONSTANTS (COORDINATES SYSTEM) ──
// - Purpose: Defines strict size boundaries for the mobile simulator mockups on this page.
const STAGE_W = 405             // Width of the mobile preview simulator stage
const STAGE_H = 720             // Height of the mobile preview simulator stage
const EXPORT_H = 1920           // Standard high-def vertical video height
const EXPORT_SCALE = EXPORT_H / STAGE_H // Scaler multiplier (~2.66x) to upscale coordinates for FFmpeg exports

// Rounded canvas corners, so posted clips read as separated cards in the
// Instagram grid instead of hard rectangles butting against their neighbours.
// A fraction of the stage width, multiplied by the same scale as everything else
// here, so the on-screen preview and the 1080-wide export round by the same
// visual amount.
const CORNER_RADIUS_RATIO = 0.04


// The exact colours main.js paints the export canvas with. They have to match to
// the byte: the corner wedges below are drawn over that canvas, and a near-miss
// (the card used to assume #0a0a0f while the backend paints #0f1116) shows up as
// a seam instead of a clean corner. Keep in sync with main.js's colorHex block.
// The colour the canvas's four corners are painted, whatever the clip's own
// background is. Pure black, because on Instagram's dark feed a black corner
// reads as though the corner was cut away — which is the whole point.
//
// A video file has no alpha and Instagram strips transparency from uploads, so
// a corner cannot actually be removed; every rounded-corner Reels template works
// by painting it. Earlier attempts here filled the corner with the clip's own
// background colour, which is background-on-background and therefore invisible.
// Deliberately NOT tied to the background, for that reason.
const CANVAS_CORNER_COLOR = '#000000'

// Rounds the corners of the VIDEO's rectangle, not the whole canvas.
//
// Rounding the canvas was the first attempt and it is invisible: the video sits
// in a box inside a 1080x1920 canvas, so unless the clip is exactly 9:16 those
// canvas corners are already background and filling them changes nothing.
// Rounding the video's own rect instead reads as a rounded card sitting on the
// background, which works letterboxed or full-bleed.
//
// Painted into the overlay PNG that ffmpeg already composites, so it costs no
// extra encode and no new filter. arcTo rather than the newer roundRect: this has
// to work on the older mobile Safari versions the clippers actually use.
// `bleed` extends the outer edge outward without moving the rounded edge. The
// video's real rectangle in the export is placed by ffmpeg with truncated, even
// numbers, so it can sit a pixel or two off from where this mask is drawn — and
// the uncovered sliver reads as the square corner of the original rectangle
// poking out past the curve. Painting a little wider than the box swallows that,
// and lands on background either way.
function paintRoundedCorners(ctx, rect, radius, fillColor, bleed = 0) {
  if (!rect || !(radius > 0) || !fillColor) return
  const { x, y, w, h } = rect
  if (!(w > 0) || !(h > 0)) return
  const r = Math.min(radius, w / 2, h / 2)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x - bleed, y - bleed, w + bleed * 2, h + bleed * 2)
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
  // even-odd leaves only the ring between the rect and its rounded version.
  ctx.fillStyle = fillColor
  ctx.fill('evenodd')
  ctx.restore()
}
const DEFAULT_CROP_RATIO = 'original'
// ── These constants MUST match frontend/editor.jsx so the card preview and the
//    editor preview lay out overlay text identically. ──
const PREVIEW_VERTICAL_SHIFT = 50     // Vertical adjustment pixels to position the video inside the frame
const EXACT_CROP_VERTICAL_SHIFT = 45  // Vertical shift used for the "Exact" (original) ratio
// Left/right margin the video box keeps inside the stage — the framed-card look.
// MUST match editor.jsx.
const VIDEO_SIDE_MARGIN_RATIO = 0.10
// Smallest gap kept between the hook text and the top of the canvas, so an
// unusually tall clip can never push the text off the top edge.
const TEXT_EDGE_PADDING = 12
const TEXT_VIDEO_GAP = 24             // Distance in pixels between the text overlay box and the video card
// Gap between the video and the bottom text under it. Must match SUBTITLE_VIDEO_GAP in editor.jsx.
const CAPTION2_VIDEO_GAP = 18
// Logo defaults, mirroring editor.jsx: 140% of the base size, its visible bottom edge this far above
// the overlay text, its visible left edge flush with the cropped video's left side.
const DEFAULT_LOGO_SCALE = 1.4
const LOGO_TEXT_GAP = 33
const OVERLAY_FONT_SIZE = 19          // Editor default font size (renderedFontSize) for overlay text
const EXACT_CROP_RATIO = 'Exact'      // Sentinel label for the source/original aspect ratio

// HELPER: Keeps any number strictly locked between a minimum and maximum value
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

// HELPER: Picks a readable overlay text color for a given canvas background.
// - White background -> black text; custom color -> black/white by luminance; otherwise white.
// Same threshold as editor.jsx isDarkHexColor.
function isDarkHex(value) {
  const hex = String(value || '').replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return false
  const [r, g, b] = [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16))
  return (r * 299 + g * 587 + b * 114) / 1000 < 90
}

function overlayTextColor(bgType, bgColor) {
  if (bgType === 'white') return '#000000'
  if (bgType === 'custom') {
    const hex = String(bgColor || '#000000').replace('#', '')
    const r = parseInt(hex.slice(0, 2), 16) || 0
    const g = parseInt(hex.slice(2, 4), 16) || 0
    const b = parseInt(hex.slice(4, 6), 16) || 0
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return luminance > 0.6 ? '#000000' : '#ffffff'
  }
  return '#ffffff'
}

// ── UTILITY DATA FORMATTERS ──

function formatDate(iso) {
  // Purpose: Converts server timestamp dates (e.g. 2026-05-28...) into readable dates (e.g. "May 28, 2026")
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

// HELPER: Cleans overlay text exactly like the editor (frontend/editor.jsx cleanOverlayText).
// Strips straight/curly quotes, collapses whitespace, and capitalizes the first letter so the
// card never shows the raw AI hook with leftover quotes/spacing.
function cleanOverlayText(value) {
  const cleaned = String(value || '')
    .replace(/["“”]/g, '')
    // No full stops on screen, ever — except a decimal point between digits (3.5). Done with a
    // callback rather than a lookbehind, which older iPhone Safari can't parse.
    .replace(/\./g, (dot, index, text) => (/\d/.test(text[index - 1] || '') && /\d/.test(text[index + 1] || '') ? dot : ''))
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

function getOverlayMeasureContext() {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  return canvas.getContext('2d')
}

// HELPER: Pixel-accurate line wrapping — identical logic to the editor's wrapText so the card
// breaks lines at the same place the editor preview does (instead of a naive character count).
function wrapText(value, maxWidth = 260, fontSize = OVERLAY_FONT_SIZE, fontKey = DEFAULT_OVERLAY_FONT) {
  const text = cleanOverlayText(value)
  const words = text.split(' ').filter(Boolean)
  if (!words.length) return []

  const ctx = getOverlayMeasureContext()
  const safeMaxWidth = Math.max(80, Number(maxWidth) || 260)
  const safeFontSize = clamp(Number(fontSize) || OVERLAY_FONT_SIZE, 14, 64)
  // Measured in the SELECTED font: line breaks come from these widths, so
  // measuring in one font and painting in another would wrap to the wrong places.
  const font = overlayFontSpec(fontKey, safeFontSize)
  if (ctx) ctx.font = font

  const measure = line => {
    if (ctx) return ctx.measureText(line).width
    return line.length * safeFontSize * 0.52
  }

  const lines = []
  let line = ''
  words.forEach(word => {
    const testLine = line ? `${line} ${word}` : word
    if (measure(testLine) <= safeMaxWidth) {
      line = testLine
      return
    }
    if (line) {
      lines.push(line)
      line = ''
    }
    if (measure(word) <= safeMaxWidth) {
      line = word
      return
    }
    // Very long single words are split only as a safety fallback.
    let chunk = ''
    Array.from(word).forEach(char => {
      const testChunk = `${chunk}${char}`
      if (measure(testChunk) <= safeMaxWidth) {
        chunk = testChunk
      } else {
        if (chunk) lines.push(chunk)
        chunk = char
      }
    })
    line = chunk
  })
  if (line) lines.push(line)
  return lines
}

// ASPECT RATIO SPECIFICATIONS DATABASE (matches editor.jsx RATIOS)
const RATIO_DIMS = {
  '3:2': [3, 2],
  '9:16': [9, 16],
  '2:3': [2, 3],
  '3:4': [3, 4],
  '16:9': [16, 9],
  '1:1': [1, 1],
  '4:5': [4, 5],
  '4:3': [4, 3],
  '21:9': [21, 9],
}

// Normalizes a raw ratio value to an editor-style label ('Exact', '9:16', …) or '' if unknown.
function normalizeRatio(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (raw.toLowerCase() === 'original' || raw.toLowerCase() === 'exact') return EXACT_CROP_RATIO
  return RATIO_DIMS[raw] ? raw : ''
}

// Mirrors editor.jsx inferClipRatio: figures out which aspect ratio a clip was exported with.
// `edits` (normally pickFresherEdits(clip)) is checked first since it can hold a
// freshly-saved ratio change that clip.editor_payload itself might not reflect yet.
function inferClipRatio(clip, edits) {
  const candidates = [
    edits?.ratio,
    clip?.crop_ratio,
    clip?.cropRatio,
    clip?.output_ratio,
    clip?.outputRatio,
    clip?.editor_payload?.crop_ratio,
    clip?.editor_payload?.cropRatio,
    clip?.editor_payload?.output_ratio,
    clip?.editor_payload?.outputRatio,
  ]
  for (const candidate of candidates) {
    const ratio = normalizeRatio(candidate)
    if (ratio) return ratio
  }
  return EXACT_CROP_RATIO
}

// Used by the direct-download call — maps the inferred ratio back to the backend's expectation.
function getClipRatio(clip) {
  const ratio = inferClipRatio(clip, pickFresherEdits(clip))
  return ratio === EXACT_CROP_RATIO ? 'original' : ratio
}

function getExactCropRatio(clip) {
  const width = Number(clip?.canvas_w || clip?.crop_w || clip?.source_w || 0)
  const height = Number(clip?.canvas_h || clip?.crop_h || clip?.source_h || 0)
  if (width > 0 && height > 0) return { w: width, h: height }
  return { w: 3, h: 2 }
}

// Mirrors editor.jsx getPreviewBox: the video box keeps a fixed side margin and is vertically
// centered with a small shift, so the card and the editor place the video identically.
function getPreviewBox(clip, edits, STAGE_H = 720) {
  const label = inferClipRatio(clip, edits)
  const sourceRatio = label === EXACT_CROP_RATIO
    ? getExactCropRatio(clip)
    : (() => { const [w, h] = RATIO_DIMS[label] || [9, 16]; return { w, h } })()
  const verticalShift = label === EXACT_CROP_RATIO ? EXACT_CROP_VERTICAL_SHIFT : PREVIEW_VERTICAL_SHIFT
  let w = STAGE_W * (1 - VIDEO_SIDE_MARGIN_RATIO * 2)
  let h = w * (sourceRatio.h / sourceRatio.w)
  // Insurance for an unusually tall source: the side margin keeps normal ratios
  // well inside the stage, but a very tall crop could still exceed the height, in
  // which case height binds and the video centres horizontally instead of being
  // cut off at the bottom.
  if (h > STAGE_H) {
    h = STAGE_H
    w = h * (sourceRatio.w / sourceRatio.h)
  }
  return {
    l: (STAGE_W - w) / 2,
    // Keep the nudge only where there is slack, and never let it push the video
    // past either edge — at full width a 9:16 clip fills the height exactly, and
    // the old unclamped shift would have hung 39px off the bottom.
    t: Math.max(0, Math.min(STAGE_H - h, (STAGE_H - h) / 2 + verticalShift)),
    w,
    h,
  }
}

// Reads per-clip edits cached by the editor (localStorage), so the card reflects
// edits even before the backend persists editor_payload on the clip.
function cachedClipEdits(clip) {
  const id = clip?.clip_id
  if (!id || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(`rc_edits_${id}`)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

// clip.editor_payload can be stale (e.g. a save that silently failed
// server-side, or a device that simply hasn't refetched since a newer edit
// landed elsewhere), while the local rc_edits_<id> cache is always the most
// recent thing THIS device actually wrote. When both carry the editedAt
// stamp editor.jsx now writes (see editor.jsx's withEditVersion), prefer
// whichever is actually newer. Data from before this change (or from a
// device that never cached locally) has no stamp on one or both sides — in
// that case, keep the old backend-preferred behavior so nothing regresses.
// A missing stamp counts as oldest: a clip's starting payload (set by the server
// at generation) has none, and it used to win over a stamped local edit made
// since, so the card kept showing the clip as generated.
export function pickFresherEdits(clip) {
  const backend = clip?.editor_payload || null
  const cached = cachedClipEdits(clip)
  const backendVersion = Number(backend?.editedAt) || 0
  const cachedVersion = Number(cached?.editedAt) || 0
  if (cached && cachedVersion > backendVersion) return withClipperFormat(cached, clip)
  return backend || withClipperFormat(cached, clip) || {}
}

// A crop made in the editor: the frame shows part of a larger zoomed video. Same
// geometry as the export (scale the video to the media box, then cut the frame
// out at the insets). Nothing extra when there's no crop.
function videoCropStyle(box) {
  if (!box?.mediaW || !box?.mediaH) return undefined
  if (box.mediaW <= box.w + 0.5 && box.mediaH <= box.h + 0.5 && !box.insetL && !box.insetT) return undefined
  return {
    position: 'absolute',
    width: `${(box.mediaW / box.w) * 100}%`,
    height: `${(box.mediaH / box.h) * 100}%`,
    left: `${(-(box.insetL || 0) / box.w) * 100}%`,
    top: `${(-(box.insetT || 0) / box.h) * 100}%`,
    maxWidth: 'none',
  }
}

// The editor's own saved layout (editor.jsx editorPayloadData.layout): where the
// video frame, crop, text, logo and subtitle actually are on the stage. Used
// whenever it was saved for the ratio the clip has now, so the card and its
// Download match the editor exactly (drags, crop, offset sliders included).
function savedLayout(clip, edits) {
  const layout = edits?.layout
  if (!layout?.video || !(layout.video.w > 0) || !(layout.video.h > 0)) return null
  return normalizeRatio(layout.ratio) === inferClipRatio(clip, edits) ? layout : null
}

function buildRepurposePreview(clip, faceTrack = null, switchData = null, actionTrack = null) {
  // Purpose: Packages the overlay layout using the SAME math as the editor's default (un-dragged)
  // view, so the card preview matches editor.jsx exactly: cleaned text, pixel-accurate wrapping,
  // fixed font size, and text anchored just above the video box.
  const edits = pickFresherEdits(clip)
  // R150: the output size (canvas.js; every format but Meme takes any size, R160). Shadows the 9:16 defaults for everything below.
  const format0 = clipFormat(edits, clip)
  const canvasEff = canvasNormalize(edits.canvas ?? clip?.canvas)       // R160: Twitch and the Podcast split take any output size now
  const { h: STAGE_H, scale: EXPORT_SCALE } = canvasStage(canvasEff)
  const rawText = edits.custom_text
    ?? edits.customText
    ?? clip?.custom_text
    ?? clip?.overlay_texts?.[0]
    ?? clip?.hook
    ?? ''
  const text = cleanOverlayText(rawText)
  const layout = savedLayout(clip, edits)
  // Blur background: the video's full-width layout (blurLayout.js, same as editor.jsx). Its
  // vertical place is set below, once the text's height is known.
  // The clip's format (formats.js): the layout follows it, never the background.
  const isRedditLayout = isRedditFormat(clipFormat(edits, clip))
  // The Twitch format (twitchLayout.js): facecam panel on top, gameplay panel below; text like Reddit's, no logo or bottom text.
  const isTwitchLayout = isTwitchFormat(clipFormat(edits, clip))
  // The Speaker format (speakerLayout.js): a 9:16 crop that follows the face; fills the screen like Twitch.
  const isSpeakerLayout = isSpeakerFormat(clipFormat(edits, clip))
  // The Podcast split (splitLayout.js): two people stacked; fills the screen like Twitch.
  const isDuoLayout = isDuoFormat(clipFormat(edits, clip))
  const isFillLayout = isTwitchLayout || isSpeakerLayout || isDuoLayout
  const isCanvasLayout = isRedditLayout || isTwitchLayout || isSpeakerLayout || isDuoLayout
  // Same as editor.jsx: the frame is stage width x the Video scale (50-100%) in the chosen shape, the
  // source cut to it at the centre, the clipper's crop on top of that cut, centred sideways.
  const blurVtx = edits.vtx || {}
  const blurSourceRatio = getExactCropRatio(clip)
  // R163: the gameplay window follows the action track (unless the clipper moved it by hand); the card shows it at the start of the clip
  const twitchCfg = isTwitchLayout ? sanitizeTwitch({ ...(edits.twitch ?? clip?.twitch), gt: (edits.twitch ?? clip?.twitch)?.gameFollow === false ? null : gameTrackFromEngine(actionTrack) }) : null
  const twitchPanels = isTwitchLayout
    ? twitchStage(twitchCfg, Number(clip?.source_w) > 0 ? Number(clip.source_w) : blurSourceRatio.w, Number(clip?.source_h) > 0 ? Number(clip.source_h) : blurSourceRatio.h, STAGE_W / canvasStage(canvasEff).exportW, canvasEff)
    : null
  // R162: Speaker follow and the Podcast split work on the smart-cropped picture (layoutSize = the crop's size, else the file's)
  const fillSize = layoutSize(clip, isSpeakerLayout || isDuoLayout, Number(clip?.source_w) > 0 ? Number(clip.source_w) : blurSourceRatio.w, Number(clip?.source_h) > 0 ? Number(clip.source_h) : blurSourceRatio.h)
  const duoSrcW = fillSize.w
  const duoSrcH = fillSize.h
  const duoChoice = sanitizeSplitChoice(edits.split2 ?? clip?.split2)
  const duoGraph = isDuoLayout ? splitSettings(duoChoice, faceTrack, duoSrcW, duoSrcH, canvasEff) : null
  const duoPanels = isDuoLayout ? splitStage(duoGraph, duoSrcW, duoSrcH, STAGE_W / canvasStage(canvasEff).exportW, 0, canvasEff) : null
  const topPanel = isTwitchLayout ? { ...twitchPanels.camPanel, media: twitchPanels.camMedia } : isDuoLayout ? { ...duoPanels.topPanel, radius: 0, media: duoPanels.topMedia } : null
  const speakerChoice = sanitizeSpeakerChoice(edits.speaker ?? clip?.speaker)
  const speakerGraph = isSpeakerLayout ? speakerSettings(speakerChoice, faceTrack, switchData) : null
  const speakerBars = isSpeakerLayout && speakerChoice.fit === 'bars'
  const speakerBox = speakerBars
    ? speakerFitStage(fillSize.w, fillSize.h, STAGE_W, STAGE_H)
    : isSpeakerLayout
    ? speakerStage(speakerGraph, fillSize.w, fillSize.h, STAGE_W, 0, STAGE_W / STAGE_H)
    : null
  const blurBox = isRedditLayout
    ? blurVideoBox(STAGE_W, blurSourceRatio.w / blurSourceRatio.h, { widthScale: blurVtx.scale ?? 1, shape: edits.blurShape ?? 'auto' })
    : null
  let blurVideoBoxFrame = null
  if (isRedditLayout) {
    const crop = edits.cropInsets || {}
    const minFrame = 40
    const cropL = clamp(Number(crop.l) || 0, 0, Math.max(0, blurBox.w - minFrame))
    const cropT = clamp(Number(crop.t) || 0, 0, Math.max(0, blurBox.h - minFrame))
    const cropR = clamp(Number(crop.r) || 0, 0, Math.max(0, blurBox.w - minFrame - cropL))
    const cropB = clamp(Number(crop.b) || 0, 0, Math.max(0, blurBox.h - minFrame - cropT))
    const insetL = blurBox.insetL + cropL
    const insetT = blurBox.insetT + cropT
    const insetR = (blurBox.mediaW - blurBox.w - blurBox.insetL) + cropR
    const insetB = (blurBox.mediaH - blurBox.h - blurBox.insetT) + cropB
    const frameW = blurBox.mediaW - insetL - insetR
    const frameH = blurBox.mediaH - insetT - insetB
    blurVideoBoxFrame = { l: (STAGE_W - frameW) / 2 + blurShiftX(blurVtx, frameW, STAGE_W), t: 0, w: frameW, h: frameH, mediaW: blurBox.mediaW, mediaH: blurBox.mediaH, insetL, insetT }
  }
  const videoBox = isDuoLayout
    ? { l: duoPanels.botPanel.left, t: duoPanels.botPanel.top, w: duoPanels.botPanel.w, h: duoPanels.botPanel.h, mediaW: duoPanels.botMedia.w, mediaH: duoPanels.botMedia.h, insetL: duoPanels.botMedia.offX, insetT: duoPanels.botMedia.offY }
    : isSpeakerLayout
    ? { l: 0, t: 0, w: STAGE_W, h: STAGE_H, mediaW: speakerBox.mediaW, mediaH: speakerBox.mediaH, insetL: speakerBox.offX, insetT: speakerBox.offY }
    : isTwitchLayout
    ? { l: twitchPanels.gamePanel.left, t: twitchPanels.gamePanel.top, w: twitchPanels.gamePanel.w, h: twitchPanels.gamePanel.h, mediaW: twitchPanels.gameMedia.w, mediaH: twitchPanels.gameMedia.h, insetL: twitchPanels.gameMedia.offX, insetT: twitchPanels.gameMedia.offY }
    : isRedditLayout
    ? blurVideoBoxFrame
    : layout
    ? {
      l: layout.video.x, t: layout.video.y, w: layout.video.w, h: layout.video.h,
      mediaW: layout.video.mediaW ?? layout.video.w, mediaH: layout.video.mediaH ?? layout.video.h,
      insetL: layout.video.insetL ?? 0, insetT: layout.video.insetT ?? 0,
    }
    : getPreviewBox(clip, edits, STAGE_H)
  // A Clipper clip starts with Box, centred, size 17 (Twitch 22) until the clipper chose otherwise (R140, formats.js).
  const clipperDefaults = clipperTextDefaults(clip, clipFormat(edits, clip))
  // Reddit centres its text until an alignment was chosen (editor.jsx textAlignSet).
  const align = edits.textAlignSet
    ? (edits.textAlign ?? edits.text_align ?? clip?.text_align ?? 'left')
    : clipperDefaults || isCanvasLayout ? 'center' : (edits.textAlign ?? edits.text_align ?? clip?.text_align ?? 'left')
  // The clip's saved overlay font, so the card preview matches what downloads.
  const fontKey = edits.fontKey ?? clip?.font_key ?? DEFAULT_OVERLAY_FONT

  // Read all edits: text, styling, background — not just text
  //
  // The editor saves these four as camelCase (editorPayloadData in editor.jsx:
  // bgType, bgCustomColor, textColor, fontSize), so a snake_case-only read here
  // never matched and silently fell through to the clip's original
  // generation-time values on every device, always — the card preview and any
  // download from it both showed a background/color/size the editor never
  // actually had. Check both spellings, same as textAlign/text_align above.
  const bgType = edits.bgType ?? edits.background_type ?? clip?.background_type ?? 'black'
  const bgCustomColor = edits.bgCustomColor ?? edits.background_color ?? clip?.background_color ?? '#111827'
  // The editor's blur slider (0-100), saved as blurStrength. Without a saved value, the strength
  // picked on the Create page (blur_opacity 0-1), which is also what the editor opens with.
  const savedBlur = edits.blurStrength == null ? NaN : Number(edits.blurStrength)
  const blurStrength = clamp(Number.isFinite(savedBlur) ? savedBlur : Math.round(Number(clip?.blur_opacity ?? 0.5) * 100), 0, 100)
  const textColor = edits.textColor ?? edits.text_color ?? clip?.text_color ?? '#ffffff'
  // Same rule as editor.jsx: Profile's text size (16 unless changed) unless the clipper chose a
  // size for this clip with the editor's Size slider (fontSizeSet). The bottom text uses it too.
  const fontSize = edits.fontSizeSet && Number(edits.fontSize) > 0 ? Number(edits.fontSize) : clipperDefaults ? clipperDefaults.size : isTwitchLayout ? TWITCH_TEXT_SIZE : loadDefaultTextSize()

  const renderedFontSize = clamp(fontSize, 14, 64)
  // Correct for the chosen face running wider than SF Pro, so the card wraps at
  // the same words the editor does. Safe to carry in `fontSize` below because
  // nothing here writes it back — the card only ever READS font_size off the
  // clip, so this cannot compound the way it would in the editor.
  const baseDrawFontSize = overlayRenderedSize(fontKey, renderedFontSize)
  // Same rule as editor.jsx savedTextWidthPercent: the video's full width unless the clipper chose
  // a narrower one (under the old 96% default).
  const savedTextWidth = Number(edits.textWidthPercent)
  const textWidthPercent = Number.isFinite(savedTextWidth) && savedTextWidth >= 55 && savedTextWidth < 96 ? savedTextWidth : 100
  // The style in use (editor.jsx effectiveTextStyle): the clipper's pick, else Floating on a Blur
  // clip, else the saved style.
  const textStyle = edits.textStyleSet
    ? (edits.textStyle ?? 'plain')
    : clipperDefaults ? clipperDefaults.style : isCanvasLayout ? 'floating' : (edits.textStyle ?? 'plain')
  const isFloating = textStyle === 'floating'
  const isBoxText = textStyle === 'box'
  // The Reddit format draws all three styles with floatingText.js (as editor.jsx does), and Box is drawn that way in every format (R140).
  const usesCanvasText = isFloating || isBoxText || isCanvasLayout
  // Each format has its own width rule (formats.js textBlockWidth), as in editor.jsx.
  const formatId = clipFormat(edits, clip)
  const textW = textBlockWidth(formatId, { stageW: STAGE_W, frameW: videoBox.w, ratio: clamp(textWidthPercent, 55, 100) / 100, floating: isFloating })
  const drawFontSize = baseDrawFontSize
  // The text on screen's key words, by the same rule as editor.jsx (highlightWords.js
  // effectiveRedWords): the clipper's own choice, else the AI's saved nouns while they are in the
  // text, else names found instantly; none when switched off for this clip (editor) or, without a
  // choice, in Profile. They start with a capital letter, as in the editor, before wrapping.
  const highlightWords = effectiveRedWords(text, edits.highlightWords, typeof edits.redWords === 'boolean' ? edits.redWords : loadDefaultRedWordsEnabled(), Array.isArray(edits.customHighlightWords) ? edits.customHighlightWords : null)
  const lines = usesCanvasText ? [] : wrapText(capitalizeKeyWords(text, highlightSet(highlightWords)), textW, drawFontSize, fontKey)
  // The Floating style's own layout (floatingText.js, export px), as the editor's.
  const floatingLayout = usesCanvasText ? layoutFloatingText(text, highlightSet(highlightWords), textW * EXPORT_SCALE, floatingSizeFactor(fontSize), { style: textStyle, fontKey }) : null

  const lineH = drawFontSize * 1.25
  const lineGap = Math.round(drawFontSize * 0.18)
  const textH = usesCanvasText
    ? Math.max(lineH, (floatingLayout?.height || 0) / EXPORT_SCALE)
    : lines.length
      ? lines.length * lineH + Math.max(0, lines.length - 1) * lineGap
      : lineH
  // The bottom text (second text on screen), as editor.jsx's caption2 (R142: every format has it). Box is drawn with floatingText.js
  // (connected rows), Plain the classic way; where it goes is the format's own rule (formats.js bottomTextPlacement).
  // R153: Meme only; in any other format the saved text is kept but never drawn.
  const caption2Text = formatHasBottomText(formatId) ? cleanOverlayText(edits.caption2Text || '') : ''
  // Same rule as editor.jsx caption2StyleEff (R148): the bottom text looks like the top text.
  const c2Saved = edits.caption2Style === 'box' || edits.caption2Style === 'floating' ? edits.caption2Style : 'plain'
  const c2Style = edits.caption2StyleSet ? c2Saved : (clipperDefaults || textStyle === 'floating') ? textStyle : c2Saved
  const c2Align = isCanvasLayout && !edits.caption2AlignSet
    ? 'center'
    : edits.caption2AlignSet && ['left', 'center', 'right'].includes(edits.caption2Align)
      ? edits.caption2Align
      : (edits.caption2Align === 'right' ? 'right' : 'left')
  const c2W = isCanvasLayout ? textBlockWidth(formatId, { stageW: STAGE_W, frameW: videoBox.w, ratio: 1 }) : clamp(videoBox.w, 90, Math.max(90, videoBox.w))
  const c2Nominal = edits.caption2FontSizeSet && Number(edits.caption2FontSize) > 0 ? Number(edits.caption2FontSize) : (clipperDefaults?.size ?? loadDefaultTextSize())
  const c2Size = overlayRenderedSize(fontKey, clamp(c2Nominal, 14, 64))
  const c2Layout = caption2Text && c2Style !== 'plain' ? layoutFloatingText(caption2Text, new Set(), c2W * EXPORT_SCALE, floatingSizeFactor(c2Nominal), { style: c2Style, fontKey }) : null
  const c2Lines = caption2Text && !c2Layout ? wrapText(caption2Text, c2W, c2Size, fontKey) : []
  const c2H = c2Layout?.lines?.length
    ? Math.max(c2Size * 1.25, c2Layout.height / EXPORT_SCALE)
    : c2Lines.length ? c2Lines.length * c2Size * 1.25 + Math.max(0, c2Lines.length - 1) * Math.round(c2Size * 0.18) : c2Size * 1.25
  const c2Shown = c2Lines.length > 0 || Boolean(c2Layout?.lines?.length)
  const textPosSaved = validTextPos(edits.textPos)
  // Blur: the text + video stack, centred and lifted (blurLayout.js); the video's place follows. A bottom text under the video is part of the stack.
  const blurPlaces = isRedditLayout ? blurStack(STAGE_H, edits.textHidden ? 0 : (textPosSaved?.h ?? textH), videoBox.h, blurVtx.oy, c2Shown ? c2H : 0) : null
  // (R164: the video can be moved on its own; the text keeps blurPlaces.textY)
  if (blurPlaces) videoBox.t = blurPlaces.videoY + blurShiftY(blurVtx, videoBox.h, blurPlaces.videoY, STAGE_H)

  // Anchor the block per alignment (mirrors editor.jsx): flush with the video's
  // left edge, centered, or flush with the video's right edge. The block width
  // is already capped to the video's width above, so it's never wider than (or
  // positioned outside) the cropped video regardless of alignment.
  const defaultTextX = isCanvasLayout
    ? (STAGE_W - textW) / 2
    : isFloating || align === 'center'
      ? videoBox.l + videoBox.w / 2 - textW / 2
      : align === 'right'
        ? videoBox.l + videoBox.w - textW
        : videoBox.l
  // Above the video where there is room, otherwise inside its top edge.
  const defaultTextY = Math.max(TEXT_EDGE_PADDING, videoBox.t - TEXT_VIDEO_GAP - textH)
  // The editor's saved box only counts for text the clipper dragged; otherwise the default place
  // plus the editor's offsets, clamped exactly as editor.jsx does, so a new default (the gap above
  // the video, the text size) reaches clips saved before it.
  const textDrag = isCanvasLayout ? null : edits.textDragPos
  // R141 (mirrors editor.jsx): a saved anchor (dragged, or pinned when the wrapping was changed) replaces the automatic place; the slider
  // offsets add on top; the visible text stays inside the stage.
  const alignForPos = isFloating || isCanvasLayout ? 'center' : align
  const textVisW = usesCanvasText ? Math.min(textW, floatingVisibleWidth(floatingLayout) / EXPORT_SCALE) : textW
  const autoTextX = isCanvasLayout ? defaultTextX : (textDrag ? textDrag.x : defaultTextX)
  const autoTextY = isTwitchLayout ? twitchTextY(textH, STAGE_H, sanitizeTwitch(edits.twitch ?? clip?.twitch).variant, sanitizeTwitch(edits.twitch ?? clip?.twitch).split) : isSpeakerLayout ? speakerTextY(textH, STAGE_H) : isDuoLayout ? splitTextY(textH, STAGE_H) : isRedditLayout ? blurPlaces.textY : textDrag ? textDrag.y : defaultTextY
  const baseTextX = textPosSaved ? blockLeftFromAnchor(textPosSaved.ax, textW, alignForPos) : autoTextX
  const baseTextY = textPosSaved ? (textPosSaved.f && blurPlaces ? textTopAboveVideo(textPosSaved.top, blurPlaces.videoY, BLUR_TEXT_VIDEO_GAP, textH) : textPosSaved.top) : autoTextY
  const textBox = {
    x: clampBlockLeft(baseTextX + (Number(edits.textOffsetX) || 0), textW, textVisW, alignForPos, STAGE_W, 0),
    y: clamp(baseTextY + (Number(edits.textOffsetY) || 0), 12, STAGE_H - textH - 12),
    w: textW,
  }

  // Logo overlay — mirrors editor.jsx: width sized to a third of the video box's
  // width, defaulting to centered just below it, unless the editor already saved a
  // dragged position/scale. Height isn't known until the image itself loads (see
  // logoAspect in the component below), so this is a width-only basis.
  // resolveLogoValue turns the small sentinel a pre-seeded "use my saved default" clip
  // stores in place of a full image copy (see lib/client.js) back into that actual logo.
  // No logo on a Blur clip (blurLayout.js), as in the editor.
  const logo = isCanvasLayout ? null : (resolveLogoValue(edits.logo) || null)
  // The saved size counts only when the clipper chose it with the editor's logo slider
  // (logoScaleSet). Clips saved with an older default (2, then 1.7) get today's default.
  const logoScale = edits.logoScaleSet ? (edits.logoScale ?? DEFAULT_LOGO_SCALE) : DEFAULT_LOGO_SCALE
  // The editor's saved logo box only counts for a logo the clipper dragged. Otherwise the logo is
  // placed by the default rule (computeLogoPlacement), which follows the text like the editor's.
  const logoDragged = edits.logoX != null && edits.logoY != null
  const layoutLogo = logoDragged ? layout?.logo : null
  const logoWidth = layoutLogo?.w ?? Math.round((videoBox.w / 3) * logoScale)
  const logoX = layoutLogo?.x ?? edits.logoX ?? Math.round(videoBox.l + videoBox.w / 2 - logoWidth / 2)
  // Below the video, but never off the bottom of the canvas — at full width there
  // may be no band left under it.
  const logoY = layoutLogo?.y ?? edits.logoY ?? Math.round(Math.min(videoBox.t + videoBox.h + 2, STAGE_H - TEXT_EDGE_PADDING - logoWidth / 2))

  // Subtitles (Caption Kit): on unless the user turned them off in the editor, with the clip's saved style
  // (an older clip's style maps to the closest template). The server draws them at 1080x1920, last.
  const captions = {
    // Same rule as the editor: a saved false only counts when the user switched subtitles off.
    enabled: edits.captionsUserSet ? (edits.enableCaptions ?? true) : true,
    kit: captionKitPayload(captionKitFromEdits(edits)),
  }

  // A position only counts as the user's when the editor saved one; otherwise the logo follows the
  // default rule, which needs the image's own size and is resolved once the image has loaded.
  const logoManual = logoDragged

  let caption2 = null
  if (c2Shown) {
    const place = bottomTextPlacement(formatId)
    const c2DefaultX = isCanvasLayout ? (STAGE_W - c2W) / 2 : c2Align === 'left' ? videoBox.l : c2Align === 'right' ? videoBox.l + videoBox.w - c2W : videoBox.l + videoBox.w / 2 - c2W / 2
    const c2DefaultY = place === 'stage-bottom' ? STAGE_H * (1 - TWITCH_BOTTOM_TEXT_MARGIN) - c2H : videoBox.t + videoBox.h + (place === 'under-video' ? BLUR_TEXT_VIDEO_GAP : CAPTION2_VIDEO_GAP)
    const watermarkSize = overlayRenderedSize(fontKey, Number(edits.watermarkFontSize) || 20)
    const c2Box = (edits.caption2DragPos && layout?.caption2) || {
      x: clamp(edits.caption2DragPos ? edits.caption2DragPos.x : c2DefaultX, 12, STAGE_W - c2W - 12),
      y: clamp((edits.caption2DragPos ? edits.caption2DragPos.y : c2DefaultY) + (Number(edits.caption2OffsetY) || 0), 12, STAGE_H - c2H - watermarkSize - 28),
      w: c2W,
    }
    const c2Color = /^#[0-9a-f]{6}$/i.test(String(edits.caption2Color || '')) ? edits.caption2Color : overlayTextColor(bgType, bgCustomColor)
    caption2 = {
      lines: c2Lines, box: c2Box, fontSize: c2Size, align: c2Align, style: c2Style, color: c2Color,
      layout: c2Layout?.lines?.length ? c2Layout : null,
      options: {
        align: c2Align, blockW: c2W * EXPORT_SCALE,
        ...(c2Style === 'floating' ? redditTextPaint('floating', isFillLayout ? 'blur' : bgType, c2Color, {}) : boxPaint(isFillLayout ? 'blur' : bgType, c2Color, { boxColor: edits.boxColor })),
      },
      // Same rule as the editor: a soft shadow on light plain text over the blurred background.
      shadow: bgType === 'blur' && c2Style === 'plain' && !isDarkHex(c2Color),
    }
  }

  // Their colour, from Profile ("Key words"), red by default.
  // This clip's own key-word colour (editor Overlay tab) when it chose one, else Profile's.
  const highlightColor = keyWordHex(isKeyWordColorId(edits.keyWordColor) ? edits.keyWordColor : loadDefaultKeyWordColor())
  // How the canvas text is painted (as editor.jsx canvasTextOptions).
  const floatingOptions = isCanvasLayout || isBoxText ? { align, blockW: textW * EXPORT_SCALE, ...redditTextPaint(textStyle, isFillLayout ? 'blur' : bgType, edits.textColor ?? overlayTextColor(bgType, bgCustomColor), { boxColor: edits.boxColor, textColorSet: Boolean(edits.textColorSet) }) } : {}
  return { text, lines, floatingLayout, floatingOptions, textStyle, autoEdit: edits.autoEditOn !== false && edits.autoEdit ? edits.autoEdit : null, speakerBars, canvasId: canvasEff, fillCrop: (isSpeakerLayout || isDuoLayout) && Boolean(sourceCrop(clip)), stageH: STAGE_H, exportScale: EXPORT_SCALE, isRedditLayout, isTwitchLayout, isSpeakerLayout, isDuoLayout, topPanel, duoChoice, duoGraph, isFillLayout, speakerChoice, speakerGraph, twitchPanels, twitchSettings: twitchCfg, highlightWords, highlightColor, videoBox, textBox, fontSize: drawFontSize, align, fontKey, textColor, bgType, bgCustomColor, blurStrength, logo, logoScale, logoWidth, logoX, logoY, logoManual, captions, caption2 }
}

// Fractions (0..1) of the image holding solid (mostly opaque) pixels, so a logo with transparent
// padding or a soft edge is aligned by what is actually visible. Same as editor.jsx.
function measureVisibleBounds(img) {
  const full = { l: 0, t: 0, r: 1, b: 1 }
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
    if (maxX < 0) return full
    return { l: minX / w, t: minY / h, r: (maxX + 1) / w, b: (maxY + 1) / h }
  } catch {
    return full
  }
}

// Where the logo goes. A position saved by the editor is used as-is. Otherwise the same default
// rule as the editor: visible left edge flush with the cropped video's left side, visible bottom
// edge LOGO_TEXT_GAP above the overlay text. (Before this the card fell back to "centred under the
// video", so a logo from the Create page showed in the wrong place here and in the download.)
function computeLogoPlacement(preview, logoImg) {
  if (preview.logoManual || !logoImg) return { x: preview.logoX, y: preview.logoY }
  const bounds = measureVisibleBounds(logoImg)
  const width = preview.logoWidth
  // Rounded like the editor's logoHeight, so the card and the editor place it identically.
  const height = Math.round(width * ((logoImg.naturalHeight || 1) / (logoImg.naturalWidth || 1)))
  return {
    x: clamp(preview.videoBox.l - bounds.l * width, -bounds.l * width, STAGE_W - width),
    y: clamp(preview.textBox.y - LOGO_TEXT_GAP - bounds.b * height, -bounds.t * height, (preview.stageH ?? STAGE_H) - height),
  }
}

function loadLogoImage(url) {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

function makeOverlayImage({ lines, textBox, fontSize, highlightWords = [], highlightColor, floatingLayout = null, floatingOptions = {}, textColor = '#ffffff', align = 'left', fontKey = DEFAULT_OVERLAY_FONT, logoImg, logoLeft, logoTop, logoWidth, watermarkText = '', watermarkFrame = null, caption2 = null, cornerFill = '', scale = EXPORT_SCALE, canvasId = DEFAULT_CANVAS }) {
  const { h: STAGE_H, scale: EXPORT_SCALE } = canvasStage(canvasId)   // this clip's output size (the default 1080x1920 unless it asked for another)
  // Purpose: Pure wizardry! Draws text hook overlays onto an invisible HTML5 canvas element inside the browser,
  // converts that canvas to a transparent PNG base64 string, and passes it to the Python server.
  // This ensures the exported video titles match the font spacing, line breaks, and positions you see on screen perfectly.
  //
  // `scale` exists because encoding this canvas is synchronous and blocks the main
  // thread: at export scale it's a ~1080x1920 (2MP) PNG, and the project grid was
  // paying that cost per card on every re-render just to show a ~405px-wide
  // thumbnail. Cards pass scale 1; only the download path needs EXPORT_SCALE.
  // cornerFill counts as content: a clip with no hook text and no logo still needs
  // its corners rounded, and returning early here would silently leave those
  // square.
  if (!lines.length && !floatingLayout?.lines?.length && !logoImg && !cornerFill && !watermarkText && !caption2?.lines?.length && !caption2?.layout) return ''
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(STAGE_W * scale)
  canvas.height = Math.round(STAGE_H * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  // Enable high-quality text rendering for sharp output
  // Smoothing ON: with it off the logo was resized nearest-neighbour, which turns its edges jagged.
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.textRendering = 'geometricPrecision'

  // Logo layer — mirrors editor.jsx's export canvas: width is fixed (a third of the
  // video's width), height follows the logo's own natural aspect ratio, so it's never
  // stretched into a square or letterboxed away from the video like a fixed-box fit would.
  if (logoImg) {
    try {
      const naturalW = logoImg.naturalWidth || logoImg.width || 1
      const naturalH = logoImg.naturalHeight || logoImg.height || 1
      const logoHeight = Math.round(logoWidth * (naturalH / naturalW))
      const exportLogoLeft = logoLeft * scale
      const exportLogoTop = logoTop * scale
      const exportLogoWidth = logoWidth * scale
      const exportLogoHeight = logoHeight * scale
      ctx.drawImage(logoImg, exportLogoLeft, exportLogoTop, exportLogoWidth, exportLogoHeight)
    } catch (err) {
      console.warn('Failed to draw logo on export canvas:', err)
    }
  }

  // Corners go on last on every exit path, so they clip any text or logo that
  // runs into one.
  const finish = () => {
    // The bottom text as a Box (floatingText.js), drawn as editor.jsx's export does.
    if (caption2?.layout) {
      drawFloatingText(ctx, caption2.layout, (caption2.box.x + caption2.box.w / 2) * scale, caption2.box.y * scale, scale / EXPORT_SCALE, highlightColor, caption2.options)
    }
    // The bottom text (second text on screen), drawn as editor.jsx's export does.
    if (caption2?.lines?.length) {
      ctx.save()
      const size = caption2.fontSize * scale
      ctx.font = overlayFontSpec(fontKey, size)
      ctx.textBaseline = 'top'
      ctx.textAlign = caption2.align
      if (caption2.shadow) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
        ctx.shadowBlur = 8 * scale
        ctx.shadowOffsetY = 2 * scale
      }
      const lineHeight = size * 1.25
      const gap = Math.round(size * 0.18)
      const box = { x: caption2.box.x * scale, y: caption2.box.y * scale, w: caption2.box.w * scale }
      const x = caption2.align === 'left' ? box.x : caption2.align === 'right' ? box.x + box.w : box.x + box.w / 2
      caption2.lines.forEach((line, index) => {
        const y = box.y + index * (lineHeight + gap)
        if (caption2.style === 'box') {
          const padX = 10 * scale
          const padY = 5 * scale
          const boxW = ctx.measureText(line).width + padX * 2
          const boxX = caption2.align === 'left' ? x - padX : caption2.align === 'right' ? x - boxW + padX : x - boxW / 2
          ctx.save()
          ctx.shadowColor = 'transparent'
          ctx.fillStyle = 'rgba(10, 15, 25, 0.76)'
          ctx.fillRect(boxX, y - padY, boxW, lineHeight + padY * 2)
          ctx.restore()
        }
        ctx.fillStyle = caption2.color
        ctx.fillText(line, x, y)
      })
      ctx.restore()
    }
    // The account name, faint, near the bottom of the visible video (accountWatermark.js).
    if (watermarkText && watermarkFrame) {
      drawAccountWatermark(ctx, watermarkText, {
        x: watermarkFrame.x * scale, y: watermarkFrame.y * scale, w: watermarkFrame.w * scale, h: watermarkFrame.h * scale,
      }, overlayFont(fontKey).stack)
    }
    // The background canvas only. The video keeps its square corners.
    if (cornerFill) {
      paintRoundedCorners(ctx, { x: 0, y: 0, w: canvas.width, h: canvas.height },
        Math.round(canvas.width * CORNER_RADIUS_RATIO), cornerFill)
    }
    return canvas.toDataURL('image/png')
  }

  // The Floating style (floatingText.js), drawn as editor.jsx's export does.
  if (floatingLayout?.lines?.length) {
    drawFloatingText(ctx, floatingLayout, (textBox.x + textBox.w / 2) * scale, textBox.y * scale, scale / EXPORT_SCALE, highlightColor, floatingOptions)
  }

  if (!lines.length) return finish()

  const exportFontSize = fontSize * scale
  const exportBox = {
    x: textBox.x * scale,
    y: textBox.y * scale,
    w: textBox.w * scale,
  }
  // Font styling configuration
  ctx.font = overlayFontSpec(fontKey, exportFontSize)
  ctx.textBaseline = 'top'
  ctx.textAlign = align
  ctx.fillStyle = textColor

  const lineHeight = exportFontSize * 1.25
  const redWords = highlightSet(highlightWords)
  const gap = Math.round(exportFontSize * 0.18)
  const x =
    align === 'left'
      ? exportBox.x
      : align === 'right'
        ? exportBox.x + exportBox.w
        : exportBox.x + exportBox.w / 2
  lines.forEach((line, index) => {
    // Red key words in red, as in editor.jsx (highlightWords.js).
    drawHighlightedLine(ctx, line, x, exportBox.y + index * (lineHeight + gap), align, textColor, redWords, highlightColor, exportFontSize)
  })

  return finish()
}

// ── PIPELINE STATE TEXT DICTIONARIES ──
// - Maps raw backend states to friendly, plain English statuses
const STATUS_LABEL = {
  probing: 'Reading video…',
  cropping: 'Cropping…',
  composing: 'Composing…',
  analyzing: 'Analyzing…',
  generating_ai: 'AI generating hooks…',
  rendering: 'Rendering…',
  branding_watermark: 'Applying watermark…',
  finalizing: 'Finalizing…',
  done: 'Done',
  failed: 'Failed',
  interrupted: 'Interrupted',
}

// Color schemes matching background statuses (cyan light blue or pink-red for errors)
const STATUS_COLOR = {
  probing: 'var(--info)',
  cropping: 'var(--info)',
  composing: 'var(--info)',
  analyzing: 'var(--info)',
  generating_ai: 'var(--info)',
  rendering: 'var(--info)',
  branding_watermark: 'var(--info)',
  finalizing: 'var(--accent)',
  done: 'var(--info)',
  failed: 'var(--accent)',
  interrupted: 'var(--accent)',
}

function isRepurposeProject(project) {
  // Utility checking if project type was generated via Repurpose AI tools (contains '_rep' in database key)
  const projectId = String(project?.project_id || '').toLowerCase()
  const clips = Array.isArray(project?.clips) ? project.clips : []
  return (
    projectId.includes('_rep') ||
    clips.some(clip => {
      const source = String(clip?.analysis_source || clip?.clip_id || clip?.clip_url || '').toLowerCase()
      return source.includes('repurpose') || source.includes('repurposed')
    })
  )
}


// ── SUB-COMPONENT 1: DELETE CONFIRMATION DIALOG MODAL ──
// - Purpose: Overlay card checking if you are sure you want to delete a project folder.
// - Editing Tip: Change text strings inside <h3> and <p> elements below if you want to alter safety warnings.

function DeleteModal({ project, onConfirm, onCancel }) {
  const [deleting, setDeleting] = useState(false)
  if (!project) return null

  const handleCancel = (e) => { if (e) e.stopPropagation(); onCancel() }
  
  // Triggers project deletion request to Python FastAPI server
  const handleDelete = async (e) => {
    if (e) e.stopPropagation()
    setDeleting(true)
    try {
      await api.delete(`/projects/${project.project_id}`)
      onConfirm(project.project_id) // Notify parent dashboard page
    } catch (err) {
      console.error('Delete failed:', err)
      setDeleting(false)
      onCancel()
    }
  }
  const handleBackdropClick = (e) => { if (e.target === e.currentTarget) onCancel() }

  return (
    /* Back drop blurred shading layer (styled via .modal-backdrop inside index.css) */
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      
      {/* Centered dialog container box (styled via .modal-dialog inside index.css) */}
      <div className="modal-dialog">
        
        {/* Red warning trashcan icon */}
        <div className="modal-icon">
          <span className="material-symbols-outlined" style={{ fontSize: 32, color: 'var(--accent)' }}>delete_forever</span>
        </div>
        
        {/* Warning messages */}
        <h3 className="modal-title">Delete "{project.title || 'Untitled Project'}"?</h3>
        <p className="modal-desc">
          This will permanently delete the project, all its clips, and the uploaded video. This action cannot be undone.
        </p>
        
        {/* Cancel vs Delete buttons */}
        <div className="modal-actions">
          <button className="btn btn-glass btn-sm" type="button" onClick={handleCancel} disabled={deleting}>Cancel</button>
          
          <button 
            className="btn btn-sm" 
            type="button" 
            style={{ background: 'var(--accent)', color: 'var(--on-accent)', border: 'none' }} 
            onClick={handleDelete} 
            disabled={deleting}
          >
            {deleting ? (
              <><span className="material-symbols-outlined anim-spin" style={{ fontSize: 16 }}>progress_activity</span> Deleting…</>
            ) : (
              <><span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span> Delete project</>
            )}
          </button>
        </div>

      </div>
    </div>
  )
}


// ── SUB-COMPONENT 2: PROCESSING / RENDERING LOADER METER CARD ──
// - Purpose: Renders progress status bars inside the Bento grid while a video is smart-cropping or generating hooks.
// - Visuals: Features circular spinning loaders, dynamic status update labels, and sliding gradient loading bars.

// Where the time actually went, shown rather than buried in container logs — if
// a clip feels slow, the slow phase is readable straight off the card. Shared by
// the processing card (live, as each phase lands) and the finished project card,
// where it is the only copy that outlives the job.
function formatPhaseTimings(timings) {
  return [
    // Total first, then the two halves that run concurrently inside it — the
    // video chain, and the AI chain broken out. Total is normally close to the
    // LONGER of the two rather than their sum.
    ['Total', timings?.totalMs],
    ['Video', timings?.videoMs],
    ['Transcribe', timings?.transcribeMs],
    ['Frames', timings?.framesMs],
    ['AI', timings?.geminiMs],
  ]
    .filter(([, ms]) => Number.isFinite(ms))
    .map(([label, ms]) => `${label} ${(ms / 1000).toFixed(1)}s`)
    .join(' · ')
}

function ProcessingCard({ job, onComplete }) {
  const color = STATUS_COLOR[job.status] || 'var(--info)'
  // Only two clips render at once, so a batch spends most of its time waiting.
  // Showing the place in line keeps that legible instead of an endless spinner.
  const label = STATUS_LABEL[job.status] || job.status
  const progress = job.progress ?? 0
  const failed = job.status === 'failed' || job.status === 'interrupted'
  const done = job.status === 'done'
  const fileName = job.file_name || `Job ${job.job_id}`
  const phaseTimings = formatPhaseTimings(job.timings)

  // Triggers automatically when rendering completes (Done), closes card after 1.2 seconds.
  useEffect(() => {
    if (done) {
      const t = setTimeout(() => onComplete?.(), 1200)
      return () => clearTimeout(t)
    }
  }, [done, onComplete])

  return (
    <article className="bento-card" style={{
      border: `1px solid ${failed ? 'rgba(255,90,61,0.3)' : 'rgba(92,225,230,0.28)'}`,
      background: failed
        ? 'rgba(255,90,61,0.06)'
        : done
          ? 'rgba(92,225,230,0.07)'
          : 'rgba(92,225,230,0.05)',
      cursor: 'default',
      position: 'relative',
      overflow: 'hidden',
    }}>
      
      {/* SHIMMER EFFECT LAYER: Shifting white light reflection across the cards when active. */}
      {!failed && !done && (
        <div style={{
          position: 'absolute', inset: 0, pointerEvents: 'none',
          background: 'linear-gradient(90deg, transparent 0%, rgba(92,225,230,0.09) 50%, transparent 100%)',
          animation: 'proj-shimmer 2s ease-in-out infinite',
        }} />
      )}

      <div style={{ padding: '16px 16px 0' }}>
        
        {/* Status titles */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          {!failed && !done && (
            <span className="material-symbols-outlined anim-spin" style={{ fontSize: 16, color }}>progress_activity</span>
          )}
          {done && (
            <span className="material-symbols-outlined" style={{ fontSize: 16, color, fontVariationSettings: "'FILL' 1" }}>check_circle</span>
          )}
          {failed && (
            <span className="material-symbols-outlined" style={{ fontSize: 16, color, fontVariationSettings: "'FILL' 1" }}>error</span>
          )}
          <span style={{ fontSize: 12, fontWeight: 700, color, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            {failed ? 'Processing failed' : done ? 'Clips ready!' : 'Processing…'}
          </span>
        </div>

        {/* Uploaded Video Filename label */}
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6, wordBreak: 'break-all', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
          {fileName}
        </div>

        {/* Informative status details */}
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: phaseTimings ? 4 : 14 }}>
          {failed ? (job.error || 'An error occurred') : label}
        </div>

        {/* Where the time went, once the AI phases have reported in */}
        {phaseTimings && (
          <div style={{ fontSize: 10, color: 'var(--text-secondary)', opacity: 0.7, marginBottom: 14 }}>
            {phaseTimings}
          </div>
        )}

        {/* DYNAMIC PROGRESS METER BAR */}
        {!failed && (
          <div style={{ height: 4, background: 'var(--border)', borderRadius: 4, overflow: 'hidden', marginBottom: 14 }}>
            <div style={{
              height: '100%', borderRadius: 4, transition: 'width 0.6s ease',
              background: done
                ? 'linear-gradient(90deg, #5ce1e6, #ff5a3d)'
                : `linear-gradient(90deg, ${color}, #ff5a3d)`,
              width: done ? '100%' : `${Math.max(progress, 8)}%`,
            }} />
          </div>
        )}

        {/* Completion % indicator */}
        {!failed && !done && (
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 14 }}>{progress}% complete</div>
        )}
      </div>

    </article>
  )
}


// ── SUB-COMPONENT 3: LOADING PLACEHOLDER GHOST CARD ──
// - Purpose: Renders blurred pulsing structures on initial open, masking grid latency until databases load.
// - Styled by .bento-skeleton in index.css.

function BentoSkeleton() {
  return (
    <article className="bento-card bento-skeleton">
      <div className="bento-thumb bento-thumb-skeleton" />
      <div className="bento-body">
        <div className="sk-line" style={{ width: '68%', height: 14 }} />
        <div className="sk-line" style={{ width: '42%', height: 11, marginTop: 8 }} />
      </div>
    </article>
  )
}


// ── SUB-COMPONENT 4: REUSABLE THUMBNAIL CONTAINER WITH VECTOR WAVE FALLBACK ──
// - Purpose: Renders standard project preview images.
// - Magic: If a thumbnail file is missing or backend offline, renders a highly stylized, moving vector wave animation SVG with glowing lines.

function BentoThumb({ src, title }) {
  const [err, setErr] = useState(false)
  const [loaded, setLoaded] = useState(false)

  return (
    <div className="bento-thumb">
      {!loaded && !err && <div className="bento-thumb-skeleton" />}
      {src && !err ? (
        <img 
          src={src} 
          alt={title} 
          onLoad={() => setLoaded(true)} 
          onError={() => setErr(true)} 
          style={{ opacity: loaded ? 1 : 0, transition: 'opacity 300ms ease' }} 
        />
      ) : (
        /* Dynamic SVG wave backup layout (.bento-wave-fallback in index.css) */
        <div className="bento-wave-fallback" aria-hidden="true">
          <svg viewBox="0 0 240 135" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="wg" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#5ce1e6" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#5ce1e6" stopOpacity="0.10" />
              </linearGradient>
            </defs>
            <rect width="240" height="135" fill="#111" />
            <rect width="240" height="135" fill="url(#wg)" />
            {/* Pulsing SVG wave tracks */}
            <path className="wave-path w1" d="M-20 80 Q60 40 140 80 Q220 120 300 80" stroke="rgba(92,225,230,0.22)" strokeWidth="1.5" fill="none" />
            <path className="wave-path w2" d="M-20 95 Q70 60 150 95 Q230 130 310 95" stroke="rgba(255,90,61,0.16)" strokeWidth="1.5" fill="none" />
            <path className="wave-path w3" d="M-20 65 Q50 30 130 65 Q210 100 290 65" stroke="rgba(92,225,230,0.12)" strokeWidth="1" fill="none" />
          </svg>
          <span className="material-symbols-outlined" style={{ position: 'absolute', fontSize: 28, color: 'rgba(255,255,255,0.12)', fontVariationSettings: "'FILL' 1" }}>movie</span>
        </div>
      )}
      <div className="bento-thumb-overlay" />
    </div>
  )
}


// ── SUB-COMPONENT 5: STANDARD PROJECT BENTO CARD ──
// - Purpose: Renders standard Long-to-Short folders inside bento rows.
// - Features: Display clip amount badges, titles, calendars, select checkpoints, and fast delete clicks.

function BentoCard({ project, onOpen, onDelete, selectable = false, selected = false, onSelect }) {
  const clipCount = project.clips?.length || 0
  const firstThumb = project.clips?.[0]?.thumb_url
  const thumbSrc = firstThumb ? resolveUrl(firstThumb) : ''
  const handleOpen = () => {
    if (selectable) {
      onSelect?.(project.project_id)
    } else {
      onOpen()
    }
  }

  return (
    <article data-project-id={project.project_id} className={`bento-card${selectable ? ' project-selectable' : ''}${selected ? ' selected' : ''}`} tabIndex={0} role="button" aria-label={`${selectable ? selected ? 'Deselect' : 'Select' : 'Open'} ${project.title || 'Untitled Project'}`}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') handleOpen() }}>
      
      {/* Checked checklist button (only visible during Select mode) */}
      {selectable ? (
        <button
          className="project-select-check"
          type="button"
          onClick={e => { e.stopPropagation(); onSelect?.(project.project_id) }}
          aria-label={`${selected ? 'Deselect' : 'Select'} ${project.title || 'Untitled Project'}`}
          aria-pressed={selected}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{selected ? 'check_circle' : 'radio_button_unchecked'}</span>
        </button>
      ) : null}

      <div className="bento-card-click" onClick={handleOpen}>
        <BentoThumb src={thumbSrc} title={project.title || 'Project thumbnail'} />
        
        {/* Clips generated count badge bubble */}
        <div className="bento-badge-wrap">
          <span className="bento-clip-badge">
            <span className="bento-status-dot" />
            {clipCount} clip{clipCount !== 1 ? 's' : ''}
          </span>
        </div>

        {/* Card info footer */}
        <div className="bento-body">
          <div className="bento-body-left">
            <h3 className="bento-title">{project.title || 'Untitled Project'}</h3>
            <p className="bento-meta">
              <span className="material-symbols-outlined" style={{ fontSize: 12 }}>calendar_today</span>
              {formatDate(project.created_at)}
            </p>
          </div>
          {/* Arrow forward arrow */}
          <div className="bento-arrow" aria-hidden="true">
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>arrow_forward</span>
          </div>
        </div>
      </div>

      {/* Hover delete button (only visible when not in multi-selection mode) */}
      {!selectable ? (
        <button className="bento-delete-btn" onClick={e => { e.stopPropagation(); onDelete(project) }} title="Delete project" aria-label={`Delete ${project.title || 'Untitled Project'}`}>
          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span>
        </button>
      ) : null}

    </article>
  )
}


// ── SUB-COMPONENT 6: PREMIUM REPURPOSED AI VIDEO MINI-STAGE CARD ──
// - Purpose: Renders specialized AI 9:16 layout boxes.
// - Magic: Instead of a flat thumbnail image, it renders an live streaming `<video>` element!
//   - Hovers play: When you move your cursor over this card, it automatically plays the clip muted, giving you an instant dynamic feed review.
//   - HTML5 overlay: Draws the generated AI hook title on top of the live video stream, previewing exactly how the exported mobile post will look.

// ── DOWNLOAD QUEUES ──
// The actual browser SAVE trigger, one at a time app-wide — NOT the encode
// behind it.
//
// Each card used to route its whole requestExport() (build overlay PNG, POST
// /export/preview, wait for the response) through this chain, so tapping
// Download on five cards ran five encodes fully end-to-end, one after another,
// even though the backend can run more than one at once. That's why downloads
// never got faster even after the backend gained real concurrency: the UI
// could never ask for two at the same time.
//
// The reason a queue existed at all — browsers throttle/silently drop several
// near-simultaneous programmatic downloads from one origin — is about the
// *trigger* (firing several <a>.click() saves in the same tick), not the
// network request that builds the file. So only the click is queued here, with
// a short stagger; the encode/fetch ahead of it runs freely, bounded by the
// backend's own CPU-slot pool exactly as intended.
function makeChain() {
  let tail = Promise.resolve()
  return function enqueue(task) {
    const run = tail.then(() => task())
    // The chain must survive a failed task, or one error stalls every later one.
    tail = run.catch(() => {})
    return run
  }
}

const queueDownloadTrigger = makeChain()
// Pre-warms sit on their own chain so a background render never delays a click
// the clipper is actually waiting on.
const queuePrewarm = makeChain()

// A pre-warm the server turned down (busy generating, or another pre-warm running) waits and asks
// again, instead of leaving that clip's download to a full encode on the click. Waiting uses
// /export/prewarm-status, a tiny request, so the card's overlay image is only uploaded once the
// server can take it.
const PREWARM_RETRY_MS = 15000
const PHONE_PREWARM_CARDS = 3
const PHONE_PREWARM_DELAY_MS = 4000
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function RepurposeProjectCard({ project, onEdit, onDelete, selectable = false, selected = false, onSelect, isDownloaded = false, markDownloaded, onRedownloadConfirm, forceRedownloadAllowed = false, prewarmReady = true, prewarmIndex = 0, previewOnly = false }) {
  const [downloading, setDownloading] = useState(false)
  // Seconds the current download has been going, so a long wait visibly counts up.
  const [downloadSeconds, setDownloadSeconds] = useState(0)
  useEffect(() => {
    if (!downloading) { setDownloadSeconds(0); return undefined }
    const startedAt = Date.now()
    const timer = setInterval(() => setDownloadSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [downloading])
  const [downloadError, setDownloadError] = useState('')
  const clip = project.clips?.[0] || {}
  const clipUrl = clip.clip_url ? resolveUrl(clip.clip_url) : ''
  const thumbUrl = clip.thumb_url ? resolveUrl(clip.thumb_url) : ''
  const title = clip.hook || project.title || 'Repurposed clip'
  const clipTimings = formatPhaseTimings(clip?.timings)
  const [videoReady, setVideoReady] = useState(false)
  const blurBgRef = useRef(null)
  // One pre-warm per card, ever — the effect below must not re-fire an encode.
  const prewarmedRef = useRef(false)
  // A card that has left the page stops waiting for its pre-warm.
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    setVideoReady(false)
  }, [clipUrl])
  
  // A clip using the account's default logo resolves it from the synced settings,
  // which can arrive after this card first renders — recompute when they do.
  const [settingsTick, setSettingsTick] = useState(0)
  useEffect(() => {
    const onSynced = () => setSettingsTick(tick => tick + 1)
    window.addEventListener(SETTINGS_SYNCED_EVENT, onSynced)
    return () => window.removeEventListener(SETTINGS_SYNCED_EVENT, onSynced)
  }, [])

  // Combines coordinates logic and builds overlay PNG data
  // Speaker clips follow the face: ask for the clip's face track (remembered per clip) and draw the preview from it.
  const [faceTrack, setFaceTrack] = useState(null)
  const cardCanvas = canvasNormalize(pickFresherEdits(clip).canvas ?? clip?.canvas)
  const isSpeakerClip = isSpeakerFormat(clipFormat(pickFresherEdits(clip), clip)) || isDuoFormat(clipFormat(pickFresherEdits(clip), clip))
  useEffect(() => {
    if (!isSpeakerClip) return undefined
    let alive = true
    fetchFaceTrack(clip.clip_id, cardCanvas, null, cropTag(clip)).then(track => { if (alive) setFaceTrack(track) })
    return () => { alive = false }
  }, [isSpeakerClip, clip.clip_id, cardCanvas, clip.source_crop])
  // Twitch clips: where the action is, for the gameplay window (R163)
  const [actionTrack, setActionTrack] = useState(null)
  const twitchCard = isTwitchFormat(clipFormat(pickFresherEdits(clip), clip))
  const twitchCardCfg = pickFresherEdits(clip).twitch ?? clip?.twitch
  const twitchCardFollow = twitchCard && twitchCardCfg?.gameFollow !== false
  const twitchCardCam = JSON.stringify(sanitizeTwitch(twitchCardCfg).camBox)
  useEffect(() => {
    if (!twitchCardFollow) { setActionTrack(null); return undefined }
    let alive = true
    fetchActionTrack(clip.clip_id, JSON.parse(twitchCardCam)).then(track => { if (alive) setActionTrack(track) })
    return () => { alive = false }
  }, [twitchCardFollow, clip.clip_id, twitchCardCam])
  // Camera-switch clips (speaker.follow === 'speakers') also need who talks when.
  const [switchData, setSwitchData] = useState(null)
  const wantsSwitch = isSpeakerClip && pickFresherEdits(clip)?.speaker?.follow === 'speakers'
  useEffect(() => {
    if (!wantsSwitch) return undefined
    let alive = true
    fetchSpeakerSwitch(clip.clip_id, cardCanvas, cropTag(clip)).then(result => { if (alive) setSwitchData(result.switch || null) })
    return () => { alive = false }
  }, [wantsSwitch, clip.clip_id, cardCanvas])
  // Auto framing: the first face track tells which layout the clip gets (the saved choice arrives with the next library load).
  const effClip = useMemo(() => (faceTrack?.auto_format && isAutoClip(clip) && !clip.auto_format ? { ...clip, auto_format: faceTrack.auto_format } : clip), [clip, faceTrack])
  const preview = useMemo(() => buildRepurposePreview(effClip, faceTrack, switchData, actionTrack), [effClip, settingsTick, faceTrack, switchData, actionTrack])
  // R153 follow people (Meme / Reddit): the same rule and the same track as the editor, so the card shows and downloads what the editor does.
  const cardEdits = pickFresherEdits(clip)
  const followBoxW = preview.videoBox?.mediaW || preview.videoBox?.w || 0
  const followBoxH = preview.videoBox?.mediaH || preview.videoBox?.h || 0
  const followSrc = (() => { const r = getExactCropRatio(clip); return { w: Number(clip?.source_w) > 0 ? Number(clip.source_w) : r.w, h: Number(clip?.source_h) > 0 ? Number(clip.source_h) : r.h } })()
  const followCanApply = !preview.isFillLayout && !sourceCrop(clip) && Boolean(followGeometry(followSrc.w, followSrc.h, followBoxW, followBoxH))
  const followAsk = followCanApply && cardEdits.followOff !== true ? followAspect(followBoxW, followBoxH) : null
  const [followTrack, setFollowTrack] = useState(null)
  useEffect(() => {
    if (!followAsk) return undefined
    let alive = true
    fetchFaceTrack(clip.clip_id, cardCanvas, followAsk).then(track => { if (alive) setFollowTrack(track) })
    return () => { alive = false }
  }, [followAsk, clip.clip_id, cardCanvas])
  const followSet = useMemo(() => followSettings(followTrack), [followTrack])
  const followOn = Boolean(followAsk) && Boolean(followSet)
  // Use preview's styling (which includes cached edits) instead of just clip data
  const bgType = preview.bgType
  const bgColor = bgType === 'white' ? '#ffffff' : bgType === 'custom' ? preview.bgCustomColor : '#0a0a0f'
  const textColor = overlayTextColor(bgType, bgColor)
  const fontReady = useOverlayFontReady(preview.fontKey)

  // Loads the logo (data:/blob: URL from editor_payload) into an actual <img> element,
  // since canvas drawImage needs a loaded image, not just the URL string.
  const [logoImgEl, setLogoImgEl] = useState(null)
  useEffect(() => {
    if (!preview.logo) { setLogoImgEl(null); return }
    let cancelled = false
    const img = new Image()
    img.onload = () => { if (!cancelled) setLogoImgEl(img) }
    img.onerror = () => { if (!cancelled) setLogoImgEl(null) }
    img.src = preview.logo
    return () => { cancelled = true }
  }, [preview.logo])

  const logoPlacement = useMemo(() => computeLogoPlacement(preview, logoImgEl), [preview, logoImgEl])

  // Card thumbnail only — rendered at stage size (scale 1), not export size. This
  // memo re-runs whenever the polled project list hands down a new clip object, so
  // it has to stay cheap; the full-resolution version is built once, on download.
  // The account name saved on the Post page / in Profile, drawn faint on the video.
  const watermarkText = accountWatermarkText()
  const overlayImageArgs = {
    lines: preview.lines,
    floatingLayout: preview.floatingLayout,
    floatingOptions: preview.floatingOptions,
    textBox: preview.textBox,
    highlightWords: preview.highlightWords,
    highlightColor: preview.highlightColor,
    fontSize: preview.fontSize,
    textColor,
    align: preview.align,
    fontKey: preview.fontKey,
    logoImg: logoImgEl,
    logoLeft: logoPlacement.x,
    logoTop: logoPlacement.y,
    logoWidth: preview.logoWidth,
    watermarkText,
    watermarkFrame: watermarkFrameAbove({ x: preview.videoBox.l, y: preview.videoBox.t, w: preview.videoBox.w, h: preview.videoBox.h }, preview.caption2?.box.y ?? null),
    caption2: preview.caption2,
    // Rounds the background canvas's own four corners, nothing else.
    cornerFill: CANVAS_CORNER_COLOR,
  }
  const overlayImage = useMemo(() => makeOverlayImage({ ...overlayImageArgs, scale: 1, canvasId: preview.canvasId }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview, textColor, fontReady, logoImgEl, logoPlacement, watermarkText])

  // A caption shuffled from this card (a new random format), until the project list brings the saved one.
  const [shuffledCaption, setShuffledCaption] = useState(null)
  const [shuffling, setShuffling] = useState(false)
  useEffect(() => { setShuffledCaption(null) }, [clip?.clip_caption])

  // Copy caption to clipboard
  const handleCopyCaption = async () => {
    const captionText = shuffledCaption ?? clip?.clip_caption ?? 'No caption available'
    try {
      await navigator.clipboard.writeText(captionText)
      alert('Caption copied to clipboard!')
    } catch (err) {
      alert('Failed to copy caption')
    }
  }

  // "Shuffle caption": writes a new caption in a new random format, keeps it on the clip and copies it.
  const handleShuffleCaption = async () => {
    if (!clip?.clip_id || shuffling) return
    setShuffling(true)
    try {
      const { data } = await api.post('/api/v2/repurpose/caption', { clip_id: clip.clip_id })
      if (!data?.caption) throw new Error('empty')
      setShuffledCaption(data.caption)
      try { await navigator.clipboard.writeText(data.caption); alert('New caption written and copied!') } catch { alert('New caption written. Press Caption to copy it.') }
    } catch (error) {
      alert(error?.response?.data?.error || error?.response?.data?.detail || 'Could not write a new caption right now')
    } finally {
      setShuffling(false)
    }
  }

  // Triggers immediate download of the clip. Calls FastAPI overlay builder `/export/preview`
  const handleDownload = async () => {
    if (!clip?.clip_id || downloading) return

    // Check if already downloaded and show confirmation. The dialog's
    // "Download again" starts this card's download itself — it used to only
    // close the dialog, so nothing happened until Download was pressed again.
    if (isDownloaded && !forceRedownloadAllowed) {
      onRedownloadConfirm?.(performDownload)
      return
    }

    performDownload()
  }

  // Ask the server to render this clip's download. Shared by the Download button
  // and the background pre-warm, so both send byte-identical requests — the
  // server names the output from a hash of this payload, and the pre-warm is only
  // useful if it lands on the same hash the click will ask for.
  const requestExport = async ({ backgroundPrewarm = false } = {}) => {
    // Speaker: the crop follows the face track, so wait for it (a slow first request) rather than exporting a centred crop.
    // Twitch: the gameplay window follows the action, so wait for the track (a slow first request) rather than exporting a still window.
    const twitchNow = preview.isTwitchLayout ? sanitizeTwitch({ ...preview.twitchSettings, gt: preview.twitchSettings?.gameFollow === false ? null : gameTrackFromEngine((await fetchActionTrack(clip.clip_id, preview.twitchSettings?.camBox)) ?? actionTrack) }) : null
    const fillNow = layoutSize(clip, true, Number(clip?.source_w) || 1920, Number(clip?.source_h) || 1080)       // R162: the smart-cropped picture the layouts work on
    const duoTrack = preview.isDuoLayout ? ((await fetchFaceTrack(clip.clip_id, preview.canvasId, null, cropTag(clip))) ?? faceTrack) : null
    const duoNow = preview.isDuoLayout ? splitSettings(preview.duoChoice, duoTrack, fillNow.w, fillNow.h, preview.canvasId) : null
    const switchNow = preview.isSpeakerLayout && preview.speakerChoice.follow === 'speakers' ? ((await fetchSpeakerSwitch(clip.clip_id, preview.canvasId, cropTag(clip))).switch ?? switchData) : null
    const followNow = followAsk ? followPayload({ on: true, settings: followSettings((await fetchFaceTrack(clip.clip_id, cardCanvas, followAsk)) ?? followTrack), srcW: followSrc.w, srcH: followSrc.h, boxW: followBoxW, boxH: followBoxH, hasSourceCrop: Boolean(sourceCrop(clip)) }) : null
    const speakerNow = preview.isSpeakerLayout ? speakerSettings(preview.speakerChoice, (await fetchFaceTrack(clip.clip_id, preview.canvasId, null, cropTag(clip))) ?? faceTrack, switchNow) : null
    // Wait for the clip's own face before rasterising, exactly as the editor's
    // export path does.
    //
    // Without this the card PREVIEW waits (it is gated on fontReady) while the
    // DOWNLOAD did not, so the two could render in different fonts. The pre-warm
    // is the worst case: it fires the moment a clip finishes generating, which is
    // the least likely point for a webfont to have finished loading.
    const face = overlayFont(preview.fontKey)
    try {
      await document.fonts.load(`${face.weight} ${preview.fontSize * preview.exportScale}px ${face.family}`)
    } catch { /* falls back to the font stack, same as the editor */ }

    // Build the full-resolution overlay here rather than on every render — this is
    // the only place the export-size PNG is actually needed.
    //
    // The logo is loaded here if the card's own copy has not finished yet: the background pre-warm
    // can fire before it has, and would otherwise render (and cache) a download with no logo or
    // with it in the wrong place.
    let exportLogoImg = logoImgEl
    if (preview.logo && !exportLogoImg) exportLogoImg = await loadLogoImage(preview.logo)
    const exportLogoPlacement = computeLogoPlacement(preview, exportLogoImg)
    const exportOverlayImage = makeOverlayImage({
      ...overlayImageArgs,
      scale: preview.exportScale,
      canvasId: preview.canvasId,
      logoImg: exportLogoImg,
      logoLeft: exportLogoPlacement.x,
      logoTop: exportLogoPlacement.y,
    })
    const savedRatio = getClipRatio(clip)
    const response = await api.post(
      '/export/preview',
      {
        clip_id: clip.clip_id,
        ratio: savedRatio === 'original' ? DEFAULT_CROP_RATIO : savedRatio,
        bg_type: preview.bgType,
        bg_custom_color: preview.bgCustomColor,
        blur_strength: preview.blurStrength,
        custom_text: preview.text,
        text_hidden: false,
        text_align: preview.align,
        text_style: preview.textStyle,
        // The Blur layout (blurLayout.js): the server adds its slow zoom and its own blurred background.
        ...(preview.isRedditLayout ? { format: 'reddit' } : preview.isTwitchLayout ? { format: 'twitch', twitch: twitchNow } : preview.isSpeakerLayout ? { format: 'speaker', speaker: speakerNow } : preview.isDuoLayout ? { format: 'split2', split2: duoNow } : {}),
        ...(preview.canvasId !== DEFAULT_CANVAS ? { canvas: preview.canvasId } : {}),
        // Auto-Edit's edit list (backend/autoedit), same as the editor sends; ignored by the server while the feature is off.
        ...(preview.autoEdit ? { auto_edit: preview.autoEdit } : {}),
        text_color: textColor, // contrast-aware: dark text on white/light backgrounds
        font_size: preview.fontSize,
        video_transform: preview.isTwitchLayout ? TWITCH_VIDEO_TRANSFORM : preview.isSpeakerLayout ? SPEAKER_VIDEO_TRANSFORM : preview.isDuoLayout ? SPLIT_VIDEO_TRANSFORM : {
          scale: 1, ox: 0, oy: 0,
          x: preview.videoBox.l, y: preview.videoBox.t,
          w: preview.videoBox.w, h: preview.videoBox.h,
          // The editor's crop (frame inside a larger zoomed video), same fields
          // its own export sends. Absent = no crop, as before.
          ...(preview.videoBox.mediaW ? {
            mediaW: preview.videoBox.mediaW, mediaH: preview.videoBox.mediaH,
            insetL: preview.videoBox.insetL, insetT: preview.videoBox.insetT,
          } : {}),
        },
        text_transform: preview.textBox,
        overlay_image: exportOverlayImage,
        // The clip's sound effects (placed by AI, edited in the editor's Sounds tab).
        sound_effects: soundEffectsForExport(pickFresherEdits(clip)),
        // Progress bar along the video's bottom edge, when switched on for this clip.
        progress_bar: progressBarForExport(pickFresherEdits(clip)),
        // Light quality enhancement: off unless switched on for the clip in the editor (only "on" is sent).
        ...(pickFresherEdits(clip).enhanceVideo === true ? { enhance: true } : {}),
        // The light edit look: the clip's own setting, else Profile's default (only "on" is sent).
        ...(variationForClip(pickFresherEdits(clip)) !== 'off' ? { variation: variationForClip(pickFresherEdits(clip)) } : {}),
        enable_captions: preview.captions.enabled,
        caption_kit: preview.captions.kit,
        // Never affects rendering or the cache key — only which CPU-slot
        // priority the server gives this request, so background pre-warm can
        // never delay a real click.
        background_prewarm: backgroundPrewarm,
        ...(followNow ? { follow: followNow } : {}),
      },
    )
    return response.data
  }

  // Render this clip's download ahead of time, so the first click is a fetch of
  // a ready file instead of a full re-encode.
  //
  // Used to only fire for a clip that had JUST finished generating in this
  // same tab session (shouldPrewarm gated on prewarmJobIds) — which meant it
  // never ran on a fresh page load, a reload, or revisiting an older clip: the
  // overwhelming majority of real downloads, left permanently cold. Now it
  // fires once per card mount regardless, for every clip on the page — a
  // clip that's already cached just turns this into a near-instant cache-hit
  // no-op (main.js's fs.existsSync check), so pre-warming a whole page of
  // already-warm clips costs almost nothing. queuePrewarm already serializes
  // these one at a time, and background_prewarm below keeps this from ever
  // winning a CPU slot over a real click, so scrolling past many cards can't
  // starve anyone actually waiting.
  // Waits for the real list (prewarmReady): pre-warming the cached cards first
  // uploaded an overlay per card while the list itself was still downloading.
  // The pre-warm can wait minutes for the server, so it reads the card's latest request (logo,
  // edits and settings that arrived meanwhile), not the one from when it was queued.
  const requestExportRef = useRef(requestExport)
  requestExportRef.current = requestExport
  useEffect(() => {
    if (!prewarmReady || prewarmedRef.current || !clip?.clip_id) return
    // A phone only pre-warms the 3 newest cards, a few seconds after the page settled: every pre-warm
    // draws a full-size overlay and uploads it, which made the page crawl with many cards.
    const onPhone = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768)
    if (onPhone && prewarmIndex >= PHONE_PREWARM_CARDS) return
    prewarmedRef.current = true
    queuePrewarm(async () => {
      try {
        if (onPhone) await sleep(PHONE_PREWARM_DELAY_MS)
        while (mountedRef.current) {
          const result = await requestExportRef.current({ backgroundPrewarm: true })
          // 'no-words': the clip has no cached subtitle words yet, so there is nothing worth pre-making.
          if (!result?.skipped || result.reason === 'no-words') return
          // Turned down: wait until the server is free, then try this card again. The cards behind
          // it wait too, which costs nothing: the server would turn them down for the same reason.
          do {
            await sleep(PREWARM_RETRY_MS)
            if (!mountedRef.current) return
          } while (!(await api.get('/export/prewarm-status')).data?.ready)
        }
      } catch {
        // Best-effort only: a failed pre-warm just means the click pays for the
        // encode, exactly as it did before.
      }
    })
  }, [clip?.clip_id, prewarmReady, prewarmIndex])

  const performDownload = async () => {
    setDownloadError('')
    try {
      setDownloading(true)
      // NOT queued — see the comment on queueDownloadTrigger above. Several
      // downloads can now encode/fetch concurrently instead of strictly one
      // after another.
      const data = await requestExport()
      // The download still happens; say why if the subtitles could not be added to it.
      if (data?.captions_problem) {
        setDownloadError(data.captions_problem)
        setTimeout(() => setDownloadError(''), 9000)
      }

      const fileUrl = resolveUrl(data.url)
      const downloadName = data.filename || `${clip.clip_id}-export.mp4`

      // The backend sends Content-Disposition: attachment on every clip file,
      // so a plain link click triggers a real, browser-streamed download —
      // cross-origin included, since that header (unlike the `download`
      // attribute, which browsers only honour same-origin) is what forces the
      // save. The browser starts writing to disk as the response arrives
      // instead of this needing to fetch().blob() the whole file into JS
      // memory first just to force-save it.
      //
      // Only the click itself is staggered through the shared queue — that's
      // the part that used to make browsers throttle/drop a few of five
      // near-simultaneous downloads, not the request that built the file.
      await queueDownloadTrigger(async () => {
        const link = document.createElement('a')
        link.href = fileUrl
        link.download = downloadName
        link.rel = 'noopener'
        link.style.display = 'none'
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        // Gives the browser's download manager a moment to actually pick up
        // this click before the next one in the queue fires.
        await new Promise(resolve => setTimeout(resolve, 200))
      })

      // Mark as downloaded once the save has been triggered.
      markDownloaded?.()
    } catch (err) {
      // Extract the most useful error detail from the server response
      const serverDetail = err?.response?.data?.detail
      const isNotFound = err?.response?.status === 404 || (typeof serverDetail === 'string' && serverDetail.toLowerCase().includes('not found'))
      const msg = isNotFound
        ? 'Clip file no longer available on the server. Please regenerate this clip.'
        : (typeof serverDetail === 'string' ? serverDetail : null)
          ?? err?.message
          ?? 'Export failed. Please try again.'
      setDownloadError(msg)
      // Stays long enough to be read (a 10-minute timeout used to vanish after 5 s, which looked like
      // nothing had happened); the next tap clears it at once.
      setTimeout(() => setDownloadError(''), 30000)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <article data-project-id={project.project_id} className={`repurpose-project-card${selectable ? ' project-selectable' : ''}${selected ? ' selected' : ''}`}>
      
      {/* Checked checkbox (Visible in multi-select mode) */}
      {selectable ? (
        <button
          className="project-select-check"
          type="button"
          onClick={e => { e.stopPropagation(); onSelect?.(project.project_id) }}
          aria-label={`${selected ? 'Deselect' : 'Select'} ${title}`}
          aria-pressed={selected}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{selected ? 'check_circle' : 'radio_button_unchecked'}</span>
        </button>
      ) : null}

      {/* 
        PREVIEW PHONE BOX FRAME:
        - Simulates a mobile phone display (.repurpose-project-preview in index.css).
        - Renders a black backing stage (.repurpose-card-canvas) with the scaled foreground <video> player and logo overlays inside it.
      */}
      <div className="repurpose-project-preview" data-theme="dark">
        <div className="repurpose-card-canvas" style={{ background: bgType === 'blur' ? '#0a0a0f' : bgColor, ...(preview.canvasId !== DEFAULT_CANVAS ? { aspectRatio: `${STAGE_W} / ${preview.stageH}`, width: 'min(60%, 160px)' } : {}) }}>

          {/* Blurred background video fill (only when the chosen background is Blur). */}
          {bgType === 'blur' && clipUrl && !preview.isFillLayout ? (
            sourceCrop(clip) ? (
              // A clip whose borders are cropped at download: the crop box covers the card.
              <div
                className="repurpose-card-blur-bg"
                style={{
                  ...sourceCropCoverStyle(clip, STAGE_W, preview.stageH),
                  ...blurPreviewStyle(preview.blurStrength),
                }}
              >
                {/* The thumbnail as the poster, blurred with the rest: a video that only has its metadata loaded paints nothing on phones, which left this background black. */}
                <video ref={blurBgRef} src={clipUrl} poster={thumbUrl || undefined} muted playsInline loop preload="metadata" style={sourceCropVideoStyle(clip)} />
              </div>
            ) : (
              <video
                ref={blurBgRef}
                className="repurpose-card-blur-bg"
                src={clipUrl}
                poster={thumbUrl || undefined}
                muted
                playsInline
                loop
                preload="metadata"
                style={{
                  // Same blur as the editor preview and the download's Blur layout (blurLayout.js).
                  ...blurPreviewStyle(preview.blurStrength),
                }}
              />
            )
          ) : null}

          {/* Twitch format: the facecam panel (top). Its video follows the gameplay video's hover play through blurBgRef. */}
          {preview.topPanel && clipUrl ? (
            <div style={{ position: 'absolute', left: `${(preview.topPanel.left / STAGE_W) * 100}%`, top: `${(preview.topPanel.top / preview.stageH) * 100}%`, width: `${(preview.topPanel.w / STAGE_W) * 100}%`, height: `${(preview.topPanel.h / preview.stageH) * 100}%`, overflow: 'hidden', background: '#000', zIndex: 1, borderRadius: preview.topPanel.radius || 0 }}>
              {/* the media box (cover-scaled picture shifted inside the panel); R162: its video shows only the smart-crop box of a Podcast split clip */}
              <div style={{
                position: 'absolute',
                width: `${(preview.topPanel.media.w / preview.topPanel.w) * 100}%`,
                height: `${(preview.topPanel.media.h / preview.topPanel.h) * 100}%`,
                left: `${(-preview.topPanel.media.offX / preview.topPanel.w) * 100}%`,
                top: `${(-preview.topPanel.media.offY / preview.topPanel.h) * 100}%`,
                overflow: 'hidden',
              }}>
                <video
                  ref={blurBgRef}
                  src={clipUrl}
                  poster={thumbUrl || undefined}
                  muted
                  playsInline
                  loop
                  preload="none"
                  style={preview.fillCrop ? sourceCropVideoStyle(clip) : { position: 'absolute', width: '100%', height: '100%', left: 0, top: 0, maxWidth: 'none', objectFit: 'fill' }}
                />
              </div>
            </div>
          ) : null}

          {/* Speaker, whole picture with bars: a blurred copy of the thumbnail behind it (black bars need nothing). */}
          {preview.speakerBars && preview.speakerChoice.bars !== 'black' && thumbUrl ? (
            <img src={thumbUrl} alt="" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(8px) brightness(0.8)', transform: 'scale(1.15)', pointerEvents: 'none' }} />
          ) : null}

          {/* Main video streaming box wrapper. Dynamic positioning styles are mapped from calculations. */}
          <div
            className="repurpose-card-video-box"
            style={{
              left: `${(preview.videoBox.l / STAGE_W) * 100}%`,
              top: `${(preview.videoBox.t / preview.stageH) * 100}%`,
              width: `${(preview.videoBox.w / STAGE_W) * 100}%`,
              height: `${(preview.videoBox.h / preview.stageH) * 100}%`,
              // The opacity gate exists to avoid a flash of empty box before the
              // video has something to show. A poster is painted straight away
              // without waiting on any media event, so once there's a thumbnail
              // there is nothing to hide — and waiting is what blanked these
              // cards on phones, where the readiness events may never fire.
              opacity: (thumbUrl || videoReady) ? 1 : 0,
            }}
          >
            {clipUrl ? (
              // For a clip cropped at download, this box holds the editor's crop/zoom and hides the
              // file's borders; otherwise it takes no part in the layout (display: contents).
              <div style={(sourceCrop(clip) && !preview.isFillLayout) || followOn
                ? { ...(videoCropStyle(preview.videoBox) || { position: 'absolute', inset: 0 }), overflow: 'hidden' }
                : { display: 'contents' }}>
              {/* 
                DYNAMIC STREAM PLAYBACK MOUSE-HOVERS:
                - Gathers stream from clips/ URL.
                - onMouseEnter: Triggers automatic playback when user hovers their mouse.
                - onMouseLeave: Pauses and returns video to starting frame (time = 0) when cursor exits card.
              */}
              <video
                src={clipUrl}
                /* The generated thumbnail, so the card shows the clip without
                   needing a decoded video frame. Mobile browsers load metadata
                   without decoding, so onLoadedData/onCanPlay never fire there
                   and the box below stayed at opacity 0 — leaving only the
                   background and hook text. Desktop hid this because hovering
                   calls play(), which forces a decode. */
                poster={thumbUrl || undefined}
                style={followOn ? followVideoStyle(followSet, followSrc.w, followSrc.h, followBoxW, followBoxH, 0) : ((!preview.isFillLayout && sourceCropVideoStyle(clip, preview.videoBox?.mediaW || preview.videoBox?.w, preview.videoBox?.mediaH || preview.videoBox?.h)) || videoCropStyle(preview.fillCrop ? expandBoxForCrop(preview.videoBox, clip) : preview.videoBox))}
                muted
                playsInline
                loop
                // With a thumbnail there's nothing to show before playing, so
                // don't open a video request per card while the page loads.
                preload={thumbUrl ? 'none' : 'metadata'}
                onLoadedMetadata={() => setVideoReady(true)}
                onLoadedData={() => setVideoReady(true)}
                onCanPlay={() => setVideoReady(true)}
                onError={() => setVideoReady(true)}
                onPlay={event => {
                  // Follow people (Meme / Reddit): the picture inside the box moves with the face.
                  if (followOn && event.currentTarget.requestVideoFrameCallback) {
                    const video = event.currentTarget
                    const move = () => {
                      if (video.paused) return
                      video.style.left = followLeft(followSet, followSrc.w, followSrc.h, followBoxW, followBoxH, video.currentTime || 0)
                      video.requestVideoFrameCallback(move)
                    }
                    move()
                    return
                  }
                  // Speaker: move the picture with the face while it plays (one update per decoded frame).
                  if (!preview.isSpeakerLayout || preview.speakerBars) return
                  const video = event.currentTarget
                  const cropBox = sourceCrop(clip)           // R162: the layout works on the smart-cropped picture, the element holds the whole file
                  const sw = cropBox ? cropBox.w : Number(clip?.source_w) > 0 ? Number(clip.source_w) : 0
                  const sh = cropBox ? cropBox.h : Number(clip?.source_h) > 0 ? Number(clip.source_h) : 0
                  if (!sw || !sh || !video.requestVideoFrameCallback) return
                  const step = () => {
                    if (video.paused) return
                    const at = speakerStage(preview.speakerGraph, sw, sh, STAGE_W, video.currentTime || 0, STAGE_W / preview.stageH)
                    video.style.left = `${(-(at.offX + (cropBox ? cropBox.x * (at.mediaW / cropBox.w) : 0)) / STAGE_W) * 100}%`
                    video.requestVideoFrameCallback(step)
                  }
                  step()
                }}
                onMouseEnter={event => {
                  event.currentTarget.play().catch(() => {})
                  const bg = blurBgRef.current
                  if (bg) {
                    bg.currentTime = event.currentTarget.currentTime
                    bg.play().catch(() => {})
                  }
                }}
                onMouseLeave={event => {
                  event.currentTarget.pause()
                  event.currentTarget.currentTime = 0
                  if (followOn) event.currentTarget.style.left = followLeft(followSet, followSrc.w, followSrc.h, followBoxW, followBoxH, 0)
                  const bg = blurBgRef.current
                  if (bg) {
                    bg.pause()
                    bg.currentTime = 0
                  }
                }}
              />
              </div>
            ) : (
              <div className="repurpose-project-preview-empty">
                <span className="material-symbols-outlined">movie</span>
              </div>
            )}
          </div>

          {/* Canvas-generated overlay text title hook layer (sitting on top of the video player) */}
          {overlayImage ? (
            <img className="repurpose-card-overlay-image" src={overlayImage} alt="" aria-hidden="true" />
          ) : null}

        </div>
        
        {/* Mobile ratio badge */}
        {!previewOnly ? <span className="repurpose-project-badge">9:16 preview</span> : null}
      </div>

      {!previewOnly ? (
      <>
      {/* Card controls and description footer */}
      <div className="repurpose-project-body">
        <h3 className="bento-title">{title}</h3>
        <p className="bento-meta">
          <span className="material-symbols-outlined" style={{ fontSize: 12 }}>calendar_today</span>
          {formatDate(project.created_at)}
          {/* How long this clip actually took, per phase. The processing card
              shows the same numbers but closes seconds after the clip appears,
              so this is the copy that survives long enough to be read. */}
          {clipTimings && <span style={{ opacity: 0.75 }}> · {clipTimings}</span>}
        </p>        {/* Inline export error (shown when clip file is missing, e.g. wiped by Render restart) */}
        {downloadError && (
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: 6,
            padding: '8px 10px', borderRadius: 7, marginBottom: 8,
            background: 'rgba(255, 90, 61, 0.1)',
            border: '1px solid rgba(255, 90, 61, 0.35)',
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: 14, color: 'var(--accent)', flexShrink: 0, marginTop: 1 }}>error</span>
            <span style={{ fontSize: 11, color: 'var(--accent)', lineHeight: 1.4 }}>{downloadError}</span>
          </div>
        )}

        {/* Downloaded indicator */}
        {isDownloaded && !selectable && (
          <div style={{
            position: 'absolute', top: 8, right: 8,
            padding: '4px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600,
            background: 'rgba(76,175,80,0.2)', color: 'var(--ok)', border: '1px solid rgba(76,175,80,0.4)',
          }}>
            ✓ Downloaded
          </div>
        )}

        {/* The campaign prompt turned this clip down: standard text on screen was written instead. */}
        {campaignDeclinedNote(clip) && !selectable ? (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 8, fontSize: 11, lineHeight: 1.4, color: 'var(--text-muted)' }}>
            <span className="material-symbols-outlined" style={{ fontSize: 14, flexShrink: 0, marginTop: 1 }}>info</span>
            <span>{campaignDeclinedNote(clip)}</span>
          </div>
        ) : null}

        {/* Buttons (Caption, Download and Edit) */}
        <div className="repurpose-project-actions">
          {/* Caption button: Copy generated caption to clipboard */}
          <button className="btn btn-glass btn-sm" type="button" onClick={selectable ? () => onSelect?.(project.project_id) : handleCopyCaption} disabled={!selectable && (!clip?.clip_caption)}>
            <span className="material-symbols-outlined" style={{ fontSize: 14 }}>{selectable ? 'close' : 'content_copy'}</span>
            {selectable ? selected ? 'Deselect' : 'Pick' : 'Caption'}
          </button>
          {!selectable ? (
            <button className="btn btn-glass btn-sm" type="button" title="Shuffle caption: new words, with the video credit" aria-label="Shuffle caption" onClick={handleShuffleCaption} disabled={shuffling || !clip?.clip_id} style={{ paddingLeft: 8, paddingRight: 8 }}>
              <span className="material-symbols-outlined" style={{ fontSize: 14 }}>{shuffling ? 'progress_activity' : 'auto_awesome'}</span>
            </button>
          ) : null}

          {/* Download button: Renders heavy export via FastAPI on click */}
          <button className="btn btn-glass btn-sm" type="button" onClick={selectable ? () => onSelect?.(project.project_id) : handleDownload} disabled={!selectable && (downloading || !clip?.clip_id)}>
            <span className="material-symbols-outlined" style={{ fontSize: 14 }}>{selectable ? selected ? 'check_circle' : 'radio_button_unchecked' : isDownloaded ? 'check_circle' : 'download'}</span>
            {selectable ? selected ? 'Selected' : 'Select' : downloading ? (downloadSeconds >= 3 ? `Exporting ${downloadSeconds}s` : 'Exporting') : isDownloaded ? 'Downloaded' : 'Download'}
          </button>

          {/* Edit button: Navigates user to the advanced timeline video editor */}
          <button className="btn btn-solid-white btn-sm" type="button" onClick={selectable ? () => onSelect?.(project.project_id) : () => onEdit(project, clip)}>
            <span className="material-symbols-outlined" style={{ fontSize: 14 }}>{selectable ? 'close' : 'edit'}</span>
            {selectable ? selected ? 'Deselect' : 'Pick' : 'Edit'}
          </button>
        </div>
      </div>

      </>
      ) : null}

      {/* Hover delete trash icon (only visible when not in select mode) */}
      {!selectable && !previewOnly && onDelete ? (
        <button className="bento-delete-btn" onClick={e => { e.stopPropagation(); onDelete(project) }} title="Delete project" aria-label={`Delete ${project.title || 'Untitled Project'}`}>
          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span>
        </button>
      ) : null}

    </article>
  )
}


// ── SUB-COMPONENT 7: DASHED "ADD NEW PROJECT" CARD BENTO ──
// - Purpose: Dashed placeholder card allowing users to easily launch the creation wizards.
// - Styled by .bento-new and .bento-new-inner in index.css.

function NewProjectCard({ onClick, label = 'New Project', sub = 'Start from a URL or upload', icon = 'add' }) {
  return (
    <article className="bento-card bento-new" onClick={onClick} tabIndex={0} role="button" aria-label="Create new project"
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onClick() }}>
      <div className="bento-new-inner">
        {/* Plus / Transform Material Icon */}
        <div className="bento-new-icon">
          <span className="material-symbols-outlined" style={{ fontSize: 24, fontVariationSettings: "'FILL' 1" }}>{icon}</span>
        </div>
        <p className="bento-new-label">{label}</p>
        <p className="bento-new-sub">{sub}</p>
      </div>
    </article>
  )
}


// ── LAST-KNOWN PROJECT LIST ──
// Purpose: paint the grid instantly on arrival instead of showing a spinner
// while re-fetching a list that rarely changes. Treated as a display cache
// only — the server response always replaces it.
const PROJECTS_CACHE_KEY = 'projectsCache'

// Stored compact: each logo image once in `logos`, clips pointing at it (same
// form the server sends, see fetchProjectLibrary). The full list repeated the
// logo per clip, outgrew the browser's storage, and the failed write left an
// old list behind that was painted first on every visit.
function readCachedProjects() {
  try {
    const cached = JSON.parse(localStorage.getItem(scopedKey(PROJECTS_CACHE_KEY)) || 'null')
    if (Array.isArray(cached)) return cached // older full-list format
    if (cached && Array.isArray(cached.projects)) return expandProjectLogos(cached.projects, cached.logos)
    return []
  } catch {
    return []
  }
}

function writeCachedProjects(projects, logos = {}) {
  const idByImage = new Map(Object.entries(logos).map(([id, image]) => [image, id]))
  const compact = projects.map(project => ({
    ...project,
    clips: (project.clips || []).map(clip => {
      const logo = clip?.editor_payload?.logo
      const id = typeof logo === 'string' ? idByImage.get(logo) : null
      return id ? { ...clip, editor_payload: { ...clip.editor_payload, logo: `${LOGO_REF_PREFIX}${id}` } } : clip
    }),
  }))
  const usedIds = new Set()
  compact.forEach(project => (project.clips || []).forEach(clip => {
    const logo = clip?.editor_payload?.logo
    if (typeof logo === 'string' && logo.startsWith(LOGO_REF_PREFIX)) usedIds.add(logo.slice(LOGO_REF_PREFIX.length))
  }))
  const usedLogos = Object.fromEntries([...usedIds].map(id => [id, logos[id]]))
  try {
    localStorage.setItem(scopedKey(PROJECTS_CACHE_KEY), JSON.stringify({ projects: compact, logos: usedLogos }))
  } catch {
    // Too big for this browser's storage: drop the cache instead of leaving an
    // older list behind to be shown first next time.
    try { localStorage.removeItem(scopedKey(PROJECTS_CACHE_KEY)) } catch { /* storage blocked */ }
  }
}

// ── PRIMARY CONTROLLER COMPONENT: PROJECTS PAGE VIEW ──

// The Projects page has two sections: Clipper (long video -> clips, one compact card per project) and Reclipper (this page as it
// always was). The switch lives in the URL (?tab=clipper) so links and the back button land on the right one.
export default function ProjectsPage() {
  return <ReclipperProjects />
}

function ReclipperProjects() {
  const navigate = useNavigate()
  
  // STATE MANAGEMENT VARIABLES:
  // Seed from the last known list so returning to this page paints immediately
  // instead of replacing the whole grid with a spinner for data that is almost
  // always unchanged. The fetch below still runs and overwrites this.
  const [projects, setProjects] = useState(readCachedProjects)
  const [loading, setLoading] = useState(() => readCachedProjects().length === 0)
  // True once the server's list has arrived (as opposed to the cached copy
  // painted on arrival). Scroll-back and pre-warm wait for it.
  const [serverLoaded, setServerLoaded] = useState(false)
  const logosRef = useRef({})
  const [search, setSearch] = useState('')                      // Tracks input text inside filter search box
  const [deleteTarget, setDeleteTarget] = useState(null)        // Active project object flagged for deletion modal
  const [activeJobs, setActiveJobs] = useState([])              // Array of background rendering tasks currently running
  const [activeType, setActiveType] = useState('repurpose')     // Switch state tab active ('repurpose' vs 'long')
  const [selectMode, setSelectMode] = useState(false)            // Enables checkbox multi-select mode
  const [selectedProjectIds, setSelectedProjectIds] = useState(() => new Set()) // Set containing multi-checked project IDs
  const [bulkDeleting, setBulkDeleting] = useState(false)        // Tracks bulk deletion request status
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false) // Bulk delete asks before wiping N projects
  const [downloadedClips, setDownloadedClips] = useState(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(scopedKey('downloadedClips')) || '[]'))
    } catch {
      return new Set()
    }
  })
  const [redownloadConfirm, setRedownloadConfirm] = useState(null)  // { clipId, start } pending redownload confirmation
  const [redownloadAllowed, setRedownloadAllowed] = useState(new Set())  // Clips allowed to redownload
  const pollRef = useRef(null)
  // Job ids already counted as finished, so the poll can tell a job that *just*
  // completed from the ones that completed long ago and never leave the list.
  const seenDoneJobsRef = useRef(new Set())

  // Download tracking helpers
  //
  // The functional form is required, not stylistic: downloading several clips at
  // once fires several of these at nearly the same moment, and reading
  // downloadedClips out of the render closure meant each one copied the SAME
  // stale Set. Last write won and every other tick was lost, from both state and
  // localStorage — which is exactly the "downloaded mark not working" report.
  const markAsDownloaded = (clipId) => {
    setDownloadedClips(prev => {
      if (prev.has(clipId)) return prev
      const updated = new Set(prev).add(clipId)
      try {
        localStorage.setItem(scopedKey('downloadedClips'), JSON.stringify([...updated]))
      } catch { /* private mode or full quota — the tick just won't survive a reload */ }
      return updated
    })
  }

  const isClipDownloaded = (clipId) => downloadedClips.has(clipId)

  // Mirror the list to the cache on every change, not just on fetch, so deletes
  // are reflected too — otherwise a deleted project would reappear for a moment
  // on the next visit, until the fetch came back.
  useEffect(() => {
    if (serverLoaded) writeCachedProjects(projects, logosRef.current)
  }, [projects, serverLoaded])

  // 1. QUERY PROJECTS FROM SERVER
  const loadProjects = useCallback(async () => {
    try {
      const data = await fetchProjectLibrary()
      const serverProjects = data.projects
      logosRef.current = data.logos
      // Before the cards render, so clips using the default logo draw it on
      // the first paint even on a device that has never stored it.
      setServerDefaultLogo(data.default_logo)
      // Never overwrite a non-empty local list with an empty server response —
      // empty could mean a disk/storage hiccup, not that the user has no clips.
      setProjects(prev => serverProjects.length > 0 ? serverProjects : prev)
      setServerLoaded(true)
    } catch {
      // silent fail
    } finally {
      setLoading(false)
    }
  }, [])

  // 2. QUERY ACTIVE BACKGROUND RENDERS
  const loadJobs = useCallback(async () => {
    try {
      const { data } = await api.get('/api/v2/repurpose/jobs')
      const all = data?.jobs || []
      // Jobs already finished before this page loaded are not "just completed" —
      // record them so the poll doesn't fire a redundant reload on its first tick.
      all.forEach(j => { if (j.status === 'done') seenDoneJobsRef.current.add(j.job_id) })
      // Keeps only active jobs (filters finished, failed, or cancelled jobs)
      const jobs = all.filter(j => j.status !== 'done' && j.status !== 'failed' && j.status !== 'interrupted')
      setActiveJobs(jobs)
      return jobs
    } catch {
      return []
    }
  }, [])

  // Initialization lifecycle hook: Runs queries automatically on first boot (in parallel for speed)
  useEffect(() => {
    let backstop = null
    let cancelled = false
    loadJobs()

    // Backstop for a race this fetch can lose: leaving the editor without
    // clicking Export saves via a fire-and-forget request kicked off as the
    // editor unmounts — normal in-app navigation (the editor's own Close
    // button, the app's nav) now waits for that save before landing here
    // (see editorSaveGuard.js), but browser back/forward can't be
    // intercepted that way. If THIS fetch above happened to win that race,
    // it loaded the pre-edit data — and nothing else would ever refetch, so
    // it would stay wrong for the rest of the session. One silent extra
    // fetch a beat later self-heals that, at the cost of one harmless GET
    // on every visit.
    //
    // Started only after the first fetch finishes: the two used to download the
    // whole list at the same time on every visit.
    loadProjects().then(() => {
      if (!cancelled) backstop = setTimeout(() => { loadProjects() }, 1400)
    })
    return () => { cancelled = true; clearTimeout(backstop) }
  }, [loadProjects, loadJobs])

  // Scroll back to the project the user just came from (e.g. after editing a clip),
  // so returning to Projects lands on the same card instead of jumping to the top.
  // Waits for the SERVER list: run on the cached list, the card could be missing
  // (and the saved id was thrown away), or the real list arrived and shifted
  // everything, leaving the screen on some other project. Anchored by project_id;
  // re-centred a couple of times while images and videos settle.
  const scrollRestoredRef = useRef(false)
  useEffect(() => {
    if (!serverLoaded || scrollRestoredRef.current) return
    let targetId
    try { targetId = sessionStorage.getItem('rc_last_project') } catch { targetId = null }
    if (!targetId) return
    if (!projects.some(project => project.project_id === targetId)) return
    scrollRestoredRef.current = true
    try { sessionStorage.removeItem('rc_last_project') } catch { /* ignore */ }
    const center = () => {
      const el = document.querySelector(`[data-project-id="${targetId}"]`)
      if (el) el.scrollIntoView({ block: 'center' })
      return el
    }
    requestAnimationFrame(() => {
      const el = center()
      if (el) {
        el.classList.add('project-just-returned')
        setTimeout(() => el.classList.remove('project-just-returned'), 1600)
      }
      setTimeout(center, 350)
      setTimeout(center, 1000)
    })
  }, [serverLoaded, projects])

  // 3. BACKGROUND SCHEDULER POLLING:
  // - If any rendering jobs are active, polls the backend server every 3 seconds for progress meter % updates.
  // - Refreshes the project folders list automatically as soon as any render successfully completes!
  useEffect(() => {
    if (pollRef.current) clearInterval(pollRef.current)

    if (activeJobs.length > 0) {
      pollRef.current = setInterval(async () => {
        try {
          const { data } = await api.get('/api/v2/repurpose/jobs')
          const all = data?.jobs || []
          const stillActive = all.filter(j => j.status !== 'done' && j.status !== 'failed' && j.status !== 'interrupted')
          // Only push new state when the active set actually changed — an unchanged
          // poll used to re-render the whole grid every 3 seconds for nothing.
          setActiveJobs(prev => (
            prev.length === stillActive.length
              && prev.every((job, i) => (
                job.job_id === stillActive[i].job_id
                && job.status === stillActive[i].status
                && job.progress === stillActive[i].progress
              ))
              ? prev
              : stillActive
          ))

          // Reload only when a job has *just* finished. Completed jobs stay in this
          // list forever, so reloading whenever any 'done' job exists meant a full
          // project refetch (and a full grid re-render) every 3 seconds, permanently.
          const newlyDone = all.filter(j => j.status === 'done' && !seenDoneJobsRef.current.has(j.job_id))
          if (newlyDone.length > 0) {
            newlyDone.forEach(j => seenDoneJobsRef.current.add(j.job_id))
            loadProjects() // Refresh list since a new video is ready
          }
          if (stillActive.length === 0) {
            clearInterval(pollRef.current)
            pollRef.current = null
          }
        } catch {/* silent fail */}
      }, 3000)
    }

    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [activeJobs.length, loadProjects])

  // Single project deletion confirm handler
  const handleDeleteConfirm = useCallback((projectId) => {
    setProjects(prev => prev.filter(p => p.project_id !== projectId))
    setDeleteTarget(null)
  }, [])

  // 4. REAL-TIME SEARCH TEXT FILTER:
  // - Triggers instantly as you type inside the search bar. Filters titles matching search queries.
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? projects.filter(p => String(p.title || '').toLowerCase().includes(q)) : projects
  }, [projects, search])

  // Categorizes projects between Repurpose (clips) vs Long-to-short formats
  const repurposeProjects = useMemo(() => filtered.filter(isRepurposeProject), [filtered])
  const longToShortProjects = useMemo(() => filtered.filter(project => !isRepurposeProject(project)), [filtered])
  
  // Resolves currently visible projects based on active selected tab
  const activeProjects = activeType === 'repurpose' ? repurposeProjects : longToShortProjects
  const activeProjectIds = useMemo(() => activeProjects.map(project => project.project_id), [activeProjects])
  const selectedCount = selectedProjectIds.size
  const allVisibleSelected = activeProjectIds.length > 0 && activeProjectIds.every(projectId => selectedProjectIds.has(projectId))

  const hasActiveJobs = activeJobs.length > 0

  // Toggles select checks mode on or off
  const toggleSelectMode = () => {
    setSelectMode(prev => {
      const next = !prev
      if (!next) setSelectedProjectIds(new Set()) // Empty checkbox set on cancel
      return next
    })
  }

  // Toggles selection check on a single bento card
  const toggleProjectSelection = projectId => {
    setSelectedProjectIds(prev => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  // Checks or unchecks all visible items inside the grid
  const toggleSelectAllVisible = () => {
    setSelectedProjectIds(prev => {
      const next = new Set(prev)
      if (allVisibleSelected) {
        activeProjectIds.forEach(projectId => next.delete(projectId))
      } else {
        activeProjectIds.forEach(projectId => next.add(projectId))
      }
      return next
    })
  }

  // BATCH/BULK DELETION: Calls FastAPI bulk delete endpoint `/projects/bulk-delete` with all selected IDs
  const deleteSelectedProjects = async () => {
    const ids = Array.from(selectedProjectIds)
    if (!ids.length || bulkDeleting) return
    setConfirmBulkDelete(false)
    setBulkDeleting(true)
    try {
      const { data } = await api.post('/projects/bulk-delete', { project_ids: ids })
      const deletedIds = Array.isArray(data?.deleted) ? data.deleted : []
      // Updates local library list
      setProjects(prev => prev.filter(project => !deletedIds.includes(project.project_id)))
      setSelectedProjectIds(prev => {
        const next = new Set(prev)
        deletedIds.forEach(projectId => next.delete(projectId))
        return next
      })
      if (deletedIds.length) setSelectMode(false)
    } catch (err) {
      console.error('Bulk delete failed:', err)
    } finally {
      setBulkDeleting(false)
    }
  }

  // ADVANCED EDITOR OPENER: Launches advanced video timeline stage.
  // - Caches timeline lists in localStorage browser storage so changes stay persistent.
  const openRepurposeEditor = (project, rawClip) => {
    if (!rawClip?.clip_id) return
    // Hand over the newest edits this device knows of (same pick the card uses),
    // so the editor never opens an older version than the card was showing.
    const fresh = pickFresherEdits(rawClip)
    const clip = Object.keys(fresh).length ? { ...rawClip, editor_payload: fresh } : rawClip
    const clips = (project.clips || []).map(item => (item.clip_id === clip.clip_id ? clip : item))
    // Remember which project we're leaving from so we can scroll back to it on return.
    try { sessionStorage.setItem('rc_last_project', project.project_id) } catch { /* storage blocked */ }
    // Storage is a FALLBACK for reloads and deep links, never the transport.
    //
    // These writes used to be unguarded and sat directly in front of navigate(),
    // so anything that made localStorage throw — a full quota, private browsing,
    // an iOS home-screen web app whose storage bucket got evicted — stopped Edit
    // from opening at all, while every other button kept working because none of
    // them writes storage before acting.
    try {
      localStorage.setItem('editClip', JSON.stringify(clip))
      localStorage.setItem('editClipList', JSON.stringify(clips))
      localStorage.setItem('editClipProjectId', project.project_id)
    } catch { /* the route state below carries the clip regardless */ }
    navigate(`/editor/${clip.clip_id}`, {
      state: {
        // The clip itself travels with the navigation, so the editor never
        // depends on storage having survived.
        clip,
        clipList: clips,
        projectId: project.project_id,
        bgType: clip.background_type || 'black',
        bgColor: clip.background_color || '#111827',
        blurOpacity: clip.blur_opacity ?? 0.5,
      },
    })
  }

  return (
    <div className="proj-page mobile-page mobile-projects-page">

      {/* ── SECTION A: PAGE HEADER & CONTROLS ── */}
      <div className="proj-header mobile-page-hero">
        <div>
          <h1 className="proj-heading">Projects</h1>
          {/* Library status description (Calculates length, mentions auto-delete timer) */}
          <p className="proj-subheading">
            {loading ? 'Loading your projects…' : `${projects.length} project${projects.length !== 1 ? 's' : ''} · auto-deleted after 7 days${serverLoaded ? '' : ' · refreshing…'}`}
          </p>
        </div>

        {/* 
          ACTIONS BAR:
          1. Filter Search bar (with Google search icon inside).
          2. Multi-selection trigger toggle.
          3. Glowing "New Project" launcher button (.dk-action-btn in index.css).
        */}
        <div className="proj-header-actions">
          <div className="proj-search-wrap">
            <span className="material-symbols-outlined proj-search-icon" style={{ fontSize: 15 }}>search</span>
            <input 
              className="proj-search" 
              placeholder="Filter projects…" 
              value={search} 
              onChange={e => setSearch(e.target.value)} 
            />
          </div>
          
          {/* Checkbox selector mode click */}
          <button className={`btn btn-glass btn-sm project-select-mode-btn${selectMode ? ' active' : ''}`} type="button" onClick={toggleSelectMode} disabled={loading || projects.length === 0}>
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{selectMode ? 'close' : 'edit_square'}</span>
            {selectMode ? 'Done' : 'Edit'}
          </button>
          
          {/* New Project launch shortcut */}
          <button className="dk-action-btn" onClick={() => navigate('/repurpose')}>
            <span className="material-symbols-outlined" style={{ fontSize: 15, fontVariationSettings: "'FILL' 1" }}>add</span>
            New Project
          </button>
        </div>
      </div>


      {/* ── SECTION B: ACTIVE RENDER JOBS NOTICE BANNER ──
          - Cyan-blue colored alert panel that slides open if a background render is active.
      */}
      {hasActiveJobs && (
        <div style={{
          marginBottom: 20,
          padding: '14px 20px',
          borderRadius: 8,
          background: 'rgba(92,225,230,0.08)',
          border: '1px solid rgba(92,225,230,0.28)',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}>
          <span className="material-symbols-outlined anim-spin" style={{ fontSize: 20, color: 'var(--info)' }}>progress_activity</span>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
              {activeJobs.length} clip generation{activeJobs.length > 1 ? 's' : ''} in progress
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Processing in the background — this page refreshes automatically when done.
            </div>
          </div>
        </div>
      )}


      {/* ── SECTION C: DETAILED STATISTICS METRIC BAR ──
          - Horizontal table summarising total counts, clip breakdowns, and auto-delete settings.
          - Styled by .proj-stats inside index.css.
      */}
      {!loading && projects.length > 0 && (
        <div className="proj-stats">
          <div className="proj-stat">
            <span className="proj-stat-value">{projects.length}</span>
            <span className="proj-stat-label">Total Projects</span>
          </div>
          <div className="proj-stat-divider" />
          <div className="proj-stat">
            <span className="proj-stat-value">{projects.filter(isRepurposeProject).length}</span>
            <span className="proj-stat-label">Repurpose</span>
          </div>
          <div className="proj-stat-divider" />
          <div className="proj-stat">
            <span className="proj-stat-value">{projects.filter(project => !isRepurposeProject(project)).length}</span>
            <span className="proj-stat-label">Long-to-Short</span>
          </div>
          <div className="proj-stat-divider" />
          <div className="proj-stat">
            <span className="proj-stat-value">{projects.reduce((acc, p) => acc + (p.clips?.length || 0), 0)}</span>
            <span className="proj-stat-label">Clips Generated</span>
          </div>
          <div className="proj-stat-divider" />
          <div className="proj-stat">
            <span className="proj-stat-value" style={{ color: 'var(--warn)' }}>30 days</span>
            <span className="proj-stat-label">Auto-delete</span>
          </div>
        </div>
      )}


      {/* ── SECTION D: PROJECT TYPE SEGMENTED TAB SWITCHES & BULK ACTIONS ──
          - Segmented tabs allowing you to toggle between Repurpose (meme clips) vs Long-to-short dashboards.
          - Multi-delete controls appear next to the tabs if multi-select mode is turned on.
      */}
      {!loading && (
        <div className="project-toolbar">
          {/* Bulk check list controls (Only visible during Select mode) */}
          {selectMode ? (
            <div className="project-bulk-actions">
              {/* Select/Unselect visible projects inside the current tab */}
              <button className="btn btn-glass btn-sm" type="button" onClick={toggleSelectAllVisible} disabled={activeProjectIds.length === 0}>
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{allVisibleSelected ? 'check_box' : 'select_all'}</span>
                {allVisibleSelected ? 'Clear All' : 'Select All'}
              </button>
              
              {/* Red batch delete button (shows amount checked inside braces, e.g. "Delete Selected (3)") */}
              <button className="btn btn-danger btn-sm" type="button" onClick={() => setConfirmBulkDelete(true)} disabled={selectedCount === 0 || bulkDeleting}>
                <span className={`material-symbols-outlined${bulkDeleting ? ' anim-spin' : ''}`} style={{ fontSize: 16 }}>{bulkDeleting ? 'progress_activity' : 'delete'}</span>
                {bulkDeleting ? 'Deleting...' : `Delete Selected${selectedCount ? ` (${selectedCount})` : ''}`}
              </button>
            </div>
          ) : null}

        </div>
      )}


      {/* ── SECTION E: CORE BENTO PROJECTS GRID ──
          - Renders 3 grid states:
            1. Loading: Shows grey pulsing card placeholders (.bento-skeleton).
            2. Empty library placeholder (.bento-empty) with big folder icons.
            3. Active board grid rendering active rendering meters and finished project folders.
      */}
      {loading ? (
        /* LOADING GRID */
        <div className="bento-grid stagger">
          {Array.from({ length: 6 }).map((_, i) => <BentoSkeleton key={i} />)}
        </div>
      ) : activeProjects.length === 0 && !(activeType === 'repurpose' && hasActiveJobs) ? (
        /* EMPTY DASHBOARD VIEWPORT */
        <div className="bento-empty">
          <div className="bento-empty-icon">
            <span className="material-symbols-outlined" style={{ fontSize: 32, color: 'rgba(255,255,255,0.18)' }}>
              {search ? 'search_off' : 'folder_open'}
            </span>
          </div>
          <h2 className="bento-empty-title">{search ? 'No matches found' : activeType === 'repurpose' ? 'No repurpose projects yet' : 'No long-to-short clips yet'}</h2>
          <p className="bento-empty-sub">
            {search ? 'Try a different keyword.' : activeType === 'repurpose' ? 'Transform an existing video into a meme-style clip.' : 'Generate short clips from a full video.'}
          </p>
          {/* Quick wizard launcher shortcut */}
          <button className="dk-action-btn" onClick={() => { if (search) setSearch(''); else navigate(activeType === 'repurpose' ? '/repurpose' : '/studio') }}>
            {search ? 'Clear filter' : activeType === 'repurpose' ? 'New Repurpose' : 'New Long-to-Short'}
          </button>
        </div>
      ) : activeType === 'repurpose' ? (
        /* ACTIVE REPURPOSE GRID: Displays active rendering tasks and completed meme stages with video previews. */
        <div className="repurpose-project-grid">
          
          {/* RENDERING PROGRESS LOADER CARDS */}
          {activeJobs.map(job => (
            <ProcessingCard
              key={job.job_id}
              job={job}
              onComplete={loadProjects}
            />
          ))}
          
          {/* REPURPOSE MEME PROJECTS FEED */}
          {repurposeProjects.map((project, projectIndex) => (
            <RepurposeProjectCard
              key={project.project_id}
              project={project}
              prewarmIndex={projectIndex}
              onEdit={openRepurposeEditor}
              onDelete={setDeleteTarget}
              selectable={selectMode}
              selected={selectedProjectIds.has(project.project_id)}
              onSelect={toggleProjectSelection}
              isDownloaded={isClipDownloaded(project.clips?.[0]?.clip_id)}
              markDownloaded={() => markAsDownloaded(project.clips?.[0]?.clip_id)}
              onRedownloadConfirm={start => setRedownloadConfirm({ clipId: project.clips?.[0]?.clip_id, start })}
              forceRedownloadAllowed={redownloadAllowed.has(project.clips?.[0]?.clip_id)}
              prewarmReady={serverLoaded}
            />
          ))}
          
          {/* QUICK "NEW PROJECT" CARD: Placed at the tail of completed cards (Only visible when not bulk selecting) */}
          {!selectMode ? (
            <NewProjectCard
              onClick={() => navigate('/repurpose')}
              label="New Repurpose"
              sub="Transform an existing clip"
              icon="transform"
            />
          ) : null}

        </div>
      ) : (
        /* STANDARD LONG-TO-SHORT BENTO GRID folders dashboard */
        <div className="bento-grid stagger">
          
          {longToShortProjects.map(project => (
            <BentoCard
              key={project.project_id}
              project={project}
              onOpen={() => {
                try { sessionStorage.setItem('rc_last_project', project.project_id) } catch { /* storage blocked */ }
                navigate(`/projects/${project.project_id}`)
              }}
              onDelete={setDeleteTarget}
              selectable={selectMode}
              selected={selectedProjectIds.has(project.project_id)}
              onSelect={toggleProjectSelection}
            />
          ))}
          
          {/* QUICK "NEW LONG-TO-SHORT" CARD PLACEHOLDER */}
          {!selectMode ? (
            <NewProjectCard
              onClick={() => navigate('/studio')}
              label="New Long-to-Short"
              sub="Upload or paste a long video"
              icon="movie"
            />
          ) : null}

        </div>
      )}


      {/* ── SECTION F: POPUP MODAL WRAPPERS ── */}
      <DeleteModal
        project={deleteTarget}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Bulk delete confirmation — same .modal-* primitives as DeleteModal */}
      {confirmBulkDelete && (
        <div className="modal-backdrop" onClick={() => setConfirmBulkDelete(false)}>
          <div className="modal-dialog" onClick={e => e.stopPropagation()}>
            <div className="modal-icon">
              <span className="material-symbols-outlined" style={{ fontSize: 32, color: 'var(--danger)' }}>delete_forever</span>
            </div>
            <h3 className="modal-title">Delete {selectedCount} project{selectedCount !== 1 ? 's' : ''}?</h3>
            <p className="modal-desc">
              This permanently removes the selected projects, their clips, and uploaded videos. This cannot be undone.
            </p>
            <div className="modal-actions">
              <button className="btn btn-glass btn-sm" type="button" onClick={() => setConfirmBulkDelete(false)}>Cancel</button>
              <button className="btn btn-danger btn-sm" type="button" onClick={deleteSelectedProjects}>
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span>
                Delete {selectedCount}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Redownload confirmation dialog — same .modal-* primitives as DeleteModal */}
      {redownloadConfirm && (
        <div className="modal-backdrop" onClick={() => setRedownloadConfirm(null)}>
          <div className="modal-dialog" onClick={e => e.stopPropagation()}>
            <div className="modal-icon">
              <span className="material-symbols-outlined" style={{ fontSize: 32, color: 'var(--teal)' }}>download</span>
            </div>
            <h3 className="modal-title">Already downloaded</h3>
            <p className="modal-desc">
              You've already downloaded this clip. Do you want to download it again?
            </p>
            <div className="modal-actions">
              <button className="btn btn-glass btn-sm" type="button" onClick={() => setRedownloadConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn btn-accent btn-sm"
                type="button"
                onClick={() => {
                  // Allow redownload for this clip, and start it now.
                  const { clipId, start } = redownloadConfirm
                  setRedownloadAllowed(prev => new Set([...prev, clipId]))
                  setRedownloadConfirm(null)
                  start?.()
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>download</span>
                Download again
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shimmer animation keyframes style wrapper */}
      <style>{`
        @keyframes proj-shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
      `}</style>
    </div>
  )
}

