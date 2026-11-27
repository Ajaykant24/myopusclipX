// ── ADVANCED TIMELINE VIDEO EDITOR: editor.jsx ──
// - Purpose: This is your high-impact video editor board.
// - Key Roles:
//   1. Provides an interactive 9:16 mobile mock preview canvas with active snapping alignment guidelines.
//   2. Supports drag-and-drop mouse movements to reposition foreground video layers, text hooks, logo watermarks, or subtitles.
//   3. Configures solid or blurred backgrounds, volume boosts beyond 100% via the browser's Web Audio API, and subtitle templates.
//   4. Package selections and fires standard export render calls.
// - Editing Tip: To change tab names, font options, or text styles in the editor sidebar, look under the constants and JSX returns below.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BLUR_MAX_SCALE, BLUR_MIN_SCALE, BLUR_SHAPES, BLUR_TEXT_VIDEO_GAP, blurPreviewStyle, blurStack, blurVideoBox, blurWidthScale } from './blurLayout'
import { blurShiftX, blurShiftY } from './blurShift'
import { snapCentre } from './snapGuides'
import { accountWatermarkStyle, accountWatermarkText, drawAccountWatermark, watermarkFrameAbove } from './accountWatermark'
import { cropTag, sourceCrop, sourceCropCoverStyle, sourceCropVideoStyle } from './sourceCrop'
import { followAspect, followGeometry, followLeft, followPayload, followSettings, followVideoStyle } from './followPeople'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, API_BASE, resolveUrl, scopedKey, saveDefaultLogo, saveDefaultWatermark, resolveLogoValue, loadDefaultLogo, shrinkLogoDataUrl, DEFAULT_LOGO_SENTINEL, SETTINGS_SYNCED_EVENT, setServerDefaultLogo, refreshDefaultLogoFromServer, fetchProjectLibrary, fetchFaceTrack, fetchActionTrack, fetchSpeakerSwitch, WATERMARK_ENABLED, PROGRESS_BAR_ENABLED, SOUND_EFFECTS_ENABLED, AUTOEDIT_PRESETS, fetchAutoEditStatus, loadAutoEditDefaults, campaignDeclinedNote, loadDefaultVariation, loadDefaultTextSize, loadDefaultRedWordsEnabled, loadDefaultKeyWordColor } from './lib/client'
import { editorSaveGuard } from './editorSaveGuard'
import { TIP_EMOJIS, TIP_EMOJI_FONT, TIP_EMOJI_SIZE, progressBarForExport } from './progressBar'
import { SOUND_EFFECTS, cleanSoundEffects, createSoundEffectsPlayer, soundLabel, soundTiming } from './soundEffects'
import {
  DEFAULT_OVERLAY_FONT,
  OVERLAY_FONTS,
  OVERLAY_FONT_FALLBACKS,
  overlayFont,
  overlayFontSpec,
  overlayRenderedSize,
  useOverlayFontReady,
} from './overlayFonts'
import { VARIATION_LEVELS, isVariationLevel } from './editPresets'
import CaptionPicker from './CaptionPicker'
import CaptionLive from './CaptionLive'
import { captionKitFromEdits, captionKitPayload, captionTemplateById, normalizeCaptionKit } from './captionKit'
import { TWITCH_BOTTOM_TEXT_MARGIN, boxPaint, bottomTextPlacement, formatHasBottomText, isAutoClip, clipFormat, clipperTextDefaults, formatById, isDuoFormat, isRedditFormat, isSpeakerFormat, isTwitchFormat, redditTextPaint, textBlockWidth, withClipperFormat } from './formats'
import { SPLIT_VIDEO_TRANSFORM, ZOOM_MAX as SPLIT_ZOOM_MAX, ZOOM_MIN as SPLIT_ZOOM_MIN, sanitizeSplitChoice, splitSettings, splitStage, splitTextY } from './splitLayout'
import { FOLLOW_SPEEDS, SPEAKER_VIDEO_TRANSFORM, sanitizeSpeakerChoice, speakerFitStage, speakerSettings, speakerStage, speakerTextY, talkKeyframes } from './speakerLayout'
import CamAreaPicker from './CamAreaPicker'
import { dragDuoPanel, panelRects as duoPanelRects } from './camAreaMath'
import { CANVASES, DEFAULT_CANVAS, normalize as canvasNormalize, stage as canvasStage } from './canvas'
import { TWITCH_TEXT_SIZE, TWITCH_VIDEO_TRANSFORM, SPLIT_MAX as TWITCH_SPLIT_MAX, SPLIT_MIN as TWITCH_SPLIT_MIN, VARIANTS as TWITCH_VARIANTS, VARIANT_INFO as TWITCH_VARIANT_INFO, camBoxForSize, defaultVariant as defaultTwitchVariant, gameTrackFromEngine, isPipVariant, sanitizeTwitch, twitchStage, twitchTextY } from './twitchLayout'
import { drawFloatingText, floatingSizeFactor, floatingVisibleWidth, layoutFloatingText, useFloatingFontReady } from './floatingText'
import { alignOf, anchorFromBlockLeft, blockLeftFromAnchor, clampBlockLeft, textTopAboveVideo, validTextPos, visibleRect } from './textPlacement'
import { KEY_WORD_COLORS, capitalizeKeyWords, drawHighlightedLine, isKeyWordColorId, keyWordHex, keyWordStroke, wordKey, effectiveRedWords, highlightSet, lineSegments, needsRedWordPick } from './highlightWords'

// ── CANVAS STAGE SIZE METRICS ──
const STAGE_W = 405
const STAGE_H = 720
const EXPORT_H = 1920
const EXPORT_SCALE = EXPORT_H / STAGE_H

// Matches DEFAULT_EXPORT_VOLUME in the backend. A clip that has never been edited
// starts at the same 111% the server applies to a plain card download, so the
// slider agrees with what actually renders instead of reading 100% and lying.
const DEFAULT_EXPORT_VOLUME = 1.11

// Key words highlighted in the subtitles and the progress bar: yellow unless changed. Must match
// the defaults in backend/repurpose_v2_router.js initialEditorPayload.
const DEFAULT_HIGHLIGHT_COLOR = '#FFD400'
const HIGHLIGHT_COLORS = ['#FFD400', '#39E75F', '#FF3B30', '#FF7A1A', '#4FC3F7', '#FFFFFF']
// Progress bar thickness in stage px. Must match PROGRESS_BAR_STAGE_PX in backend/main.js.
const PROGRESS_BAR_HEIGHT = 5

// Rounded canvas corners, so clips don't butt up against each other in the
// Instagram grid. Radius is a fraction of the stage width and gets multiplied by
// the same scale as everything else here, so the on-screen preview and the
// 1080-wide export round by the same visual amount.
const CORNER_RADIUS_RATIO = 0.04


// The exact colours main.js paints the export canvas with — they must match to
// the byte or the wedges below show as a seam. Keep in sync with main.js.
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

// Rounds the corners of the VIDEO's rectangle, not the whole canvas. Rounding the
// canvas is invisible: unless a clip is exactly 9:16 those corners are already
// background. Painted into the overlay PNG ffmpeg already composites, so it costs
// no extra encode. arcTo rather than roundRect for older mobile Safari.
// `bleed` widens the outer edge without moving the rounded edge, covering the
// pixel or two between the browser's float rectangle and the truncated, even one
// ffmpeg places the video at — that gap is what leaves the original square corner
// showing past the curve.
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
const EXACT_CROP_RATIO = 'Exact'
const DEFAULT_OUTPUT_RATIO = EXACT_CROP_RATIO
const PREVIEW_VERTICAL_SHIFT = 50
const DEFAULT_WORDS_PER_LINE = 4
const TEXT_VIDEO_GAP = 24
// Gap between the video and the bottom text (caption 2) under it. Must match CAPTION2_VIDEO_GAP in Projects.jsx.
const SUBTITLE_VIDEO_GAP = 18
const EXACT_CROP_VERTICAL_SHIFT = 45
// Left/right margin the video box keeps inside the stage — the framed-card look.
// MUST match Projects.jsx.
const VIDEO_SIDE_MARGIN_RATIO = 0.10
// Logos start at 140% of the base size (one-third of the video's width). Must match Projects.jsx
// and postLayout.js.
const DEFAULT_LOGO_SCALE = 1.4
// A saved logo size counts only when the clipper chose it with the logo slider (logoScaleSet).
// Clips saved before carry the old default (2, then 1.7) and get today's default instead.
// The text on screen may use the video's full width. Clips saved with the old 96% default (or
// anything above it) get 100%; a narrower width the clipper chose is kept. Must match Projects.jsx.
const savedTextWidthPercent = payload => {
  const saved = Number(payload?.textWidthPercent)
  return Number.isFinite(saved) && saved >= 55 && saved < 96 ? saved : 100
}
// A Clipper clip starts at 17 (Twitch 22) until the clipper picks a size (R140, formats.js clipperTextDefaults).
const savedFontSize = (payload, clip) => (payload?.fontSizeSet && Number(payload.fontSize) > 0 ? Number(payload.fontSize) : (clipperTextDefaults(clip, payload?.format)?.size ?? (payload?.format === 'twitch' ? TWITCH_TEXT_SIZE : loadDefaultTextSize())))
// The bottom text has its own size, set the same way: Profile's text size unless one was chosen
// for this clip (the editor's Caption 2 Size slider, or the Create page's, caption2FontSizeSet).
// The bottom text has the top text's size until the clipper picks its own (a Clipper clip: 17, Twitch 22, like its top text).
const savedCaption2FontSize = (payload, clip) => (payload?.caption2FontSizeSet && Number(payload.caption2FontSize) > 0 ? Number(payload.caption2FontSize) : (clipperTextDefaults(clip, payload?.format)?.size ?? loadDefaultTextSize()))
// The bottom text is left-aligned by default, like the text on screen. A saved centre (the old
// default, saved by every clip the editor opened) counts only when chosen (caption2AlignSet).
// Must match Projects.jsx.
const savedCaption2Align = payload => {
  const saved = payload?.caption2Align
  if (payload?.caption2AlignSet && ['left', 'center', 'right'].includes(saved)) return saved
  return saved === 'right' ? 'right' : 'left'
}
const savedLogoScale = payload => (payload?.logoScaleSet ? (payload.logoScale ?? DEFAULT_LOGO_SCALE) : DEFAULT_LOGO_SCALE)
// DEFAULT_LOGO_KEY (the storage key for the logo saved as the default for every new
// clip) is shared from lib/client.js so it matches the Create page's pre-seeded
// DEFAULT_LOGO_SENTINEL value exactly.
const MAX_DEFAULT_LOGO_BYTES = 2 * 1024 * 1024
// Space between the logo's visible bottom edge and the top of the overlay text block.
const LOGO_TEXT_GAP = 33
// Smallest gap kept between the hook text and the top of the canvas, so an
// unusually tall clip can never push the text off the top edge.
const TEXT_EDGE_PADDING = 12

// ── Presets Lists Database ──
const RATIOS = [
  { label: '3:2', w: 3, h: 2 },
  { label: '9:16', w: 9, h: 16 },
  { label: '2:3', w: 2, h: 3 },
  { label: '3:4', w: 3, h: 4 },
  { label: '16:9', w: 16, h: 9 },
  { label: '1:1', w: 1, h: 1 },
  { label: '4:5', w: 4, h: 5 },
  { label: '4:3', w: 4, h: 3 },
  { label: '21:9', w: 21, h: 9 },
]

const BG_OPTIONS = [
  { id: 'black', label: 'Black' },
  { id: 'white', label: 'White' },
  { id: 'blur', label: 'Blur Video' },
  { id: 'custom', label: 'Custom' },
]

const TABS = [
  { id: 'overlay', label: 'Overlay', icon: 'title' },
  { id: 'subtitles', label: 'Subtitles', icon: 'subtitles' },
  { id: 'autoedit', label: 'Auto-Edit', icon: 'music_note' },
  { id: 'sounds', label: 'Sounds', icon: 'music_note' },
  { id: 'progress', label: 'Progress bar', icon: 'linear_scale' },
  { id: 'canvas', label: 'Ratio', icon: 'aspect_ratio' },
  { id: 'background', label: 'Background', icon: 'wallpaper' },
  { id: 'igcaption', label: 'Caption', icon: 'tag' },
  { id: 'logo', label: 'Logo', icon: 'branding_watermark' },
  { id: 'brandmark', label: 'Watermark', icon: 'copyright' },
  { id: 'caption2', label: 'Caption 2', icon: 'short_text' },
  // The Watermark, Progress bar and Sounds tabs only while their feature is on (lib/client.js).
].filter(item => (WATERMARK_ENABLED || item.id !== 'brandmark') && (PROGRESS_BAR_ENABLED || item.id !== 'progress') && (SOUND_EFFECTS_ENABLED || item.id !== 'sounds'))

// ── SAVED DEFAULT WATERMARK/BRAND NAME ──
// Same localStorage key/schema as Repurpose.jsx's Create-page input, so a default
// saved on either surface (hold the save button ~½ second) shows up on the other.
const DEFAULT_WATERMARK_KEY = 'rc_default_watermark'
const DEFAULT_CAPTION2_KEY = 'rc_default_caption2'
const WATERMARK_COLORS = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6']
const CAPTION2_COLORS = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6']

function loadDefaultWatermark() {
  const fallback = { text: '', color: '#ffffff', scale: 1 }
  try {
    const raw = localStorage.getItem(scopedKey(DEFAULT_WATERMARK_KEY))
    if (!raw) return fallback
    // Backward-compat: earlier versions stored the watermark text as a plain string.
    if (!raw.trim().startsWith('{')) return { ...fallback, text: raw }
    const parsed = JSON.parse(raw)
    return {
      text: String(parsed.text || ''),
      color: /^#[0-9a-fA-F]{6}$/.test(parsed.color || '') ? parsed.color : '#ffffff',
      scale: Math.max(0.7, Math.min(1.6, Number(parsed.scale) || 1)),
    }
  } catch {
    return fallback
  }
}

function loadDefaultCaption2() {
  // The saved look for the bottom text (never its words). Its size counts only when one was chosen.
  const fallback = { align: 'left', alignSet: false, color: '#ffffff', fontSize: loadDefaultTextSize(), fontSizeSet: false, style: 'plain' }
  try {
    const raw = localStorage.getItem(scopedKey(DEFAULT_CAPTION2_KEY))
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return {
      // Left by default, like the text on screen. A saved centre counts only when it was chosen
      // (alignSet); left and right were never a default, so they always count.
      align: (parsed.alignSet && ['left', 'center', 'right'].includes(parsed.align)) || ['left', 'right'].includes(parsed.align) ? parsed.align : 'left',
      alignSet: Boolean(parsed.alignSet),
      color: /^#[0-9a-fA-F]{6}$/.test(parsed.color || '') ? parsed.color : '#ffffff',
      fontSize: parsed.fontSizeSet && Number(parsed.fontSize) > 0 ? Math.max(14, Math.min(40, Number(parsed.fontSize))) : loadDefaultTextSize(),
      fontSizeSet: Boolean(parsed.fontSizeSet && Number(parsed.fontSize) > 0),
      style: ['plain', 'box'].includes(parsed.style) ? parsed.style : 'plain',
    }
  } catch {
    return fallback
  }
}

const BACKGROUND_COLORS = [
  { label: 'Black', value: '#0f1116' },
  { label: 'White', value: '#ffffff' },
  { label: 'Midnight', value: '#111827' },
  { label: 'Charcoal', value: '#22252c' },
  { label: 'Graphite', value: '#3b3f46' },
  { label: 'Lime', value: '#a0d83e' },
  { label: 'Aqua', value: '#5ce1e6' },
  { label: 'Orange', value: '#ff9700' },
  { label: 'Red', value: '#ff3b30' },
  { label: 'Blue', value: '#2f80ed' },
]

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function isDarkHexColor(value) {
  // Evaluates if custom hex background colors are dark, to automatically adjust overlay contrast.
  const hex = String(value || '').replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return false
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  return ((r * 299 + g * 587 + b * 114) / 1000) < 90
}

// True when a hex color is light enough that overlay text should be dark for contrast.
function isLightHexColor(value) {
  const hex = String(value || '').replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return false
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6
}

// Fractions (0..1) of the image that hold visible pixels. Falls back to the whole image if
// the pixels can't be read (tainted canvas) or the image is fully transparent.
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
        // Mostly-opaque pixels only: a faint glow or anti-aliased fringe is not the logo's edge.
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

function makeOverlayImage({ lines, textBox, fontSize, color, align, style, shadow, highlightWords = [], highlightColor, floating = null, caption2Lines, caption2Floating = null, caption2Box, caption2FontSize, caption2Color, caption2Align, caption2Style, caption2Shadow, logoImg, logoLeft, logoTop, logoWidth, logoHeight, watermarkText, videoFrameBottom, watermarkColor, watermarkFontSize, accountWatermark = null, cornerFill = '', fontKey = DEFAULT_OVERLAY_FONT, canvasId = DEFAULT_CANVAS }) {
  // The output size (canvas.js): 1080x1920 unless the clip asked for another.
  const { scale: EXPORT_SCALE, exportH: EXPORT_H, h: STAGE_H } = canvasStage(canvasId)
  // Generates transparent watermark PNG overlays inside browser canvas, matching editorial designs on screen.
  const brandText = String(watermarkText || '').trim()
  // cornerFill counts as content: a clip with nothing overlaid on it still needs
  // its corners rounded, and returning early would silently leave those square.
  if (!lines?.length && !floating?.layout?.lines?.length && !caption2Lines?.length && !caption2Floating?.layout?.lines?.length && !logoImg && !brandText && !cornerFill && !accountWatermark?.text) return ''

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(STAGE_W * EXPORT_SCALE)
  canvas.height = EXPORT_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  // Enable high-quality text rendering for sharp output
  // Smoothing ON: with it off the logo was resized nearest-neighbour, which turns its edges jagged.
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.textRendering = 'geometricPrecision'

  // 1. Logo Watermark rendering layer
  if (logoImg) {
    try {
      // logoWidth/logoHeight already match the logo's own aspect ratio (computed in the
      // component from its natural dimensions), so drawing straight into that box never
      // stretches or letterboxes it — it's the same box the live preview renders.
      const exportLogoLeft = logoLeft * EXPORT_SCALE
      const exportLogoTop = logoTop * EXPORT_SCALE
      const exportLogoWidth = logoWidth * EXPORT_SCALE
      const exportLogoHeight = logoHeight * EXPORT_SCALE
      ctx.drawImage(logoImg, exportLogoLeft, exportLogoTop, exportLogoWidth, exportLogoHeight)
    } catch (err) {
      console.warn("Failed to draw logo on export canvas:", err)
    }
  }

  // 2. Custom text hook overlay rendering layer
  const exportFontSize = fontSize * EXPORT_SCALE
  ctx.font = overlayFontSpec(fontKey, exportFontSize)
  ctx.textBaseline = 'top'
  ctx.textAlign = align
  ctx.fillStyle = color

  if (shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
    ctx.shadowBlur = 8 * EXPORT_SCALE
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 2 * EXPORT_SCALE
  }

  const lineHeight = exportFontSize * 1.25
  const gap = Math.round(exportFontSize * 0.18)
  const redWords = highlightSet(highlightWords)
  const exportBox = {
    x: textBox.x * EXPORT_SCALE,
    y: textBox.y * EXPORT_SCALE,
    w: textBox.w * EXPORT_SCALE,
  }
  const x =
    align === 'left'
      ? exportBox.x
      : align === 'right'
        ? exportBox.x + exportBox.w
        : exportBox.x + exportBox.w / 2

  lines.forEach((line, index) => {
    const y = exportBox.y + index * (lineHeight + gap)
    // Box style wraps title text inside a solid semi-transparent rectangle
    if (style === 'box') {
      const metrics = ctx.measureText(line)
      const boxPaddingX = 10 * EXPORT_SCALE
      const boxPaddingY = 5 * EXPORT_SCALE
      const boxW = metrics.width + boxPaddingX * 2
      const boxH = lineHeight + boxPaddingY * 2
      const boxX = align === 'left' ? x - boxPaddingX : align === 'right' ? x - boxW + boxPaddingX : x - boxW / 2
      ctx.save()
      ctx.shadowColor = 'transparent'
      ctx.fillStyle = 'rgba(10, 15, 25, 0.76)'
      ctx.fillRect(boxX, y - boxPaddingY, boxW, boxH)
      ctx.restore()
      ctx.fillStyle = color
    }
    // Its red key words in red (highlightWords.js); without any, a plain fillText as before.
    drawHighlightedLine(ctx, line, x, y, align, color, redWords, highlightColor, exportFontSize)
  })

  // 2.1 The Floating text style (floatingText.js): its own layout, centred on the text box. The
  // editor's stage draws the same layout with the same function, so preview = export.
  if (floating?.layout?.lines?.length) {
    drawFloatingText(ctx, floating.layout, (textBox.x + textBox.w / 2) * EXPORT_SCALE, textBox.y * EXPORT_SCALE, 1, highlightColor, floating.options)
  }

  // 2.4 The second text as a Box (floatingText.js, the same drawing as the top text).
  if (caption2Floating?.layout?.lines?.length) {
    drawFloatingText(ctx, caption2Floating.layout, (caption2Box.x + caption2Box.w / 2) * EXPORT_SCALE, caption2Box.y * EXPORT_SCALE, 1, highlightColor, caption2Floating.options)
  }

  // 2.5 Second text overlay (caption2) rendering layer
  if (caption2Lines?.length) {
    ctx.save()
    const exportCaption2FontSize = caption2FontSize * EXPORT_SCALE
    ctx.font = overlayFontSpec(fontKey, exportCaption2FontSize)
    ctx.textBaseline = 'top'
    ctx.textAlign = caption2Align
    ctx.fillStyle = caption2Color

    if (caption2Shadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
      ctx.shadowBlur = 8 * EXPORT_SCALE
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 2 * EXPORT_SCALE
    }

    const caption2LineHeight = exportCaption2FontSize * 1.25
    const caption2Gap = Math.round(exportCaption2FontSize * 0.18)
    const exportCaption2Box = {
      x: caption2Box.x * EXPORT_SCALE,
      y: caption2Box.y * EXPORT_SCALE,
      w: caption2Box.w * EXPORT_SCALE,
    }
    const caption2X =
      caption2Align === 'left'
        ? exportCaption2Box.x
        : caption2Align === 'right'
          ? exportCaption2Box.x + exportCaption2Box.w
          : exportCaption2Box.x + exportCaption2Box.w / 2

    caption2Lines.forEach((line, index) => {
      const y = exportCaption2Box.y + index * (caption2LineHeight + caption2Gap)
      // Box style wraps caption2 text inside a solid semi-transparent rectangle
      if (caption2Style === 'box') {
        const metrics = ctx.measureText(line)
        const boxPaddingX = 10 * EXPORT_SCALE
        const boxPaddingY = 5 * EXPORT_SCALE
        const boxW = metrics.width + boxPaddingX * 2
        const boxH = caption2LineHeight + boxPaddingY * 2
        const boxX = caption2Align === 'left' ? caption2X - boxPaddingX : caption2Align === 'right' ? caption2X - boxW + boxPaddingX : caption2X - boxW / 2
        ctx.save()
        ctx.shadowColor = 'transparent'
        ctx.fillStyle = 'rgba(10, 15, 25, 0.76)'
        ctx.fillRect(boxX, y - boxPaddingY, boxW, boxH)
        ctx.restore()
        ctx.fillStyle = caption2Color
      }
      ctx.fillText(line, caption2X, y)
    })
    ctx.restore()
  }

  // 3. Bottom-center brand/name watermark — small, fixed position, independent of
  // the hook text box above (so the two never collide regardless of where the
  // hook text has been dragged).
  if (brandText) {
    ctx.save()
    const fillColor = watermarkColor || '#ffffff'
    const wmFontSize = (watermarkFontSize || 20) * EXPORT_SCALE
    ctx.font = overlayFontSpec(fontKey, wmFontSize)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    // Flat fill, no stroke, no shadow — same plain style as the hook/caption overlay
    // text above. A stroke fused letters into a blob at these sizes, and a shadow
    // (especially blurred) reads as a second ghosted copy of the text behind it.
    const bottomMargin = 22 * EXPORT_SCALE
    // Anchor to the actual cropped video frame's bottom edge (not the fixed
    // canvas edge) — with letterbox backgrounds the video doesn't fill the
    // whole canvas, so anchoring to the canvas edge would put the watermark
    // in the background bar instead of on the video.
    const frameBottomExport = (videoFrameBottom ?? STAGE_H) * EXPORT_SCALE
    const y = Math.min(canvas.height, frameBottomExport) - bottomMargin
    ctx.fillStyle = fillColor
    ctx.fillText(brandText, canvas.width / 2, y)
    ctx.restore()
  }

  // Last, so the corners clip any text, caption, logo or watermark that runs
  // into one.
  // The background canvas only. The video keeps its square corners.
  // The account name, faint, near the bottom of the visible video (accountWatermark.js); the frame
  // is in stage px.
  if (accountWatermark?.text && accountWatermark.frame) {
    const frame = accountWatermark.frame
    drawAccountWatermark(ctx, accountWatermark.text, {
      x: frame.x * EXPORT_SCALE, y: frame.y * EXPORT_SCALE, w: frame.w * EXPORT_SCALE, h: frame.h * EXPORT_SCALE,
    }, overlayFont(fontKey).stack)
  }
  if (cornerFill) {
    // No text shadow on the corners (the card's corners have none either).
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 0
    paintRoundedCorners(canvas.getContext('2d'), { x: 0, y: 0, w: canvas.width, h: canvas.height },
      Math.round(canvas.width * CORNER_RADIUS_RATIO), cornerFill)
  }

  return canvas.toDataURL('image/png')
}

function assetUrl(path) {
  return resolveUrl(path)
}

function readStoredJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function getClipIdValue(item) {
  return item?.clip_id || item?.id || null
}

function normalizeRatio(value) {
  const raw = String(value || '').trim()
  if (raw.toLowerCase() === 'original' || raw.toLowerCase() === 'exact') return EXACT_CROP_RATIO
  return RATIOS.some(item => item.label === raw) ? raw : ''
}

function inferClipRatio(clip, routeState = {}) {
  const candidates = [
    routeState.cropRatio,
    routeState.crop_ratio,
    routeState.outputRatio,
    routeState.output_ratio,
    // The field editorPayloadData actually saves a ratio change under —
    // checked before the generation-time fields below so a saved edit wins
    // over the original, stale value instead of being shadowed by it.
    clip?.editor_payload?.ratio,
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

  return DEFAULT_OUTPUT_RATIO
}

function getExactCropRatio(clip) {
  const width = Number(clip?.canvas_w || clip?.crop_w || clip?.source_w || 0)
  const height = Number(clip?.canvas_h || clip?.crop_h || clip?.source_h || 0)
  if (width > 0 && height > 0) return { w: width, h: height }
  return { w: 3, h: 2 }
}

// Per-clip local cache of editor edits. Lets edits survive export -> back to
// Projects -> reopen on the SAME device even before the backend (which stores
// editor_payload on the clip) is rebuilt. Server editor_payload always wins.
function editsCacheKey(clipId) {
  return `rc_edits_${clipId}`
}

function loadCachedEdits(clipId) {
  if (!clipId || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(editsCacheKey(clipId))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveCachedEdits(clipId, payload) {
  if (!clipId || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(editsCacheKey(clipId), JSON.stringify(payload))
  } catch { /* storage full/unavailable */ }
}

// Stamps a monotonically-increasing marker onto every editor_payload this
// client writes (save-draft, export-time save, and the matching local cache)
// so Projects.jsx can tell a fresher local cache apart from a stale-but-present
// backend value (e.g. one left over from a save that silently failed
// server-side). Payloads from before this existed simply lack the field, so
// any comparison that finds it missing on either side falls back to the old
// backend-preferred behavior — nothing regresses.
function withEditVersion(payload) {
  return { ...payload, editedAt: Date.now() }
}

// What autosave compares to decide whether anything changed. Leaves out
// `layout`: it's derived from the real settings and shifts on its own as the
// editor opens (fonts and the logo image load), which used to trigger a save
// of the just-opened state with a fresh stamp — no user edit involved.
function autosaveSnapshot(payload) {
  const { layout, ...settings } = payload || {}
  return JSON.stringify(settings)
}

// Opens the newest copy of the clip's edits: the clip's own editor_payload (from
// the server, or route state that browser history may have kept from before the
// last edit) or this device's cache, whichever was saved later. A missing stamp
// counts as oldest. Before, the cache was only used when the clip had no payload
// at all, so Back/Refresh reopened the old edit and autosave wrote it back.
function withCachedEdits(clip) {
  if (!clip) return clip
  const cached = loadCachedEdits(getClipIdValue(clip))
  if (!cached) return clip
  const own = clip.editor_payload
  if (!own || (Number(cached.editedAt) || 0) > (Number(own.editedAt) || 0)) {
    return { ...clip, editor_payload: withClipperFormat(cached, clip) }
  }
  return clip
}

// routeState is what Projects (and the in-editor clip switcher) hand over on
// navigation. It takes priority over storage: the storage copy exists only so a
// reload or a deep link still works, and on devices where writing it fails —
// a full quota, private browsing, an iOS home-screen web app with an evicted
// bucket — it is simply absent and the editor still opens.
//
// serverClip is a clip fetched fresh from the backend (see the component's
// fallback-fetch effect below), used when neither route state nor storage had
// a match for targetClipId. Without it, a direct/bookmarked URL, a different
// device, or cleared storage either dead-ended on "No clip selected" or —
// worse — silently opened whatever clip a stale local cache happened to hold
// instead of the one the URL actually asked for. It only applies when its own
// id matches targetClipId, so it can't itself become a source of opening the
// wrong clip.
function buildEditorState(targetClipId, routeState = {}, serverClip = null) {
  const storedClip = routeState.clip || readStoredJson('editClip')
  const routeClipList = Array.isArray(routeState.clipList) ? routeState.clipList : null
  const storedClipList = routeClipList || readStoredJson('editClipList', [])
  const legacyData = readStoredJson('memeclips-data', {})
  const legacyClips = Array.isArray(legacyData?.clips) ? legacyData.clips : []
  const clipList = (Array.isArray(storedClipList) && storedClipList.length ? storedClipList : legacyClips).filter(Boolean)

  let clip = null
  if (targetClipId) {
    clip = clipList.find(item => getClipIdValue(item) === targetClipId) || null
  }
  if (!clip && targetClipId && serverClip && getClipIdValue(serverClip) === targetClipId) clip = serverClip
  if (!clip && storedClip) clip = storedClip
  if (!clip && clipList.length) clip = clipList[0]

  clip = withCachedEdits(clip)

  const clipId = getClipIdValue(clip)
  const clipIndex = clipId ? clipList.findIndex(item => getClipIdValue(item) === clipId) : -1
  return { clip, clipList, clipIndex }
}

function formatTime(seconds) {
  // Converts raw timestamp seconds (e.g. 74.2) into human-friendly playback time strings (e.g. "1:14")
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = String(Math.floor(seconds) % 60).padStart(2, '0')
  return `${m}:${s}`
}

// A sound effect's time with tenths, e.g. "0:03.4".
function formatSfxTime(seconds) {
  const value = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const m = Math.floor(value / 60)
  const s = (value - m * 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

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

function wrapText(value, maxWidth = 260, fontSize = 19, fontKey = DEFAULT_OVERLAY_FONT) {
  const text = cleanOverlayText(value)
  const words = text.split(' ').filter(Boolean)
  if (!words.length) return []

  const ctx = getOverlayMeasureContext()
  const safeMaxWidth = Math.max(80, Number(maxWidth) || 260)
  const safeFontSize = clamp(Number(fontSize) || 19, 14, 64)
  // Measured in the SELECTED font — wrapping depends on these widths.
  const font = overlayFontSpec(fontKey, safeFontSize)

  if (ctx) {
    ctx.font = font
  }

  const measure = line => {
    if (ctx) return ctx.measureText(line).width
    return line.length * safeFontSize * 0.52
  }

  const lines = []
  let line = ''

  words.forEach(word => {
    const testLine = line ? `${line} ${word}` : word

    // Width-only logic: keep adding words until the rendered line reaches cropped-video text width.
    // Font size can change freely; wrapping always follows the real measured pixel width.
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

function getPreviewBox(label, clip, stageH = STAGE_H) {
  const makeBox = (sourceRatio, verticalShift = PREVIEW_VERTICAL_SHIFT) => {
    let w = STAGE_W * (1 - VIDEO_SIDE_MARGIN_RATIO * 2)
    let h = w * (sourceRatio.h / sourceRatio.w)
    // Insurance for an unusually tall source: height binds and the video centres
    // horizontally rather than being cut off at the bottom.
    if (h > stageH) {
      h = stageH
      w = h * (sourceRatio.w / sourceRatio.h)
    }
    return {
      l: (STAGE_W - w) / 2,
      // Keep the nudge only where there is slack, and never past either edge.
      t: Math.max(0, Math.min(stageH - h, (stageH - h) / 2 + verticalShift)),
      w,
      h,
    }
  }

  if (label === EXACT_CROP_RATIO) {
    return makeBox(getExactCropRatio(clip), EXACT_CROP_VERTICAL_SHIFT)
  }

  const ratio = RATIOS.find(item => item.label === label) || RATIOS[0]
  return makeBox(ratio)
}

// The Floating text block on the stage: drawn by the same function and layout as the export
// (floatingText.js), at export resolution, so the preview is the download. A margin around the block
// leaves room for the outline.
const FLOATING_CANVAS_PAD = 16 // export px
function FloatingTextCanvas({ layout, width, height, highlightColor, options, scale = EXPORT_SCALE }) {
  const ref = useRef(null)
  const canvasW = Math.round(width * scale) + FLOATING_CANVAS_PAD * 2
  const canvasH = Math.round(height * scale) + FLOATING_CANVAS_PAD * 2
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawFloatingText(ctx, layout, canvasW / 2, FLOATING_CANVAS_PAD, 1, highlightColor, options)
  }, [layout, canvasW, canvasH, highlightColor, options])
  return (
    <canvas
      ref={ref}
      width={canvasW}
      height={canvasH}
      style={{
        position: 'absolute',
        left: -FLOATING_CANVAS_PAD / scale,
        top: -FLOATING_CANVAS_PAD / scale,
        width: canvasW / scale,
        height: canvasH / scale,
        pointerEvents: 'none',
      }}
    />
  )
}

// Shared palette + in-app color picker (circles + hex). Replaces native
// <input type="color"> so the phone's OS color dialog never opens.
// Quick choices for the Box colour (R140); the hex field takes any colour.
const BOX_SWATCHES = ['#ffffff', '#000000', '#ffd60a', '#ff5a3d', '#2f80ed', '#a0d83e', '#ff3b30', '#111827']
const SWATCH_COLORS = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6', '#2f80ed', '#ff3b30', '#ff9700', '#111827']

function ColorSwatchRow({ value, onChange, colors = SWATCH_COLORS }) {
  const current = String(value || '').toLowerCase()
  return (
    <div className="swatch-row">
      {colors.map(c => (
        <button
          key={c}
          type="button"
          aria-label={c}
          title={c}
          onClick={() => onChange(c)}
          className={`swatch${current === c.toLowerCase() ? ' active' : ''}`}
          style={{ background: c }}
        />
      ))}
      <label className="swatch-hex">
        <span className="swatch-hex-dot" style={{ background: value }} />
        <input
          type="text"
          value={value}
          maxLength={7}
          onChange={e => { if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) onChange(e.target.value) }}
        />
      </label>
    </div>
  )
}

function AlignButton({ active, icon, onClick }) {
  return (
    <button type="button" className={`btn btn-sm ${active ? 'btn-solid-white' : 'btn-glass'}`} onClick={onClick}>
      <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
        {icon}
      </span>
    </button>
  )
}

export default function Editor() {
  const navigate = useNavigate()
  const { clipId } = useParams()
  const location = useLocation()
  // Declared up here because the editorState initialiser below reads it — the
  // clip now arrives through route state, with storage only as a fallback.
  const routeState = useMemo(() => location.state || {}, [location.state])

  // ── HOOKED DOCUMENT REFERENCE POINTERS ──
  const videoRef = useRef(null)         // Active foreground video HTML player
  const camVideoRef = useRef(null)      // Twitch format: the facecam panel's own player (muted, follows the main video)
  const camBoxRef = useRef(null)        // ...and the box holding it (the cover-scaled picture shifted inside the panel; the Podcast split moves it with the person)
  const bgVideoRef = useRef(null)       // Background video player (plays blurred underneath)
  const logoInputRef = useRef(null)     // Invisible logo image upload click trigger
  const stageRef = useRef(null)         // Absolute stage container div
  const sheetDragRef = useRef(null)     // Mobile settings sheet drag tracker

  // Drag coordinates references
  const videoDragRef = useRef(null)
  const textDragRef = useRef(null)

  // ── EDITOR CONTROLS STATES ──
  // A clip fetched fresh from the server when route state and storage don't
  // have a match for the URL's clipId — see buildEditorState above and the
  // fallback-fetch effect below.
  const [serverClip, setServerClip] = useState(null)
  const [clipFetchStatus, setClipFetchStatus] = useState('idle') // 'idle' | 'loading' | 'not_found'
  const [editorState, setEditorState] = useState(() => buildEditorState(clipId, routeState))
  const clip = editorState.clip
  // Touch / narrow screens draw the blurred background from the clip's thumbnail instead of a second live
  // video (much less decoding and blur work); '' = use the video (desktop, or no thumbnail).
  const lightBlurThumb = useMemo(() => {
    const phone = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768)
    return phone && clip?.thumb_url ? resolveUrl(clip.thumb_url) : ''
  }, [clip?.thumb_url])
  const clipList = editorState.clipList
  const clipIndex = editorState.clipIndex
  const prevClip = clipIndex > 0 ? clipList[clipIndex - 1] : null
  const nextClip = clipIndex >= 0 && clipIndex < clipList.length - 1 ? clipList[clipIndex + 1] : null

  // Fallback fetch: if neither route state nor localStorage gave us the clip
  // the URL actually asked for, ask the server instead of dead-ending on "No
  // clip selected" or silently opening whatever a stale local cache held. This
  // is what makes a direct/bookmarked editor URL, a different device, or
  // cleared storage resume the right clip — the data is already reachable
  // (Projects.jsx proves it every time it loads), the editor just never asked.
  useEffect(() => {
    if (!clipId) { setClipFetchStatus('idle'); return }
    if (getClipIdValue(clip) === clipId) { setClipFetchStatus('idle'); return }
    let cancelled = false
    setClipFetchStatus('loading')
    fetchProjectLibrary()
      .then(data => {
        if (cancelled) return
        setServerDefaultLogo(data.default_logo)
        const projects = data.projects
        let found = null
        for (const project of projects) {
          for (const candidate of project.clips || []) {
            if (getClipIdValue(candidate) === clipId) { found = candidate; break }
          }
          if (found) break
        }
        if (found) {
          setServerClip(found)
          setClipFetchStatus('idle')
        } else {
          setClipFetchStatus('not_found')
        }
      })
      .catch(() => { if (!cancelled) setClipFetchStatus('not_found') })
    return () => { cancelled = true }
  }, [clipId, clip])

  // SAVED EDITS: when a clip was edited before, the backend stores every setting in
  // clip.editor_payload. Each state below restores from it (falling back to defaults),
  // so reopening a project shows the exact edited version instead of the raw generation.
  const ep = clip?.editor_payload || {}

  const [tab, setTab] = useState('overlay') // Currently active customizer sidebar tab
  const [mobileSheet, setMobileSheet] = useState('mid')
  // Mobile bottom-sheet: which tool panel is open (null = closed, showing just the
  // big preview + bottom toolbar, like the CapCut/Captions reference).
  const [panelOpen, setPanelOpen] = useState(false)
  const openTool = useCallback(id => { setTab(id); setPanelOpen(true) }, [])
  const [ratio, setRatio] = useState(() => inferClipRatio(clip, routeState))
  // The clip's format (formats.js): stamped on first open, so changing the background later never changes the layout.
  const [format, setFormat] = useState(() => clipFormat(ep, clip))
  // R150: the output size (canvas.js). every format but Meme takes any size (R160); the stage keeps its 405 px width and takes the canvas's height.
  // Auto framing: the clip's layout comes from its first face track; autoChoice is the clipper's own override (saved as autoFormat).
  const autoClip = isAutoClip(clip)
  const [autoChoice, setAutoChoice] = useState(() => (ep.autoFormat === 'speaker' || ep.autoFormat === 'split2' ? ep.autoFormat : null))
  const [canvasId, setCanvasId] = useState(() => canvasNormalize(ep.canvas ?? clip?.canvas))
  const canvasEff = canvasId       // R160: Twitch and the Podcast split take any output size now
  const { h: STAGE_H, scale: EXPORT_SCALE, exportH: EXPORT_H, exportW: EXPORT_W } = canvasStage(canvasEff)   // shadow the 9:16 defaults for everything below
  const canvasAspect = EXPORT_W / EXPORT_H
  // Twitch format: where the facecam is, how tall its panel is, and which part of the picture the gameplay panel follows (twitchLayout.js).
  const [twitch, setTwitch] = useState(() => sanitizeTwitch(ep.twitch ?? clip?.twitch))
  // R163: where the action is over time (the engine's action tracker, camera box ignored): the gameplay window follows it unless the clipper moved it by hand
  const [actionTrack, setActionTrack] = useState({ status: 'idle', track: null })
  const [camPickerOpen, setCamPickerOpen] = useState(false)   // R150: the full-frame Camera area picker
  const [smartCropState, setSmartCropState] = useState({ busy: false, note: '' })   // R162: "Run smart crop" on a Speaker / Podcast split clip
  // R150: the Speaker format's choices (follow the face or lock the centre, follow speed) and the clip's face track from the clip engine
  const [speaker, setSpeaker] = useState(() => sanitizeSpeakerChoice(ep.speaker ?? clip?.speaker))
  const [faceTrack, setFaceTrack] = useState({ status: 'idle', track: null })
  const [speakerSwitch, setSpeakerSwitch] = useState({ status: 'idle', data: null, code: '', detail: '' })   // "switch to who talks" (needs the speaker detector)
  const speakerMediaRef = useRef(null)
  // R150: the Podcast split's choices (swap, zoom, boxes only once the clipper moved them); the two boxes otherwise come from the face pair
  const [split2, setSplit2] = useState(() => sanitizeSplitChoice(ep.split2 ?? clip?.split2))
  const [bgType, setBgType] = useState(ep.bgType ?? clip?.background_type ?? routeState.bgType ?? 'black')
  const [bgCustomColor, setBgCustomColor] = useState(ep.bgCustomColor ?? routeState.bgColor ?? '#111827')
  const [blurStrength, setBlurStrength] = useState(ep.blurStrength ?? (routeState.blurOpacity !== undefined ? Math.round(routeState.blurOpacity * 100) : 42))

  // Subtitles States
  // On by default. A saved `false` only counts when the user switched subtitles off themselves
  // (captionsUserSet): clips saved before subtitles defaulted to on carry a `false` that was just
  // the old default, and honouring it kept subtitles off "by default".
  const [captionsUserSet, setCaptionsUserSet] = useState(Boolean(ep.captionsUserSet))
  const [enableCaptions, setEnableCaptions] = useState(ep.captionsUserSet ? (ep.enableCaptions ?? true) : true)
  // Sound effects: placed by the AI when the clip was made (backend/sfx.js), editable in the
  // Sounds tab. Clips made before have none.
  const [sfx, setSfx] = useState(() => cleanSoundEffects(ep.sfx))
  const [sfxEnabled, setSfxEnabled] = useState(ep.sfxEnabled ?? true)
  // Auto-Edit (backend/autoedit): the clip's edit list (sounds on words, music, zooms), rendered on download. Shown only while the server has it on.
  const [autoEdit, setAutoEdit] = useState(ep.autoEdit ?? null)
  const [autoEditOn, setAutoEditOn] = useState(ep.autoEditOn ?? true)
  const [autoEditAvailable, setAutoEditAvailable] = useState(false)
  const [autoEditBusy, setAutoEditBusy] = useState(false)
  const [autoEditError, setAutoEditError] = useState('')
  const [autoEditChoice, setAutoEditChoice] = useState(() => ({ preset: ep.autoEdit?.preset || loadAutoEditDefaults().preset, intensity: ep.autoEdit ? Math.round(ep.autoEdit.intensity * 100) : loadAutoEditDefaults().intensity, music: ep.autoEdit ? Boolean(ep.autoEdit.music) : loadAutoEditDefaults().music, musicDb: ep.autoEdit?.music ? ep.autoEdit.music.gain_db : loadAutoEditDefaults().musicDb, visuals: ep.autoEdit ? Boolean(ep.autoEdit.zooms?.length || ep.autoEdit.shakes?.length || ep.autoEdit.flashes?.length) : loadAutoEditDefaults().visuals }))
  useEffect(() => { fetchAutoEditStatus().then(status => setAutoEditAvailable(Boolean(status?.enabled))) }, [])
  const [newSfxSound, setNewSfxSound] = useState('pop')
  const [captionText, setCaptionText] = useState(ep.captionText ?? '')
  const [captionCopied, setCaptionCopied] = useState(false)
  // "Shuffle caption": a new caption in a new random format (the server keeps it on the clip too).
  const [captionShuffling, setCaptionShuffling] = useState(false)
  const [captionShuffleError, setCaptionShuffleError] = useState('')
  const shuffleCaption = async () => {
    if (!clip?.clip_id || captionShuffling) return
    setCaptionShuffling(true)
    setCaptionShuffleError('')
    try {
      const { data } = await api.post('/api/v2/repurpose/caption', { clip_id: clip.clip_id })
      if (data?.caption) setCaptionText(data.caption)
    } catch (error) {
      setCaptionShuffleError(error?.response?.data?.error || error?.response?.data?.detail || 'Could not write a new caption right now')
    } finally {
      setCaptionShuffling(false)
    }
  }
  // Thin bar on the video's bottom edge that fills as the clip plays. Off for clips made before.
  const [progressBar, setProgressBar] = useState(ep.progressBar ?? false)
  const [progressBarColor, setProgressBarColor] = useState(ep.progressBarColor ?? DEFAULT_HIGHLIGHT_COLOR)
  // Emoji riding the bar's tip ('' = none). New clips get one matching their mood.
  const [progressEmoji, setProgressEmoji] = useState(ep.progressEmoji ?? '')
  // Light quality enhancement on the download (backend main.js enhanceFilters). Off unless switched
  // on for the clip: it makes every download noticeably slower on the server. Saved as enhanceVideo;
  // the older `enhance` field is ignored, because the editor autosaved it as true on every clip it
  // opened, whether or not anyone chose it.
  const [enhance, setEnhance] = useState(ep.enhanceVideo === true)
  // R153 "Follow people" (Meme / Reddit): the picture in the box follows the speaker's face. On unless switched off for this clip.
  const [followOff, setFollowOff] = useState(ep.followOff === true)
  // The light edit look on the download (backend main.js EDIT_LOOK_FILTER). Only saved once chosen
  // for this clip (true/false); until then it follows Profile's default.
  const [variationChoice, setVariationChoice] = useState(isVariationLevel(ep.variation) ? ep.variation : undefined)
  const variation = variationChoice ?? loadDefaultVariation()
  // The subtitle look (Caption Kit): { template, mode, overrides } (captionKit.js). Older clips map to the closest template.
  const [captionKit, setCaptionKit] = useState(() => captionKitFromEdits(ep))
  const [captionWords, setCaptionWords] = useState([])
  const [captionLoading, setCaptionLoading] = useState(false)
  const [captionError, setCaptionError] = useState('')
  const [captionRetry, setCaptionRetry] = useState(0)

  // Custom text hook overlays states
  // Loaded through cleanOverlayText so the box shows what the video will (no full stops, no quotes).
  const [customText, setCustomText] = useState(() => cleanOverlayText(ep.customText ?? clip?.overlay_texts?.[0] ?? clip?.hook ?? ''))
  const [textHidden, setTextHidden] = useState(ep.textHidden ?? false)
  // The AI's red key words for the text on screen (lowercase; highlightWords.js), picked for new
  // clips and again when the text is edited. Never chosen by hand.
  const [highlightWords, setHighlightWords] = useState(() => (Array.isArray(ep.highlightWords) ? ep.highlightWords : []))
  // Red key words on or off for this clip: its own choice (redWords in the payload), else Profile's
  // "Red key words" default (on unless switched off).
  const [redWordsChoice, setRedWordsChoice] = useState(typeof ep.redWords === 'boolean' ? ep.redWords : null)
  const redWordsOn = redWordsChoice ?? loadDefaultRedWordsEnabled()
  // The clipper's own key words, when they tapped words in the Overlay tab (null = automatic, the
  // default). An empty list is a choice too: no key words.
  const [customHighlightWords, setCustomHighlightWords] = useState(() => (Array.isArray(ep.customHighlightWords) ? ep.customHighlightWords : null))
  // Their colour, from Profile ("Key words"), red by default.
  // This clip's own key-word colour (a KEY_WORD_COLORS id) once chosen in the Overlay tab; until then Profile's.
  const [keyWordColorChoice, setKeyWordColorChoice] = useState(() => (isKeyWordColorId(ep.keyWordColor) ? ep.keyWordColor : null))
  const keyWordColor = keyWordHex(keyWordColorChoice ?? loadDefaultKeyWordColor())
  const [textAlign, setTextAlign] = useState(ep.textAlign ?? clip?.text_align ?? 'left')
  // True once the clipper chose an alignment. Until then the Reddit format centres its text.
  const [textAlignSet, setTextAlignSet] = useState(Boolean(ep.textAlignSet))
  // Per-clip overlay font. Defaults to SF Pro so every clip made before this
  // existed keeps the font — and the line wrapping — it was created with.
  const [fontKey, setFontKey] = useState(ep.fontKey ?? clip?.font_key ?? DEFAULT_OVERLAY_FONT)
  // wrapText measures on a canvas, and canvas text does not participate in
  // font-display: swap — before the chosen face loads it measures the fallback
  // and the line breaks stick, because nothing else in these deps changes
  // afterwards. Those same lines are what the export rasterises, so without
  // this the preview and the download can break lines differently.
  const fontReady = useOverlayFontReady(fontKey)
  const [textStyle, setTextStyle] = useState(ep.textStyle ?? 'plain')
  // True once the clipper picked a style for this clip. Until then a Blur clip uses Floating.
  const [textStyleSet, setTextStyleSet] = useState(Boolean(ep.textStyleSet))
  // The Box style's own colour (R140; '' = automatic: white, or black on a White background) and whether the clipper picked the text colour.
  const [boxColor, setBoxColor] = useState(() => (/^#[0-9a-f]{6}$/i.test(String(ep.boxColor || '')) ? ep.boxColor : ''))
  const [textColorSet, setTextColorSet] = useState(Boolean(ep.textColorSet))
  const [textColor, setTextColor] = useState(
    ep.textColor
    ?? ((ep.bgType === 'white' || (ep.bgType === 'custom' && isLightHexColor(ep.bgCustomColor)))
      ? '#000000'
      : '#ffffff')
  )
  // One size for the text on screen and the bottom text. It is Profile's text size (16 unless
  // changed) unless the clipper chose a size for this clip with the Size slider (fontSizeSet), so
  // clips saved with an older default (19, 15) follow Profile too.
  const [fontSize, setFontSize] = useState(savedFontSize(ep, clip))
  const [fontSizeSet, setFontSizeSet] = useState(Boolean(ep.fontSizeSet))
  const [textWidthPercent, setTextWidthPercent] = useState(savedTextWidthPercent(ep))
  const [textOffsetX, setTextOffsetX] = useState(ep.textOffsetX ?? 0)
  const [textOffsetY, setTextOffsetY] = useState(ep.textOffsetY ?? 0)

  // Second text overlay (caption2) states — positioned below video, above watermark
  const [caption2Text, setCaption2Text] = useState(ep.caption2Text ?? '')
  const [caption2Align, setCaption2Align] = useState(savedCaption2Align(ep))
  const [caption2AlignSet, setCaption2AlignSet] = useState(Boolean(ep.caption2AlignSet))
  const [caption2Color, setCaption2Color] = useState(
    ep.caption2Color
    ?? ((ep.bgType === 'white' || (ep.bgType === 'custom' && isLightHexColor(ep.bgCustomColor)))
      ? '#000000'
      : '#ffffff')
  )
  const [caption2FontSize, setCaption2FontSize] = useState(savedCaption2FontSize(ep, clip))
  const [caption2FontSizeSet, setCaption2FontSizeSet] = useState(Boolean(ep.caption2FontSizeSet))
  const [caption2Style, setCaption2Style] = useState(ep.caption2Style ?? 'plain')
  const [caption2StyleSet, setCaption2StyleSet] = useState(Boolean(ep.caption2StyleSet))
  const [caption2OffsetY, setCaption2OffsetY] = useState(ep.caption2OffsetY ?? 0)
  const [caption2DragPos, setCaption2DragPos] = useState(ep.caption2DragPos ?? null)
  const [caption2SavedMsg, setCaption2SavedMsg] = useState('')
  const caption2LongPressRef = useRef({ timer: null, fired: false })
  const startCaption2LongPress = () => {
    caption2LongPressRef.current.fired = false
    clearTimeout(caption2LongPressRef.current.timer)
    caption2LongPressRef.current.timer = setTimeout(() => {
      caption2LongPressRef.current.fired = true
      try {
        // Only the look is saved, never the words: like the text on screen, the bottom text is
        // the AI's for every clip unless the clipper types one for that upload.
        localStorage.setItem(scopedKey(DEFAULT_CAPTION2_KEY), JSON.stringify({
          align: caption2Align, ...(caption2AlignSet ? { alignSet: true } : {}), color: caption2Color, style: caption2Style,
          ...(caption2FontSizeSet ? { fontSize: caption2FontSize, fontSizeSet: true } : {}),
        }))
      } catch { /* storage full/blocked */ }
      setCaption2SavedMsg('Saved this look as your default for the bottom text')
      setTimeout(() => setCaption2SavedMsg(''), 2400)
      if (navigator.vibrate) navigator.vibrate(30)
    }, 550)
  }
  const cancelCaption2LongPress = () => clearTimeout(caption2LongPressRef.current.timer)

  // Layout transform coordinates
  const [vtx, setVtx] = useState(ep.vtx ?? { ox: 0, oy: 0, scale: 1 })
  // The Blur layout's video shape (blurLayout.js BLUR_SHAPES): 'auto' unless the clipper picked one.
  const [blurShape, setBlurShape] = useState(ep.blurShape ?? 'auto')
  const [videoDragPos, setVideoDragPos] = useState(ep.videoDragPos ?? null)
  const [textDragPos, setTextDragPos] = useState(ep.textDragPos ?? null)
  // R141: where the text block sits once it was dragged or its wrapping was changed (textPlacement.js); null = the automatic place.
  const [textPos, setTextPos] = useState(() => validTextPos(ep.textPos))
  const [snapLines, setSnapLines] = useState({ h: false, v: false, show: false }) // centre guides: show = a drag is in progress (faint lines), h / v = snapped to that centre line (bright)
  // UI-only (not persisted): collapses the AI-suggested-hooks list so users reach
  // Alignment/Style/Color/Size without scrolling past a long list by default.
  const [showAiHooks, setShowAiHooks] = useState(false)
  // Clipper clips: the AI writes 10 text-on-screen options on request (they are also written when the clip is first made).
  const [writingOptions, setWritingOptions] = useState(false)
  const [optionsError, setOptionsError] = useState('')
  const writeTextOptions = async (withBottoms = false) => {
    if (!clip?.clip_id || writingOptions) return
    setWritingOptions(true)
    setOptionsError('')
    try {
      const { data } = await api.post(`/api/clipper/clips/${encodeURIComponent(clip.clip_id)}/text-options`, withBottoms === true ? { bottoms: true } : {})
      setEditorState(state => ({ ...state, clip: { ...state.clip, overlay_texts: data.overlay_texts, overlay_highlights: data.overlay_highlights, bottom_texts: data.bottom_texts, bottom_options: data.bottom_options } }))
      setShowAiHooks(true)
    } catch (error) {
      setOptionsError(error?.response?.data?.detail || error?.response?.data?.error || 'Could not write text options right now.')
    } finally {
      setWritingOptions(false)
    }
  }
  // The AI's bottom lines, aligned with clip.overlay_texts (each top's paired bottom; '' = none).
  const aiBottomTexts = Array.isArray(clip?.bottom_texts) ? clip.bottom_texts : []
  // Every AI bottom line for the Caption 2 tab: the bottom-line prompt's options (best first), then
  // the lines paired with the other top lines.
  const aiBottomList = [...new Set([...(Array.isArray(clip?.bottom_options) ? clip.bottom_options : []), ...aiBottomTexts].filter(Boolean))]

  // Custom logo states. resolveLogoValue turns the small sentinel a pre-seeded "use my
  // saved default" clip stores in place of a full image copy back into that actual logo.
  const [logo, setLogo] = useState(resolveLogoValue(ep.logo) || null)
  const [logoScale, setLogoScale] = useState(savedLogoScale(ep))
  const [logoScaleSet, setLogoScaleSet] = useState(Boolean(ep.logoScaleSet))
  const [logoX, setLogoX] = useState(ep.logoX ?? null)
  const [logoY, setLogoY] = useState(ep.logoY ?? null)
  // The logo's own natural aspect ratio (height / width), so its box hugs the actual
  // image instead of a square — a square box with object-fit: contain letterboxes any
  // non-square logo, which visually pushed it away from the video despite the box
  // itself sitting right at the gap below it. Defaults to square until the image loads.
  const [logoAspect, setLogoAspect] = useState(1)
  // Where the logo's visible (non-transparent) pixels sit inside its image, as 0..1
  // fractions. Logos often carry transparent padding; aligning the box to the text would
  // then leave the visible logo indented and floating far above it.
  const [logoBounds, setLogoBounds] = useState({ l: 0, t: 0, r: 1, b: 1 })
  useEffect(() => {
    if (!logo) return
    // A new logo must not be placed using the previous one's measurements while it loads.
    setLogoBounds({ l: 0, t: 0, r: 1, b: 1 })
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      setLogoAspect((img.naturalHeight || 1) / (img.naturalWidth || 1))
      setLogoBounds(measureVisibleBounds(img))
    }
    img.src = logo
    return () => { cancelled = true }
  }, [logo])

  // Uploading a logo here applies it to THIS clip; holding "Hold to save as
  // default" also makes it the account's default (same one Profile and the
  // Create page use). The message stays until the logo changes.
  const [logoSavedMsg, setLogoSavedMsg] = useState('')
  // The account's current default logo, so the saved draft can store the small
  // sentinel instead of another full copy when this clip is using it.
  const [savedDefaultLogo, setSavedDefaultLogo] = useState(loadDefaultLogo)
  useEffect(() => {
    const refresh = () => setSavedDefaultLogo(loadDefaultLogo())
    window.addEventListener(SETTINGS_SYNCED_EVENT, refresh)
    refreshDefaultLogoFromServer().then(refresh)
    return () => window.removeEventListener(SETTINGS_SYNCED_EVENT, refresh)
  }, [])
  // A clip set to "use my default" whose default wasn't on this device yet when
  // the editor opened: fill it in once it arrives from the server.
  const logoIsDefaultMarkerRef = useRef(ep.logo === DEFAULT_LOGO_SENTINEL)
  useEffect(() => {
    if (logoIsDefaultMarkerRef.current && !logo && savedDefaultLogo) setLogo(savedDefaultLogo)
  }, [savedDefaultLogo, logo])
  const uploadLogoForClip = async file => {
    try {
      const dataUrl = await shrinkLogoDataUrl(await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      }))
      logoIsDefaultMarkerRef.current = false
      setLogo(dataUrl)
      setLogoX(null)
      setLogoY(null)
      setLogoScale(DEFAULT_LOGO_SCALE)
      setLogoScaleSet(false)
      setLogoSavedMsg('')
    } catch { setLogoSavedMsg('Could not read that image') }
  }

  // Hold ~½ second to keep this clip's logo as the default for every new clip.
  const logoLongPressRef = useRef({ timer: null })
  const startLogoLongPress = () => {
    clearTimeout(logoLongPressRef.current.timer)
    logoLongPressRef.current.timer = setTimeout(async () => {
      if (typeof logo !== 'string' || !logo) return
      if (navigator.vibrate) navigator.vibrate(30)
      setLogoSavedMsg('Saving…')
      const result = await saveDefaultLogo(logo)
      if (result.ok) {
        setSavedDefaultLogo(logo)
        setLogoSavedMsg('Saved as your default logo ✓ — used on every new clip')
      } else {
        setLogoSavedMsg(result.error)
      }
    }, 550)
  }
  const cancelLogoLongPress = () => clearTimeout(logoLongPressRef.current.timer)

  // Crop insets: real masking crop (not stretching). Each inset is independent.
  const [cropInsets, setCropInsets] = useState(ep.cropInsets ?? { l: 0, t: 0, r: 0, b: 0 })

  // Bottom-center brand/name watermark overlay. Not seeded from the saved device
  // default on open — a clip made via the Create page may already have its
  // watermark baked into the pixels, so auto-filling here would draw a second
  // copy on top. Left blank unless this specific clip was edited before.
  const [brandWatermarkText, setBrandWatermarkText] = useState(ep.watermarkText ?? '')
  const [brandWatermarkColor, setBrandWatermarkColor] = useState(ep.watermarkColor ?? '#ffffff')
  const [brandWatermarkFontSize, setBrandWatermarkFontSize] = useState(ep.watermarkFontSize ?? 20)
  const [watermarkSavedMsg, setWatermarkSavedMsg] = useState('')
  const watermarkLongPressRef = useRef({ timer: null, fired: false })
  const startWatermarkLongPress = () => {
    watermarkLongPressRef.current.fired = false
    clearTimeout(watermarkLongPressRef.current.timer)
    watermarkLongPressRef.current.timer = setTimeout(() => {
      watermarkLongPressRef.current.fired = true
      saveDefaultWatermark({
        text: brandWatermarkText.trim(), color: brandWatermarkColor, scale: brandWatermarkFontSize / 20,
      })
      setWatermarkSavedMsg(brandWatermarkText.trim() ? 'Saved as your default watermark' : 'Default watermark cleared')
      setTimeout(() => setWatermarkSavedMsg(''), 2400)
      if (navigator.vibrate) navigator.vibrate(30)
    }, 550)
  }
  const cancelWatermarkLongPress = () => clearTimeout(watermarkLongPressRef.current.timer)

  // Playback control states
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [volume, setVolume] = useState(ep.volume ?? DEFAULT_EXPORT_VOLUME)
  const [exporting, setExporting] = useState(false)
  const [exportPhase, setExportPhase] = useState('')
  // 'idle' | 'saving' | 'saved' | 'error' — reflects the debounced autosave
  // below, not Export. Shown near the Export button so leaving any way other
  // than Export is no longer a silent gamble on whether anything stuck.
  const [saveStatus, setSaveStatus] = useState('idle')
  const [videoReady, setVideoReady] = useState(false)
  // The live subtitle preview (CaptionLive) only runs on the Subtitles tab, and can be switched off on this
  // device (a weak phone); the words are fetched the first time that tab is opened, not when the clip opens.
  const [liveSubtitles, setLiveSubtitles] = useState(() => { try { return localStorage.getItem('rc_live_subtitles') !== '0' } catch { return true } })
  const setLiveSubtitlesStored = on => { setLiveSubtitles(on); try { localStorage.setItem('rc_live_subtitles', on ? '1' : '0') } catch { /* storage blocked */ } }
  const [subtitlesOpened, setSubtitlesOpened] = useState(true)   // the words are fetched when the editor opens (the live subtitles need them on every tab)
  const [foregroundPlaying, setForegroundPlaying] = useState(false)

  const revealVideoAfterFramePaint = () => {
    const reveal = () => setVideoReady(true)
    requestAnimationFrame(() => requestAnimationFrame(reveal))
  }

  const syncBackgroundVideoToMain = useCallback((force = false) => {
    const main = videoRef.current
    const bg = bgVideoRef.current
    if (!main || !bg) return

    const mainDuration = Number(main.duration || 0)
    const bgDuration = Number(bg.duration || 0)
    let targetTime = main.currentTime || 0

    if (mainDuration > 0 && bgDuration > 0 && Math.abs(mainDuration - bgDuration) > 0.25) {
      const progress = clamp(targetTime / mainDuration, 0, 1)
      targetTime = progress * bgDuration
    }

    if (Number.isFinite(targetTime) && (force || Math.abs((bg.currentTime || 0) - targetTime) > 0.05)) {
      try {
        bg.currentTime = clamp(targetTime, 0, Math.max(0, bgDuration - 0.05) || targetTime)
      } catch {
        // Browser may block currentTime changes until metadata is ready. Next sync will catch it.
      }
    }
  }, [])

  // Volume boosts refs (Audio Booster)
  const audioCtxRef = useRef(null)
  const gainNodeRef = useRef(null)
  const sourceNodeRef = useRef(null)

  // Dynamic screen sizes listeners
  const [windowSize, setWindowSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  // Measured size of the preview pane container. The stage is fitted to THIS box
  // (via ResizeObserver below) rather than window.innerHeight, so the video preview
  // never jitters/resizes when the mobile address bar or keyboard shows/hides.
  const previewPaneRef = useRef(null)
  const [paneSize, setPaneSize] = useState(null)

  const ratioOptions = useMemo(() => [{ label: EXACT_CROP_RATIO }, ...RATIOS], [])
  const pb = useMemo(() => getPreviewBox(ratio, clip, STAGE_H), [clip, ratio, STAGE_H])

  // DYNAMIC COMPONENT RESIZER MATH: fits the 9:16 stage inside the preview pane.
  const stageScale = useMemo(() => {
    const isMobilePreview = windowSize.w <= 768
    // Cap the mobile preview so the 9:16 canvas sits as a framed card with margins
    // (not full-bleed edge-to-edge).
    const maxScale = windowSize.w >= 1024 ? 1.05 : isMobilePreview ? 0.74 : 1.06
    const minScale = isMobilePreview ? 0.30 : 0.6
    // Reserve vertical room inside the pane for the playback bar + gaps + padding,
    // and a little horizontal padding, so the stage sits comfortably.
    const reservedY = 78
    const padX = 24
    let availW, availH
    if (paneSize && paneSize.w > 0 && paneSize.h > 0) {
      availW = paneSize.w - padX
      availH = paneSize.h - reservedY
    } else {
      // First-paint fallback before the ResizeObserver reports (avoids a flash).
      availW = windowSize.w - (windowSize.w >= 1024 ? 640 : 34)
      availH = (isMobilePreview ? windowSize.h * 0.7 : windowSize.h - 190)
    }
    const widthFit = availW / STAGE_W
    const heightFit = availH / STAGE_H
    return Math.max(minScale, Math.min(maxScale, Math.min(widthFit, heightFit)))
  }, [paneSize, windowSize.w, windowSize.h])

  const stageWidth = STAGE_W * stageScale
  const stageHeight = STAGE_H * stageScale
  const previewPanelWidth = stageWidth + 8

  // Zoom is always uniform (a single scale factor) — this is what prevents the
  // video from ever looking stretched/squeezed. Width and height must change
  // TOGETHER when zooming, never independently.
  // ── BLUR LAYOUT (blurLayout.js) ── With the Blur background the video is full width (its aspect
  // kept between 4:5 and 4:3, cut at the centre), the text floats on the blur just above it and the
  // stack is centred; the ratio, video drag/zoom and crop handles don't apply. Its vertical place
  // is set once the text's height is known (below). The card (Projects.jsx) does the same.
  const isRedditLayout = isRedditFormat(format)
  const blurSourceRatio = getExactCropRatio(clip)
  // The Twitch format: two panels (facecam on top, gameplay below) filling the stage. Text, subtitles and the progress bar work as in
  // Reddit; there is no logo, bottom text, background or crop frame. The gameplay panel plays the main video; the facecam panel a copy.
  const isTwitchLayout = isTwitchFormat(format)
  // R150: the import could not find a facecam (the box is only a guess) and nobody has moved it yet
  const twitchCamNotFound = isTwitchLayout && clip?.twitch?.found === false && JSON.stringify(twitch.camBox) === JSON.stringify(sanitizeTwitch(clip.twitch).camBox)
  const isSpeakerLayout = isSpeakerFormat(format)
  const isDuoLayout = isDuoFormat(format)
  // R162: measure the clip's smart crop (the motion box the Create page uses) and store it on the clip; the layouts then work on that picture.
  const runSmartCrop = async () => {
    if (smartCropState.busy || !clip?.clip_id) return
    setSmartCropState({ busy: true, note: '' })
    try {
      const { data } = await api.post(`/clips/${encodeURIComponent(clip.clip_id)}/smartcrop`, {}, { timeout: 3 * 60 * 1000 })
      const patchClip = item => (getClipIdValue(item) === getClipIdValue(clip)
        ? { ...item, source_w: data.source_w, source_h: data.source_h, ...(data.source_crop ? { source_crop: data.source_crop } : { source_crop: undefined }) }
        : item)
      setEditorState(prev => ({ ...prev, clip: patchClip(prev.clip), clipList: (prev.clipList || []).map(patchClip) }))
      try {
        const storedClip = JSON.parse(localStorage.getItem('editClip') || 'null')
        if (storedClip) localStorage.setItem('editClip', JSON.stringify(patchClip(storedClip)))
        const storedList = JSON.parse(localStorage.getItem('editClipList') || '[]')
        if (Array.isArray(storedList)) localStorage.setItem('editClipList', JSON.stringify(storedList.map(patchClip)))
      } catch { /* storage blocked */ }
      setSmartCropState({ busy: false, note: data.cropped ? 'Smart crop done: the borders and still background are cut off.' : 'Nothing to cut: the whole picture moves, so it stays as it is.' })
    } catch (error) {
      setSmartCropState({ busy: false, note: error?.response?.data?.detail || error?.response?.data?.error || 'Smart crop did not work this time. Try again.' })
    }
  }
  const isFillLayout = isTwitchLayout || isSpeakerLayout || isDuoLayout     // the picture fills the whole screen: no background, no crop frame, no logo
  const isCanvasLayout = isRedditLayout || isTwitchLayout || isSpeakerLayout || isDuoLayout
  // R162: Speaker follow and the Podcast split work on the smart-cropped picture (the clip's source_crop); Twitch keeps the whole file.
  const fillCrop = isSpeakerLayout || isDuoLayout ? sourceCrop(clip) : null
  const fillCropTag = fillCrop ? cropTag(clip) : ''
  const twitchSrcW = fillCrop ? fillCrop.w : Number(clip?.source_w) > 0 ? Number(clip.source_w) : blurSourceRatio.w
  const twitchSrcH = fillCrop ? fillCrop.h : Number(clip?.source_h) > 0 ? Number(clip.source_h) : blurSourceRatio.h
  const twitchFollowOn = isTwitchLayout && twitch.gameFollow !== false
  const twitchCamKey = JSON.stringify(twitch.camBox)
  // The settings the picture is drawn from (and exported with): the clipper's choices plus the action track while "Follow the action" is on.
  const twitchEff = useMemo(() => sanitizeTwitch({ ...twitch, gt: twitchFollowOn ? gameTrackFromEngine(actionTrack.track) : null }), [twitch, twitchFollowOn, actionTrack.track])
  const twitchPanels = isTwitchLayout ? twitchStage(twitchEff, twitchSrcW, twitchSrcH, STAGE_W / EXPORT_W, canvasEff) : null
  // Speaker: the crop's settings (choices + the keyframes of the chosen speed) and the video's box for the current moment.
  const speakerGraph = useMemo(() => speakerSettings(speaker, faceTrack.track, speakerSwitch.data), [speaker, faceTrack.track, speakerSwitch.data])
  const duoGraph = useMemo(() => splitSettings(split2, faceTrack.track, twitchSrcW, twitchSrcH, canvasEff), [split2, faceTrack.track, twitchSrcW, twitchSrcH, canvasEff])
  const duoPanels = isDuoLayout ? splitStage(duoGraph, twitchSrcW, twitchSrcH, STAGE_W / EXPORT_W, 0, canvasEff) : null
  const duoHasPair = Boolean(faceTrack.track?.pair)
  // The top panel's video (Twitch: the facecam; Podcast split: the first person): its panel height and its media box on the stage.
  const topPanel = isTwitchLayout ? { ...twitchPanels.camPanel, media: twitchPanels.camMedia } : isDuoLayout ? { ...duoPanels.topPanel, radius: 0, media: duoPanels.topMedia } : null
  // R160: the panel that plays the main video (Twitch gameplay / the Podcast split's second person): its place on the stage in any layout and output size
  const fillPanel = isTwitchLayout ? twitchPanels.gamePanel : isDuoLayout ? duoPanels.botPanel : null
  const speakerBars = isSpeakerLayout && speaker.fit === 'bars'     // the whole picture fitted inside the screen on blurred / black bars
  const speakerBox = speakerBars ? speakerFitStage(twitchSrcW, twitchSrcH, STAGE_W, STAGE_H) : isSpeakerLayout ? speakerStage(speakerGraph, twitchSrcW, twitchSrcH, STAGE_W, videoRef.current?.currentTime || 0, canvasAspect) : null
  // The Blur video's frame: stage width x the Video scale slider (50-100%), in the chosen shape
  // (Auto = the source's, kept between 4:5 and 4:3); the source is cut to it at the centre.
  const blurBox = isRedditLayout
    ? blurVideoBox(STAGE_W, blurSourceRatio.w / blurSourceRatio.h, { widthScale: vtx.scale, shape: blurShape })
    : null
  // The layout's own cut of the source (so it fits the shape), which the clipper's crop adds to.
  const blurAuto = isRedditLayout
    ? { l: blurBox.insetL, t: blurBox.insetT, r: blurBox.mediaW - blurBox.w - blurBox.insetL, b: blurBox.mediaH - blurBox.h - blurBox.insetT }
    : { l: 0, t: 0, r: 0, b: 0 }

  let vw = isRedditLayout ? blurBox.mediaW : clamp(pb.w * vtx.scale, 90, STAGE_W)
  let vh = isRedditLayout ? blurBox.mediaH : clamp(pb.h * vtx.scale, 90, STAGE_H)

  // Resolved positioning (free-drag positioning overrides standard presets). Blur: placed below,
  // once the frame and the text's height are known (centred sideways, in the centred stack).
  let vl = isRedditLayout
    ? 0
    : videoDragPos
      ? clamp(videoDragPos.x, -vw + 30, STAGE_W - 30)
      : clamp(pb.l + vtx.ox, -vw + 30, STAGE_W - 30)
  let vt = videoDragPos && !isRedditLayout
    ? clamp(videoDragPos.y, -vh + 30, STAGE_H - 30)
    : clamp(pb.t + vtx.oy, -vh + 30, STAGE_H - 30)

  // ── CROP FRAME ──
  const MIN_FRAME_SIZE = 40
  // Blur: the crop handles cut extra on top of the layout's own cut (blurAuto).
  const cropL = clamp(cropInsets.l ?? 0, 0, Math.max(0, (isRedditLayout ? blurBox.w : vw) - MIN_FRAME_SIZE))
  const cropT = clamp(cropInsets.t ?? 0, 0, Math.max(0, (isRedditLayout ? blurBox.h : vh) - MIN_FRAME_SIZE))
  const cropR = clamp(cropInsets.r ?? 0, 0, Math.max(0, (isRedditLayout ? blurBox.w : vw) - MIN_FRAME_SIZE - cropL))
  const cropB = clamp(cropInsets.b ?? 0, 0, Math.max(0, (isRedditLayout ? blurBox.h : vh) - MIN_FRAME_SIZE - cropT))
  const insetL = isRedditLayout ? blurAuto.l + cropL : cropL
  const insetT = isRedditLayout ? blurAuto.t + cropT : cropT
  const insetR = isRedditLayout ? blurAuto.r + cropR : cropR
  const insetB = isRedditLayout ? blurAuto.b + cropB : cropB
  const frameW = fillPanel ? fillPanel.w : isFillLayout ? STAGE_W : vw - insetL - insetR
  const frameH = fillPanel ? fillPanel.h : isSpeakerLayout ? STAGE_H : vh - insetT - insetB
  // Blur: the frame is centred sideways; its top is set below, with the text.
  // R164: the Blur video can be moved sideways (and up / down below) on its own; the text stays where it is
  const blurShiftPx = isRedditLayout ? blurShiftX(vtx, frameW, STAGE_W) : 0
  if (isRedditLayout) vl = (STAGE_W - frameW) / 2 - insetL + blurShiftPx
  const frameL = fillPanel ? fillPanel.left : isFillLayout ? 0 : vl + insetL
  let frameT = fillPanel ? fillPanel.top : isSpeakerLayout ? 0 : vt + insetT
  const hasCrop = cropInsets && (cropInsets.l > 0 || cropInsets.t > 0 || cropInsets.r > 0 || cropInsets.b > 0)

  // Twitch: the video box is the gameplay panel's own media box (twitchLayout.js), shifted inside the frame.
  const videoLeft = isTwitchLayout ? frameL - twitchPanels.gameMedia.offX : isDuoLayout ? frameL - duoPanels.botMedia.offX : isSpeakerLayout ? -speakerBox.offX : vl
  let videoTop = isTwitchLayout ? frameT - twitchPanels.gameMedia.offY : isDuoLayout ? frameT - duoPanels.botMedia.offY : isSpeakerLayout ? -speakerBox.offY : vt
  const videoWidth = isTwitchLayout ? twitchPanels.gameMedia.w : isDuoLayout ? duoPanels.botMedia.w : isSpeakerLayout ? speakerBox.mediaW : vw
  const videoHeight = isTwitchLayout ? twitchPanels.gameMedia.h : isDuoLayout ? duoPanels.botMedia.h : isSpeakerLayout ? speakerBox.mediaH : vh

  // R153 follow people: only where the source is wider than the video box (something to follow) and the file has no borders to crop off.
  const hasSourceCrop = Boolean(sourceCrop(clip))
  const followCanApply = !isFillLayout && !hasSourceCrop && Boolean(followGeometry(twitchSrcW, twitchSrcH, videoWidth, videoHeight))
  const followAsk = followCanApply && !followOff ? followAspect(videoWidth, videoHeight) : null
  const [followTrack, setFollowTrack] = useState({ status: 'idle', track: null })
  const [followAskDebounced, setFollowAskDebounced] = useState(null)
  useEffect(() => {
    const timer = setTimeout(() => setFollowAskDebounced(followAsk), 500)
    return () => clearTimeout(timer)
  }, [followAsk])
  useEffect(() => {
    if (!followAskDebounced || !clipId) return undefined
    let alive = true
    setFollowTrack(prev => (prev.track ? prev : { status: 'loading', track: null }))
    fetchFaceTrack(clipId, canvasEff, followAskDebounced).then(track => { if (alive) setFollowTrack(track ? { status: track.found ? 'ready' : 'noface', track } : { status: 'failed', track: null }) })
    return () => { alive = false }
  }, [followAskDebounced, clipId, canvasEff])
  const followSet = useMemo(() => followSettings(followTrack.track), [followTrack.track])
  const followOn = followCanApply && !followOff && Boolean(followSet)
  useEffect(() => {
    if (!followOn) return undefined
    const video = videoRef.current
    if (!video) return undefined
    let stopped = false
    let handle = 0
    const apply = () => { video.style.left = followLeft(followSet, twitchSrcW, twitchSrcH, videoWidth, videoHeight, video.currentTime || 0) }
    const tick = () => {
      if (stopped) return
      apply()
      handle = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick)
    }
    tick()
    video.addEventListener('seeked', apply)
    video.addEventListener('timeupdate', apply)
    return () => {
      stopped = true
      if (video.cancelVideoFrameCallback && handle) { try { video.cancelVideoFrameCallback(handle) } catch { /* gone */ } } else cancelAnimationFrame(handle)
      video.removeEventListener('seeked', apply)
      video.removeEventListener('timeupdate', apply)
    }
  }, [followOn, followSet, twitchSrcW, twitchSrcH, videoWidth, videoHeight, videoReady, clipId])

  const renderedFontSize = clamp(fontSize, 14, 64)
  // The size to actually draw at. Quicksand and Sansation run wider than SF Pro
  // at the same nominal size, so without this correction the same hook breaks
  // onto an extra line in those faces. NEVER persist these — the nominal sizes
  // above are what get saved and read back, and storing a corrected size would
  // re-correct it on every load and shrink the text a little more each time.
  const baseDrawFontSize = overlayRenderedSize(fontKey, renderedFontSize)
  const brandWatermarkDrawSize = overlayRenderedSize(fontKey, brandWatermarkFontSize)
  const textWidthRatio = clamp(textWidthPercent, 55, 100) / 100
  // The style in use: the clipper's pick, else Floating on a Blur clip, else the saved style.
  // A Clipper clip starts with Box (R140); a Reclipper Reddit/Twitch clip with Floating.
  const clipperDefaults = clipperTextDefaults(clip, format)
  const effectiveTextStyle = textStyleSet ? textStyle : clipperDefaults ? clipperDefaults.style : (isCanvasLayout ? 'floating' : textStyle)
  const isFloating = effectiveTextStyle === 'floating'
  // The bottom text looks like the top text (R148): same font, weight, outline/box. A Clipper clip follows the top's style; any clip whose
  // top is Floating gets a Floating bottom (a regular-weight bottom under the heavy outlined top looked like two different fonts); a style
  // the clipper picked for the bottom text wins.
  const caption2StyleEff = caption2StyleSet ? caption2Style : (clipperDefaults || effectiveTextStyle === 'floating') ? effectiveTextStyle : caption2Style
  const isBoxText = effectiveTextStyle === 'box'
  // The Reddit format draws all three styles with floatingText.js (one wrap, one emoji size, one look in the
  // editor, its export and the card); Meme draws Floating that way and Plain / Box the classic way.
  // Box is drawn the same way in every format (R140), so Meme's Box looks, wraps and exports like Reddit's.
  const usesCanvasText = isFloating || isBoxText || isCanvasLayout
  // Reddit centres its text until an alignment is chosen.
  const textAlignEff = textAlignSet ? textAlign : (clipperDefaults || isCanvasLayout ? 'center' : textAlign)
  // Up to the cropped video's full width (no margin), so a line can run edge to edge. Blur: 90% of the
  // stage (the video is full width there). Floating: never wider than 90% of the stage.
  // Each format has its own width rule (formats.js textBlockWidth): Meme follows the video frame, Reddit is 90% of the screen, and
  // Twitch (whose video has no side margin) is the whole screen.
  const textBlockW = textBlockWidth(format, { stageW: STAGE_W, frameW, ratio: textWidthRatio, floating: isFloating })
  // The chosen size, as is: a line fills the text block's width, then the next word wraps.
  const drawFontSize = baseDrawFontSize
  // Key words (highlightWords.js effectiveRedWords): the clipper's own choice when they made one,
  // else the AI's saved nouns while they are in the text, else names found instantly; none while
  // switched off. The card download uses the same rule, so both always show the same words.
  const redWords = useMemo(() => effectiveRedWords(cleanOverlayText(customText), highlightWords, redWordsOn, customHighlightWords), [customText, highlightWords, redWordsOn, customHighlightWords])
  const redWordSet = useMemo(() => highlightSet(redWords), [redWords])
  // The text on screen as shown and exported: key words start with a capital letter (the card does
  // the same), then wrapped to the text block's width.
  const lines = useMemo(() => wrapText(capitalizeKeyWords(customText, redWordSet), textBlockW, drawFontSize, fontKey), [customText, redWordSet, textBlockW, drawFontSize, fontKey, fontReady])
  // The text's own words, for the tap-to-choose chips.
  const textWords = useMemo(() => {
    const seen = new Set()
    return cleanOverlayText(customText).split(/\s+/).filter(word => {
      const key = wordKey(word)
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [customText])
  // Tapping a word makes the key words the clipper's own choice: the current ones, plus or minus it.
  const toggleKeyWord = word => {
    const key = wordKey(word)
    if (!key) return
    const current = [...redWordSet]
    setCustomHighlightWords(current.includes(key) ? current.filter(item => item !== key) : [...current, key])
  }
  // Only after the clipper EDITS the text (never just from opening the clip, so the card and the
  // editor keep showing the same words) and while the words are automatic: when the new text has
  // none of the AI's nouns, the AI picks again after a short pause and the result is saved. Each
  // text is asked about once.
  const redPickAskedRef = useRef(new Set())
  const openedTextRef = useRef(cleanOverlayText(customText))
  const customTextRef = useRef(customText)
  customTextRef.current = customText
  useEffect(() => {
    if (!redWordsOn || customHighlightWords !== null) return undefined
    const text = cleanOverlayText(customText)
    if (!text || text === openedTextRef.current || !needsRedWordPick(text, highlightWords) || redPickAskedRef.current.has(text)) return undefined
    const timer = setTimeout(async () => {
      redPickAskedRef.current.add(text)
      try {
        const { data } = await api.post('/api/v2/repurpose/red-words', { text })
        const words = Array.isArray(data?.words) ? data.words.map(String).filter(Boolean).slice(0, 2) : []
        if (cleanOverlayText(customTextRef.current) === text) setHighlightWords(words)
      } catch { /* keeps the instant pick */ }
    }, 1000)
    return () => clearTimeout(timer)
  }, [customText, highlightWords, redWordsOn, customHighlightWords])

  const lineH = drawFontSize * 1.25
  const lineGap = Math.round(drawFontSize * 0.18)
  // The Floating style's own layout (export px; floatingText.js), the same one the export draws.
  const floatingFontReady = useFloatingFontReady()
  const floatingLayout = useMemo(
    () => (usesCanvasText ? layoutFloatingText(cleanOverlayText(customText), redWordSet, textBlockW * EXPORT_SCALE, floatingSizeFactor(fontSize), { style: effectiveTextStyle, fontKey }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [usesCanvasText, effectiveTextStyle, fontKey, fontReady, customText, redWordSet, textBlockW, floatingFontReady, fontSize],
  )
  const textBlockHeight = usesCanvasText
    ? Math.max(lineH, (floatingLayout?.height || 0) / EXPORT_SCALE)
    : lines.length
      ? lines.length * lineH + Math.max(0, lines.length - 1) * lineGap
      : lineH
  // How the canvas text is painted: Reddit by style and background (formats.js redditTextPaint), plus its
  // alignment inside the block; Meme's Floating keeps its fixed look.
  const canvasTextOptions = {
    ...(isCanvasLayout || isBoxText ? { align: textAlignEff, blockW: textBlockW * EXPORT_SCALE, ...redditTextPaint(effectiveTextStyle, isFillLayout ? 'blur' : bgType, textColor, { boxColor, textColorSet }) } : {}),
  }
  // Caption 2 (the second / bottom text). Every format has it (R142): Box is drawn like the top text (floatingText.js, connected rows),
  // Plain keeps the classic drawing. Where it goes is the format's own rule (formats.js bottomTextPlacement), set below.
  const caption2FontSizeRendered = clamp(caption2FontSize, 14, 64)
  const caption2Canvas = caption2StyleEff === 'box' || caption2StyleEff === 'floating'
  const caption2AlignEff = isCanvasLayout && !caption2AlignSet ? 'center' : caption2Align
  const caption2BlockW = isCanvasLayout ? textBlockWidth(format, { stageW: STAGE_W, frameW, ratio: 1 }) : clamp(frameW, 90, Math.max(90, frameW))
  const caption2DrawSize = overlayRenderedSize(fontKey, caption2FontSizeRendered)
  // The second text is a Meme-only feature (formats.js formatHasBottomText): in any other format it is neither shown nor drawn nor exported.
  const caption2Allowed = formatHasBottomText(format)
  const caption2TextShown = caption2Allowed ? caption2Text : ''
  // (before every early return: hooks must run in the same order on every render)
  useEffect(() => { if (tab === 'caption2' && !caption2Allowed) setTab('overlay') }, [tab, caption2Allowed])
  const caption2Lines = useMemo(
    () => caption2TextShown && !caption2Canvas ? wrapText(caption2TextShown, caption2BlockW, caption2DrawSize, fontKey) : [],
    [caption2TextShown, caption2Canvas, caption2BlockW, caption2DrawSize, fontKey, fontReady]
  )
  const caption2Layout = useMemo(
    () => (caption2TextShown.trim() && caption2Canvas ? layoutFloatingText(cleanOverlayText(caption2TextShown), new Set(), caption2BlockW * EXPORT_SCALE, floatingSizeFactor(caption2FontSize), { style: caption2StyleEff === 'floating' ? 'floating' : 'box', fontKey }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [caption2TextShown, caption2Canvas, caption2StyleEff, caption2BlockW, caption2FontSize, fontKey, fontReady, floatingFontReady],
  )
  const caption2Shown = caption2Lines.length > 0 || Boolean(caption2Layout?.lines?.length)
  const caption2LineH = caption2DrawSize * 1.25
  const caption2LineGap = Math.round(caption2DrawSize * 0.18)
  const caption2BlockHeight = caption2Layout?.lines?.length
    ? Math.max(caption2LineH, caption2Layout.height / EXPORT_SCALE)
    : caption2Lines.length
      ? caption2Lines.length * caption2LineH + Math.max(0, caption2Lines.length - 1) * caption2LineGap
      : caption2LineH
  const caption2Options = {
    align: caption2AlignEff, blockW: caption2BlockW * EXPORT_SCALE,
    ...(caption2StyleEff === 'floating' ? redditTextPaint('floating', isFillLayout ? 'blur' : bgType, caption2Color, {}) : boxPaint(isFillLayout ? 'blur' : bgType, caption2Color, { boxColor })),
  }
  // Blur: the text + video stack, centred and lifted (blurLayout.js); the video's place follows. A bottom text under the video is part of the stack.
  const blurPlaces = isRedditLayout ? blurStack(STAGE_H, textHidden ? 0 : (textPos?.h ?? textBlockHeight), frameH, vtx.oy, caption2Shown ? caption2BlockHeight : 0) : null
  // (the text keeps blurPlaces.textY / the un-shifted video top: only the video moves with vtx.vy)
  const blurShiftPy = blurPlaces ? blurShiftY(vtx, frameH, blurPlaces.videoY, STAGE_H) : 0
  if (blurPlaces) {
    frameT = blurPlaces.videoY + blurShiftPy
    vt = frameT - insetT
    videoTop = vt
  }

  // Coordinates calculators for title overlays
  // Overlay stays reference-anchored to the cropped video frame.
  // More lines grow upward, so line 2/3 never cover the video.
  // The text block's horizontal anchor follows the chosen alignment: flush with
  // the frame's left edge, centered, or flush with the frame's right edge. The
  // block width is already capped to the frame's width above, so it's never
  // wider than (or positioned outside) the cropped frame regardless of align.
  const defaultTextX = isCanvasLayout
    ? (STAGE_W - textBlockW) / 2
    : isFloating || textAlignEff === 'center'
      ? frameL + frameW / 2 - textBlockW / 2
      : textAlignEff === 'right'
        ? frameL + frameW - textBlockW
        : frameL
  // Above the video where there is room, otherwise inside its top edge.
  const defaultTextY = Math.max(TEXT_EDGE_PADDING, frameT - TEXT_VIDEO_GAP - textBlockHeight)
  // The visible text (the widest line, plus the Box's padding): the area that is dragged and kept inside the stage.
  const textVisW = usesCanvasText ? Math.min(textBlockW, floatingVisibleWidth(floatingLayout) / EXPORT_SCALE) : textBlockW
  const alignForPos = isFloating || isCanvasLayout ? 'center' : textAlignEff
  // The automatic place: Blur's stack, Twitch's 40% line, or above the video. A saved position (textPos) replaces it.
  const autoTextX = isCanvasLayout ? defaultTextX : (textDragPos ? textDragPos.x : defaultTextX)
  const autoTextY = isRedditLayout ? blurPlaces.textY : isTwitchLayout ? twitchTextY(textBlockHeight, STAGE_H, twitch.variant, twitch.split) : isSpeakerLayout ? speakerTextY(textBlockHeight, STAGE_H) : isDuoLayout ? splitTextY(textBlockHeight, STAGE_H) : textDragPos ? textDragPos.y : defaultTextY
  const baseTextX = textPos ? blockLeftFromAnchor(textPos.ax, textBlockW, alignForPos) : autoTextX
  const baseTextY = textPos ? (textPos.f && blurPlaces ? textTopAboveVideo(textPos.top, blurPlaces.videoY, BLUR_TEXT_VIDEO_GAP, textBlockHeight) : textPos.top) : autoTextY
  const textX = clampBlockLeft(baseTextX + textOffsetX, textBlockW, textVisW, alignForPos, STAGE_W, 0)
  const textY = clamp(baseTextY + textOffsetY, 12, STAGE_H - textBlockHeight - 12)
  const ttx = { x: textX, y: textY, w: textBlockW }

  const caption2Place = bottomTextPlacement(format)
  const caption2DefaultX = isCanvasLayout
    ? (STAGE_W - caption2BlockW) / 2
    : caption2Align === 'left'
      ? frameL
      : caption2Align === 'right'
        ? frameL + frameW - caption2BlockW
        : frameL + frameW / 2 - caption2BlockW / 2
  const caption2DefaultY = caption2Place === 'stage-bottom'
    ? STAGE_H * (1 - TWITCH_BOTTOM_TEXT_MARGIN) - caption2BlockHeight
    : frameT + frameH + (caption2Place === 'under-video' ? BLUR_TEXT_VIDEO_GAP : SUBTITLE_VIDEO_GAP)
  const caption2BaseX = caption2DragPos ? caption2DragPos.x : caption2DefaultX
  const caption2BaseY = caption2DragPos ? caption2DragPos.y : caption2DefaultY
  const caption2X = clamp(caption2BaseX, 12, STAGE_W - caption2BlockW - 12)
  const caption2Y = clamp(caption2BaseY + caption2OffsetY, 12, STAGE_H - caption2BlockHeight - brandWatermarkDrawSize - 28)
  const caption2Transform = { x: caption2X, y: caption2Y, w: caption2BlockW }
  // The account-name watermark's frame: the visible video, ending above the bottom text if that
  // sits over the video.
  const accountWatermarkFrame = watermarkFrameAbove({ x: frameL, y: frameT, w: frameW, h: frameH }, caption2Shown ? caption2Y : null)

  // Sound effects in the preview, on the same per-frame clock: each sound starts when playback
  // crosses its time, like in the download. A seek or a pause stops them; a jump forward doesn't
  // replay everything it skipped.
  const sfxPlayerRef = useRef(null)
  if (!sfxPlayerRef.current) sfxPlayerRef.current = createSoundEffectsPlayer()
  const liveSfxRef = useRef([])
  liveSfxRef.current = SOUND_EFFECTS_ENABLED && sfxEnabled ? sfx : []
  useEffect(() => {
    const player = sfxPlayerRef.current
    // Phones only allow sound after a tap: the first tap anywhere unlocks it (and loads the sounds).
    const unlock = () => player.unlock()
    window.addEventListener('pointerdown', unlock, { capture: true })
    window.addEventListener('keydown', unlock, { capture: true })
    let frame = 0
    let lastTime = null
    const tick = () => {
      const video = videoRef.current
      if (video) {
        const time = video.currentTime
        if (video.paused || video.seeking) {
          if (player.isPlaying()) player.stopAll()
          // Just before the paused spot, so a sound placed exactly there plays when it resumes.
          lastTime = video.paused ? time - 0.001 : null
        } else {
          let from = lastTime
          // Looping back to the start plays the opening sounds again; any other jump back is a seek.
          if (from != null && time < from) from = time < 0.3 ? -0.001 : null
          if (from != null && time - from < 0.5) {
            for (const effect of liveSfxRef.current) {
              const { start, offset } = soundTiming(effect)
              if (start > from && start <= time) player.play(effect.sound, offset + (time - start))
            }
          } else if (from != null) {
            player.stopAll()
          }
          lastTime = time
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointerdown', unlock, { capture: true })
      window.removeEventListener('keydown', unlock, { capture: true })
      player.stopAll()
    }
  }, [])
  useEffect(() => () => sfxPlayerRef.current?.close(), [])

  // Progress bar preview: the fill follows playback every frame, set directly on the element so
  // the editor doesn't re-render 60 times a second.
  const progressFillRef = useRef(null)
  // The riding emoji follows the fill's end, kept inside the video at the start and end (as in the
  // download). Reads the video frame's current width from a ref, updated on every render.
  const progressTipRef = useRef(null)
  const progressFrameWidthRef = useRef(0)
  progressFrameWidthRef.current = frameW
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const video = videoRef.current
      const fill = progressFillRef.current
      const tip = progressTipRef.current
      if (video && (fill || tip)) {
        const fraction = video.duration > 0 ? Math.min(1, Math.max(0, video.currentTime / video.duration)) : 0
        if (fill) fill.style.transform = `scaleX(${fraction})`
        if (tip) {
          const width = progressFrameWidthRef.current
          const x = Math.min(Math.max(width * fraction - TIP_EMOJI_SIZE / 2, 0), width - TIP_EMOJI_SIZE)
          tip.style.transform = `translateX(${x}px)`
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  // Default logo width is one-third of the cropped video's own width, not a fixed pixel
  // size, so it scales sensibly with the crop/ratio instead of looking oversized or tiny.
  // Height follows the logo's own aspect ratio (logoAspect) rather than forcing a square
  // box — a square box let object-fit: contain letterbox non-square logos, which visually
  // separated the logo from the video even when the box itself sat right at the gap.
  const logoWidth = Math.round((frameW / 3) * logoScale)
  const logoHeight = Math.round(logoWidth * logoAspect)
  // Until the logo is dragged, it follows the overlay text: left edge flush with the text
  // block, sitting just above it. Recomputed every render, so it tracks text edits, wrapping
  // and font changes instead of being frozen at whatever the text was when it was uploaded.
  // Aligned by the logo's visible pixels, not its (possibly padded) image box.
  // Left edge = the cropped video's left side, which is where the overlay text starts.
  const logoAutoX = frameL - logoBounds.l * logoWidth
  const logoAutoY = textY - LOGO_TEXT_GAP - logoBounds.b * logoHeight
  // The box may hang off the stage by its transparent margin, as long as the visible part fits.
  const logoLeft = clamp(logoX ?? logoAutoX, -logoBounds.l * logoWidth, STAGE_W - logoWidth)
  const logoTop = clamp(logoY ?? logoAutoY, -logoBounds.t * logoHeight, STAGE_H - logoHeight)

  const clipUrl = clip ? assetUrl(clip.clip_url) : ''
  const shouldShadowText = bgType === 'blur' && textStyle === 'plain' && !isDarkHexColor(textColor)
  // Same rule for the second text (the export computes it the same way).
  const caption2Shadow = bgType === 'blur' && caption2StyleEff === 'plain' && !isDarkHexColor(caption2Color)

  const stageBg =
    bgType === 'black'
      ? '#0f1116'
      : bgType === 'white'
        ? '#ffffff'
        : bgType === 'custom'
          ? bgCustomColor
          : '#0f1116'

  const toggleMobileSheet = useCallback(() => {
    setMobileSheet(prev => (prev === 'full' ? 'mid' : prev === 'peek' ? 'mid' : 'full'))
  }, [])

  const handleSheetKeyDown = useCallback((event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggleMobileSheet()
  }, [toggleMobileSheet])

  const startMobileSheetDrag = useCallback((event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return

    const startY = event.clientY
    const modes = ['peek', 'mid', 'full']
    const startMode = mobileSheet
    const startIndex = Math.max(0, modes.indexOf(startMode))
    sheetDragRef.current = { startY, startMode }

    const modeForDelta = delta => {
      if (delta < -56) return modes[Math.min(modes.length - 1, startIndex + 1)]
      if (delta > 56) return modes[Math.max(0, startIndex - 1)]
      return startMode
    }

    const handleMove = moveEvent => {
      if (moveEvent.cancelable) moveEvent.preventDefault()
      setMobileSheet(modeForDelta(moveEvent.clientY - startY))
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleCancel)
      sheetDragRef.current = null
    }

    const handleUp = upEvent => {
      const delta = upEvent.clientY - startY
      if (Math.abs(delta) < 10) {
        toggleMobileSheet()
      } else {
        setMobileSheet(modeForDelta(delta))
      }
      cleanup()
    }

    const handleCancel = () => {
      setMobileSheet(startMode)
      cleanup()
    }

    window.addEventListener('pointermove', handleMove, { passive: false })
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleCancel)
  }, [mobileSheet, toggleMobileSheet])

  const goBack = async () => {
    // Closing used to navigate immediately, with nothing waiting on the
    // autosave that was supposed to have captured the edit — the debounced
    // save gets cancelled by this very unmount, and the fallback fire-and-
    // forget save on unmount can't block navigation. That raced Projects'
    // own fetch on the very next mount, and losing that race is what made
    // edits look like they silently never saved. Awaiting the flush HERE
    // means the save's round trip is done before Projects can even start
    // asking for data, so there's no race left to lose.
    await flushAutosave()
    const projectId = localStorage.getItem('editClipProjectId')
    if (typeof routeState.returnTo === 'string' && routeState.returnTo.startsWith('/')) {
      navigate(routeState.returnTo)
    } else if (window.history.length > 1) {
      navigate(-1)
    } else if (projectId) {
      navigate(`/projects/${projectId}`)
    } else {
      navigate('/projects')
    }
  }

  const openClip = target => {
    if (!target) return
    // Same rule as Projects' Edit button: storage is the reload fallback, the
    // route state is the transport. An unguarded write here used to be able to
    // stop the next/previous clip buttons working for the same reasons.
    try {
      localStorage.setItem('editClip', JSON.stringify(target))
      localStorage.setItem('editClipList', JSON.stringify(clipList))
    } catch { /* route state below carries it regardless */ }
    navigate(`/editor/${getClipIdValue(target)}`, {
      state: { clip: target, clipList, projectId: routeState.projectId, returnTo: routeState.returnTo },
    })
  }

  // Window resizing helper. On mobile we IGNORE height-only changes (the address
  // bar / keyboard toggling) so the stage never jitters; we only care about width
  // (and orientation, which changes width). Desktop tracks both.
  useEffect(() => {
    const onResize = () => {
      setWindowSize(prev => {
        const w = window.innerWidth
        const h = window.innerHeight
        const isMobile = w <= 768
        // Ignore small height-only wiggles on mobile (address bar). Big height jumps
        // (orientation) also change width, so those still pass through.
        if (isMobile && w === prev.w && Math.abs(h - prev.h) < 160) return prev
        return { w, h }
      })
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  // Measure the preview pane and fit the stage to it (stable against address-bar noise).
  useEffect(() => {
    const el = previewPaneRef.current
    if (!el) return undefined
    const measure = () => {
      const rect = el.getBoundingClientRect()
      setPaneSize(prev => {
        const w = Math.round(rect.width)
        const h = Math.round(rect.height)
        if (prev && Math.abs(prev.w - w) < 2 && Math.abs(prev.h - h) < 2) return prev
        return { w, h }
      })
    }
    measure()
    let ro
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure)
      ro.observe(el)
    }
    return () => { if (ro) ro.disconnect() }
  }, [])

  // Initialization/Reload watcher
  useEffect(() => {
    const nextState = buildEditorState(clipId, routeState, serverClip)
    setEditorState(nextState)
    // Restore every saved edit from the clip's editor_payload (falls back to defaults
    // / the raw generation when a clip has never been edited).
    const nep = nextState.clip?.editor_payload || {}
    setRatio(inferClipRatio(nextState.clip, routeState))
    const restoredBgType = nep.bgType ?? routeState.bgType ?? nextState.clip?.background_type ?? 'black'
    const restoredBgColor = nep.bgCustomColor ?? routeState.bgColor ?? nextState.clip?.background_color ?? '#111827'
    setBgType(restoredBgType)
    setBgCustomColor(restoredBgColor)
    setBlurStrength(nep.blurStrength ?? (routeState.blurOpacity !== undefined ? Math.round(routeState.blurOpacity * 100) : 42))
    setVtx(nep.vtx ?? { ox: 0, oy: 0, scale: 1 })
    setBlurShape(nep.blurShape ?? 'auto')
    // The clip may only arrive from the server after the editor opened: take its format (and facecam) from the loaded clip.
    setFormat(clipFormat(nep, nextState.clip))
    setTwitch(sanitizeTwitch(nep.twitch ?? nextState.clip?.twitch))
    setSpeaker(sanitizeSpeakerChoice(nep.speaker ?? nextState.clip?.speaker))
    setSplit2(sanitizeSplitChoice(nep.split2 ?? nextState.clip?.split2))
    setCanvasId(canvasNormalize(nep.canvas ?? nextState.clip?.canvas))
    setAutoChoice(nep.autoFormat === 'speaker' || nep.autoFormat === 'split2' ? nep.autoFormat : null)
    setCropInsets(nep.cropInsets ?? { l: 0, t: 0, r: 0, b: 0 })
    setTextDragPos(nep.textDragPos ?? null)
    setTextPos(validTextPos(nep.textPos))
    setVideoDragPos(nep.videoDragPos ?? null)
    setCustomText(cleanOverlayText(nep.customText ?? nextState.clip?.overlay_texts?.[0] ?? nextState.clip?.hook ?? ''))
    setHighlightWords(Array.isArray(nep.highlightWords) ? nep.highlightWords : [])
    setCustomHighlightWords(Array.isArray(nep.customHighlightWords) ? nep.customHighlightWords : null)
    openedTextRef.current = cleanOverlayText(nep.customText ?? nextState.clip?.overlay_texts?.[0] ?? nextState.clip?.hook ?? '')
    setRedWordsChoice(typeof nep.redWords === 'boolean' ? nep.redWords : null)
    setTextHidden(nep.textHidden ?? false)
    setTextAlign(nep.textAlign ?? nextState.clip?.text_align ?? 'left')
    setTextAlignSet(Boolean(nep.textAlignSet))
    setFontKey(nep.fontKey ?? nextState.clip?.font_key ?? DEFAULT_OVERLAY_FONT)
    setTextStyle(nep.textStyle ?? 'plain')
    setTextStyleSet(Boolean(nep.textStyleSet))
    setBoxColor(/^#[0-9a-f]{6}$/i.test(String(nep.boxColor || '')) ? nep.boxColor : '')
    setTextColorSet(Boolean(nep.textColorSet))
    // Contrast-aware default: on a white/light background start with dark text so it's
    // never white-on-white. A saved textColor (user's own pick) still wins. Setting it
    // here (not just in the separate bgType effect) avoids an effect-ordering race that
    // left the text white on load.
    const autoTextColor = (restoredBgType === 'white' || (restoredBgType === 'custom' && isLightHexColor(restoredBgColor)))
      ? '#000000'
      : '#ffffff'
    setTextColor(nep.textColor ?? autoTextColor)
    setFontSize(savedFontSize(nep, nextState.clip))
    setFontSizeSet(Boolean(nep.fontSizeSet))
    setTextWidthPercent(savedTextWidthPercent(nep))
    setTextOffsetX(nep.textOffsetX ?? 0)
    setTextOffsetY(nep.textOffsetY ?? 0)
    setVolume(nep.volume ?? DEFAULT_EXPORT_VOLUME)
    setSfx(cleanSoundEffects(nep.sfx))
    setSfxEnabled(nep.sfxEnabled ?? true)
    setAutoEdit(nep.autoEdit ?? null)
    setAutoEditOn(nep.autoEditOn ?? true)
    logoIsDefaultMarkerRef.current = nep.logo === DEFAULT_LOGO_SENTINEL
    setLogo(resolveLogoValue(nep.logo) || null)
    setLogoScale(savedLogoScale(nep))
    setLogoScaleSet(Boolean(nep.logoScaleSet))
    setLogoX(nep.logoX ?? null)
    setLogoY(nep.logoY ?? null)
    setBrandWatermarkText(nep.watermarkText ?? '')
    setBrandWatermarkColor(nep.watermarkColor ?? '#ffffff')
    setBrandWatermarkFontSize(nep.watermarkFontSize ?? 20)
    setCaptionsUserSet(Boolean(nep.captionsUserSet))
    setCaptionKit(captionKitFromEdits(nep))
    setKeyWordColorChoice(isKeyWordColorId(nep.keyWordColor) ? nep.keyWordColor : null)
    setEnableCaptions(nep.captionsUserSet ? (nep.enableCaptions ?? true) : true)
    setProgressBar(nep.progressBar ?? false)
    setProgressBarColor(nep.progressBarColor ?? DEFAULT_HIGHLIGHT_COLOR)
    setProgressEmoji(nep.progressEmoji ?? '')
    setEnhance(nep.enhanceVideo === true)
    setFollowOff(nep.followOff === true)
    setVariationChoice(isVariationLevel(nep.variation) ? nep.variation : undefined)
    setCaptionText(nep.captionText ?? nextState.clip?.clip_caption ?? '')
    // Caption 2 was the one field this watcher never restored — unreachable
    // today since nothing calls openClip/prevClip/nextClip yet, but the moment
    // a clip switcher gets wired to them, clip A's Caption 2 would silently
    // carry into clip B's session and could get saved onto the wrong clip.
    setCaption2Text(nep.caption2Text ?? '')
    setCaption2Align(savedCaption2Align(nep))
    setCaption2AlignSet(Boolean(nep.caption2AlignSet))
    setCaption2Color(nep.caption2Color ?? ((restoredBgType === 'white' || (restoredBgType === 'custom' && isLightHexColor(restoredBgColor))) ? '#000000' : '#ffffff'))
    setCaption2FontSize(savedCaption2FontSize(nep, nextState.clip))
    setCaption2FontSizeSet(Boolean(nep.caption2FontSizeSet))
    setCaption2Style(nep.caption2Style ?? 'plain')
    setCaption2StyleSet(Boolean(nep.caption2StyleSet))
    setCaption2OffsetY(nep.caption2OffsetY ?? 0)
    setCaption2DragPos(nep.caption2DragPos ?? null)
    setPlaying(false)
    setCurrentTime(0)
    setVideoReady(false)
    setForegroundPlaying(false)
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.currentTime = 0
    }
    if (bgVideoRef.current) {
      bgVideoRef.current.pause()
      bgVideoRef.current.currentTime = 0
    }
  }, [clipId, routeState, serverClip])

  // Picking a ratio moves the cropped frame. The logo and the subtitle follow that frame like
  // the overlay text does, so a position dragged (or saved) against the old frame is dropped and
  // they return to their defaults relative to the new one. Done here rather than in an effect on
  // `ratio` so restoring a saved clip can never wipe its saved positions.
  const changeRatio = useCallback(nextRatio => {
    setRatio(nextRatio)
    // The text and video drags belong to the old frame too.
    setTextDragPos(null)
    setTextPos(null)
    setVideoDragPos(null)
    setLogoX(null)
    setLogoY(null)
  }, [])

  // Drag overrides are reset in changeRatio, not in an effect on `ratio`: that
  // effect also ran when the editor opened and wiped the clip's saved text and
  // video positions every time, which the next autosave then made permanent.

  useEffect(() => {
    // Auto-contrast: a white or light background needs dark text; anything else
    // flips back to white (unless the user picked a specific color themselves).
    if (bgType === 'white' || (bgType === 'custom' && isLightHexColor(bgCustomColor))) {
      setTextColor('#000000')
    } else if (textColor === '#000000' || textColor === '#111827') {
      setTextColor('#ffffff')
    }
  }, [bgType, bgCustomColor])

  // ── AUDIBLE WEB BOOSTER VOLUME WORKFLOWS (WEB AUDIO API) ──
  // - Purpose: Allows increasing audio volume beyond 100% (boosts up to 200%) directly inside browser elements.
  const initAudioContext = () => {
    if (!videoRef.current || audioCtxRef.current) return
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext
      if (!AudioContext) return

      const ctx = new AudioContext()
      const gain = ctx.createGain()
      const source = ctx.createMediaElementSource(videoRef.current)
      source.connect(gain)
      gain.connect(ctx.destination)

      audioCtxRef.current = ctx
      gainNodeRef.current = gain
      sourceNodeRef.current = source
    } catch (e) {
      console.warn("Failed to initialize Web Audio API for volume boost:", e)
    }
  }

  useEffect(() => {
    const v = videoRef.current
    if (!v) return

    if (volume > 1.0) {
      if (!audioCtxRef.current) {
        initAudioContext()
      }
      if (audioCtxRef.current && gainNodeRef.current) {
        if (audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume()
        }
        v.volume = 1.0
        gainNodeRef.current.gain.value = volume // Sets amplified gain
      } else {
        v.volume = clamp(volume, 0, 1)
      }
    } else {
      v.volume = volume
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = 1.0
      }
    }

    if (bgVideoRef.current) bgVideoRef.current.volume = 0
  }, [volume])

  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => { })
      }
    }
  }, [])

  // ── REDO SUBTITLES ──
  // Transcribes this clip again with the current (more accurate) model, for clips made before it.
  // The server does it in the background; this polls until it's done, then reloads the words.
  const [redoState, setRedoState] = useState('idle') // 'idle' | 'running' | 'done' | 'failed'
  const [redoError, setRedoError] = useState('')
  const redoTimerRef = useRef(null)
  const pollRedo = useCallback((targetClipId) => {
    clearTimeout(redoTimerRef.current)
    redoTimerRef.current = setTimeout(() => {
      api.get(`/clips/${targetClipId}/captions/redo`)
        .then(response => {
          const status = response.data?.status
          if (status === 'running') { pollRedo(targetClipId); return }
          if (status === 'done') {
            setRedoState('done')
            setCaptionRetry(count => count + 1)
          } else if (status === 'failed') {
            setRedoState('failed')
            setRedoError(response.data?.error || 'Could not redo the subtitles')
          } else {
            setRedoState('idle')
          }
        })
        .catch(() => pollRedo(targetClipId))
    }, 3000)
  }, [])
  const redoSubtitles = () => {
    const targetClipId = getClipIdValue(clip)
    if (!targetClipId || redoState === 'running') return
    setRedoState('running')
    setRedoError('')
    api.post(`/clips/${targetClipId}/captions/redo`)
      .then(() => pollRedo(targetClipId))
      .catch(error => {
        setRedoState('failed')
        setRedoError(error?.response?.data?.detail || error?.message || 'Could not redo the subtitles')
      })
  }
  // A redo started before this editor opened (or before a reload) is picked up again.
  const redoClipId = clip ? getClipIdValue(clip) : null
  useEffect(() => {
    if (!redoClipId) return undefined
    setRedoState('idle')
    api.get(`/clips/${redoClipId}/captions/redo`)
      .then(response => {
        if (response.data?.status === 'running') { setRedoState('running'); pollRedo(redoClipId) }
      })
      .catch(() => {})
    return () => clearTimeout(redoTimerRef.current)
  }, [redoClipId, pollRedo])

  // ── SUBTITLE TIMINGS QUERY ──
  useEffect(() => {
    if (!enableCaptions || !clip || !subtitlesOpened) return
    const targetClipId = getClipIdValue(clip)
    if (!targetClipId) return
    let alive = true
    setCaptionLoading(true)
    setCaptionError('')
    api.get(`/clips/${targetClipId}/captions`)
      .then(response => {
        if (!alive) return
        const words = Array.isArray(response.data?.words) ? response.data.words : []
        setCaptionWords(words.filter(item => item?.word))
      })
      .catch(error => {
        if (!alive) return
        setCaptionWords([])
        // Say why, instead of the silent "no timings" that made a failure look like a clip with no speech.
        setCaptionError(error?.response?.data?.detail || error?.message || 'Could not load subtitles')
      })
      .finally(() => {
        if (alive) setCaptionLoading(false)
      })
    return () => {
      alive = false
    }
  }, [clip, enableCaptions, captionRetry, subtitlesOpened])
  useEffect(() => { if (tab === 'subtitles') setSubtitlesOpened(true) }, [tab])

  // Playback sync watcher: foreground cropped video is the master, blurred background is only a slave layer.
  useEffect(() => {
    const main = videoRef.current
    const bg = bgVideoRef.current
    if (!main) return

    if (!playing) {
      main.pause()
      bg?.pause()
      setForegroundPlaying(false)
      return
    }

    let cancelled = false

    const startPlayback = async () => {
      try {
        setForegroundPlaying(false)

        if (bg) {
          bg.pause()
          syncBackgroundVideoToMain(true)
        }

        if (audioCtxRef.current?.state === 'suspended') {
          audioCtxRef.current.resume()
        }

        await main.play()
        if (cancelled) return

        const startBackgroundAfterForegroundFrame = () => {
          if (cancelled) return
          setForegroundPlaying(true)

          if (bg && bgType === 'blur') {
            syncBackgroundVideoToMain(true)
            bg.play().catch(() => { })
          }
        }

        if (typeof main.requestVideoFrameCallback === 'function') {
          main.requestVideoFrameCallback(startBackgroundAfterForegroundFrame)
        } else {
          requestAnimationFrame(() => requestAnimationFrame(startBackgroundAfterForegroundFrame))
        }
      } catch {
        if (!cancelled) {
          setPlaying(false)
          setForegroundPlaying(false)
        }
      }
    }

    startPlayback()

    return () => {
      cancelled = true
    }
  }, [bgType, playing, syncBackgroundVideoToMain])

  useEffect(() => {
    if (bgType !== 'blur') return
    const main = videoRef.current
    const bg = bgVideoRef.current
    if (!main || !bg) return

    const sync = () => {
      syncBackgroundVideoToMain()
    }

    const hideBackgroundUntilForegroundContinues = () => {
      setForegroundPlaying(false)
      bg.pause()
      syncBackgroundVideoToMain(true)
    }

    const showBackgroundAfterForegroundContinues = () => {
      setForegroundPlaying(true)
      syncBackgroundVideoToMain(true)
      if (playing) bg.play().catch(() => { })
    }

    main.addEventListener('timeupdate', sync)
    main.addEventListener('seeked', sync)
    main.addEventListener('seeking', hideBackgroundUntilForegroundContinues)
    main.addEventListener('waiting', hideBackgroundUntilForegroundContinues)
    main.addEventListener('playing', showBackgroundAfterForegroundContinues)

    return () => {
      main.removeEventListener('timeupdate', sync)
      main.removeEventListener('seeked', sync)
      main.removeEventListener('seeking', hideBackgroundUntilForegroundContinues)
      main.removeEventListener('waiting', hideBackgroundUntilForegroundContinues)
      main.removeEventListener('playing', showBackgroundAfterForegroundContinues)
    }
  }, [bgType, playing, syncBackgroundVideoToMain])


  // Twitch: the facecam panel's video follows the main (gameplay) video: same play / pause, same position.
  useEffect(() => {
    if (!isTwitchLayout && !isDuoLayout) return undefined
    const main = videoRef.current
    const cam = camVideoRef.current
    if (!main || !cam) return undefined
    cam.muted = true
    const align = force => {
      const target = main.currentTime || 0
      if (force || Math.abs((cam.currentTime || 0) - target) > 0.08) {
        try { cam.currentTime = target } catch { /* the next event catches up */ }
      }
    }
    const onTime = () => align(false)
    const onSeek = () => align(true)
    const onPlay = () => { align(true); cam.play().catch(() => { }) }
    const onPause = () => { cam.pause(); align(true) }
    main.addEventListener('timeupdate', onTime)
    main.addEventListener('seeked', onSeek)
    main.addEventListener('playing', onPlay)
    main.addEventListener('pause', onPause)
    main.addEventListener('waiting', onPause)
    align(true)
    if (!main.paused) cam.play().catch(() => { })
    return () => {
      main.removeEventListener('timeupdate', onTime)
      main.removeEventListener('seeked', onSeek)
      main.removeEventListener('playing', onPlay)
      main.removeEventListener('pause', onPause)
      main.removeEventListener('waiting', onPause)
    }
  }, [isTwitchLayout, isDuoLayout, clipId, videoReady])

  // Speaker: ask the clip engine to follow the face (once per clip; the answer is remembered), then keep the video's box moving with
  // the track while it plays: one update per decoded frame, written straight to the element so the editor does not re-render 30 times a second.
  useEffect(() => {
    if (!(isSpeakerLayout || isDuoLayout) || !clipId) return undefined
    let alive = true
    setFaceTrack(prev => (prev.track ? prev : { status: 'loading', track: null }))
    fetchFaceTrack(clipId, canvasEff, null, fillCropTag).then(track => { if (alive && autoClip && !autoChoice && (track?.auto_format === 'speaker' || track?.auto_format === 'split2')) setFormat(track.auto_format); if (alive) setFaceTrack(track ? { status: track.found ? 'ready' : 'noface', track } : { status: 'failed', track: null }) })
    return () => { alive = false }
  }, [isSpeakerLayout, isDuoLayout, clipId, canvasEff, autoClip, autoChoice, fillCropTag])
  useEffect(() => {
    if (!isSpeakerLayout || speaker.follow !== 'speakers' || !clipId) return undefined
    let alive = true
    setSpeakerSwitch(prev => (prev.data ? prev : { status: 'loading', data: null, code: '', detail: '' }))
    fetchSpeakerSwitch(clipId, canvasEff, fillCropTag).then(result => { if (alive) setSpeakerSwitch(result.switch ? { status: 'ready', data: result.switch, code: '', detail: '' } : { status: 'error', data: null, code: result.error.code, detail: result.error.detail }) })
    return () => { alive = false }
  }, [isSpeakerLayout, speaker.follow, clipId, canvasEff, fillCropTag])
  useEffect(() => {
    if (!isSpeakerLayout || speakerBars) return undefined
    const video = videoRef.current
    const wrap = speakerMediaRef.current
    if (!video || !wrap) return undefined
    let stopped = false
    let handle = 0
    const apply = () => { wrap.style.left = `${-speakerStage(speakerGraph, twitchSrcW, twitchSrcH, STAGE_W, video.currentTime || 0, canvasAspect).offX}px` }
    const tick = () => {
      if (stopped) return
      apply()
      handle = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick)
    }
    tick()
    video.addEventListener('seeked', apply)
    video.addEventListener('timeupdate', apply)
    return () => {
      stopped = true
      if (video.cancelVideoFrameCallback && handle) { try { video.cancelVideoFrameCallback(handle) } catch { /* gone */ } } else cancelAnimationFrame(handle)
      video.removeEventListener('seeked', apply)
      video.removeEventListener('timeupdate', apply)
    }
  }, [isSpeakerLayout, speakerBars, speakerGraph, twitchSrcW, twitchSrcH, videoReady, clipId, canvasAspect])

  // Twitch (R163): ask the engine where the action is (the camera box ignored) whenever "Follow the action" is on; debounced, because moving the
  // camera box changes the question.
  useEffect(() => {
    if (!twitchFollowOn || !clipId) { setActionTrack(prev => (prev.status === 'idle' ? prev : { status: 'idle', track: null })); return undefined }
    let alive = true
    setActionTrack(prev => (prev.track ? prev : { status: 'loading', track: null }))
    const id = setTimeout(() => {
      fetchActionTrack(clipId, JSON.parse(twitchCamKey)).then(track => {
        if (alive) setActionTrack(gameTrackFromEngine(track) ? { status: 'ready', track } : { status: track ? 'still' : 'failed', track: null })
      })
    }, 600)
    return () => { alive = false; clearTimeout(id) }
  }, [twitchFollowOn, clipId, twitchCamKey])

  // The gameplay picture moves with the track while the video plays or is scrubbed (written straight to the element, once per decoded frame).
  const twitchMoves = isTwitchLayout && Boolean(twitchEff.gt)
  useEffect(() => {
    if (!twitchMoves) return undefined
    const video = videoRef.current
    const wrap = speakerMediaRef.current
    if (!video || !wrap) return undefined
    let stopped = false
    let handle = 0
    const apply = () => {
      const st = twitchStage(twitchEff, twitchSrcW, twitchSrcH, STAGE_W / EXPORT_W, canvasEff, video.currentTime || 0)
      wrap.style.left = `${-st.gameMedia.offX}px`
      wrap.style.top = `${-st.gameMedia.offY}px`
    }
    const tick = () => {
      if (stopped) return
      apply()
      handle = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick)
    }
    tick()
    video.addEventListener('seeked', apply)
    video.addEventListener('timeupdate', apply)
    return () => {
      stopped = true
      if (video.cancelVideoFrameCallback && handle) { try { video.cancelVideoFrameCallback(handle) } catch { /* gone */ } } else cancelAnimationFrame(handle)
      video.removeEventListener('seeked', apply)
      video.removeEventListener('timeupdate', apply)
    }
  }, [twitchMoves, twitchEff, twitchSrcW, twitchSrcH, canvasEff, EXPORT_W, videoReady, clipId])

  // Podcast split (R159): each panel follows its own person. While the video plays (or is scrubbed) both panels' pictures move with the tracks,
  // written straight to the elements (one update per decoded frame) like the Speaker preview does.
  const duoMoves = isDuoLayout && Boolean(duoGraph?.ta || duoGraph?.tb)
  useEffect(() => {
    if (!duoMoves) return undefined
    const video = videoRef.current
    const cam = camBoxRef.current
    const wrap = speakerMediaRef.current
    if (!video || !cam || !wrap) return undefined
    let stopped = false
    let handle = 0
    const apply = () => {
      const st = splitStage(duoGraph, twitchSrcW, twitchSrcH, STAGE_W / EXPORT_W, video.currentTime || 0, canvasEff)
      cam.style.left = `${-st.topMedia.offX}px`
      cam.style.top = `${-st.topMedia.offY}px`
      wrap.style.left = `${-st.botMedia.offX}px`
      wrap.style.top = `${-st.botMedia.offY}px`
    }
    const tick = () => {
      if (stopped) return
      apply()
      handle = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick)
    }
    tick()
    video.addEventListener('seeked', apply)
    video.addEventListener('timeupdate', apply)
    return () => {
      stopped = true
      if (video.cancelVideoFrameCallback && handle) { try { video.cancelVideoFrameCallback(handle) } catch { /* gone */ } } else cancelAnimationFrame(handle)
      video.removeEventListener('seeked', apply)
      video.removeEventListener('timeupdate', apply)
    }
  }, [duoMoves, duoGraph, twitchSrcW, twitchSrcH, videoReady, clipId, canvasEff, EXPORT_W])

  // ── MOUSE MOUSE-DOWN DRAG HANDLERS (THE SNAP ENGINE) ──
  // - SNAP_THRESHOLD: Snapping range in pixels.
  // - Center Snap: If center of coordinates aligns close to page center (within 8px), pulls it to perfect alignment and flashes a blue guideline.
  const SNAP_THRESHOLD = 8

  // Shared pointer-drag binder. Pointer Events unify mouse, touch, and pen in one
  // API (PointerEvent has the same clientX/clientY as MouseEvent), so this single
  // helper is what makes every draggable element in the editor work with a finger
  // on mobile, not just a mouse cursor on desktop. Pointer capture keeps tracking
  // the same finger/cursor even if it moves fast or briefly leaves the element.
  const bindPointerDrag = useCallback((e, onMove, onUp) => {
    const pointerId = e.pointerId
    const target = e.currentTarget
    try { target.setPointerCapture?.(pointerId) } catch { /* unsupported */ }

    const move = (mv) => {
      if (mv.pointerId !== pointerId) return
      onMove(mv)
    }
    const up = (mv) => {
      if (mv.pointerId !== pointerId) return
      try { target.releasePointerCapture?.(pointerId) } catch { /* unsupported */ }
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
      onUp()
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
  }, [])

  // Tracks whether a 2-finger pinch is currently controlling the video box, so a
  // lingering single-finger drag from the first touch becomes a no-op while the
  // pinch (started by the 2nd finger) takes over.
  const pinchActiveRef = useRef(false)
  const pinchStateRef = useRef(null)

  // R164: dragging a Podcast split panel moves that person's box over the source (the picture follows the finger). Both boxes are pinned where they are
  // at that moment and the panels stop following their people (still), so nothing jumps and the picture stays where it was put.
  const startDuoDrag = useCallback((e, which) => {
    if (!isDuoLayout || !duoPanels) return
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const rects = duoPanelRects(duoGraph, twitchSrcW, twitchSrcH, canvasEff, videoRef.current?.currentTime || 0)
    const boxOf = r => [r.x, r.y, r.w, r.h]
    const start = { top: boxOf(rects.top), bottom: boxOf(rects.bottom) }
    const media = which === 'top' ? duoPanels.topMedia : duoPanels.botMedia
    bindPointerDrag(e, (mv) => {
      const next = dragDuoPanel(start, which, (mv.clientX - startX) / stageScale / media.w, (mv.clientY - startY) / stageScale / media.h)
      setSplit2(prev => sanitizeSplitChoice({ ...prev, a: prev.swap ? next.bottom : next.top, b: prev.swap ? next.top : next.bottom, still: true }))
    }, () => {})
  }, [isDuoLayout, duoPanels, duoGraph, twitchSrcW, twitchSrcH, canvasEff, stageScale, bindPointerDrag])

  const startVideoDrag = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    setTab('canvas')
    // R158: the picture can be moved by hand in every format. In the fill formats a drag moves what the panel shows (the crop window moves the
    // other way, so the picture follows the finger): Twitch gameplay -> focusX / focusY, Speaker follow -> a held position and the up / down pan.
    if (isTwitchLayout) {
      const startX = e.clientX
      const startY = e.clientY
      const game = twitchStage(twitchEff, twitchSrcW, twitchSrcH, STAGE_W / EXPORT_W, canvasEff, videoRef.current?.currentTime || 0).game   // where the window is right now (it may be following the action)
      const sx = twitchPanels.gamePanel.w / game.w
      const sy = twitchPanels.gamePanel.h / game.h
      const fx0 = (game.x + game.w / 2) / twitchSrcW
      const fy0 = (game.y + game.h / 2) / twitchSrcH
      bindPointerDrag(e, (mv) => {
        const dx = (mv.clientX - startX) / stageScale
        const dy = (mv.clientY - startY) / stageScale
        // from where the panel really is now (the automatic placement keeps the gameplay window off the facecam), so the first drag does not jump
        setTwitch(prev => sanitizeTwitch({ ...prev, focusX: fx0 - dx / (sx * twitchSrcW), focusY: fy0 - dy / (sy * twitchSrcH), gameFollow: false, gameManual: true }))
      }, () => {})
      return
    }
    if (isSpeakerLayout && !speakerBars) {
      const startX = e.clientX
      const startY = e.clientY
      const g = speakerBox.geo
      const scale = speakerBox.scale
      const x0 = speakerBox.offX / scale
      const panY0 = speaker.panY || 0
      bindPointerDrag(e, (mv) => {
        const dxSrc = (mv.clientX - startX) / stageScale / scale
        const dySrc = (mv.clientY - startY) / stageScale / scale
        setSpeaker(prev => sanitizeSpeakerChoice({
          ...prev,
          ...(Math.abs(dxSrc) > 2 ? { follow: 'lock', lockX: clamp((x0 - dxSrc + g.w / 2) / twitchSrcW, 0, 1) } : {}),
          ...(g.maxY > 1 && Math.abs(dySrc) > 0 ? { panY: clamp(panY0 - dySrc / (g.maxY / 2), -1, 1) } : {}),
        }))
      }, () => {})
      return
    }
    if (isDuoLayout) { startDuoDrag(e, 'bottom'); return }      // R164: the Podcast split's panels are dragged directly (the box picker is still there)
    if (isFillLayout) return
    const startX = e.clientX
    const startY = e.clientY
    const initL = vl
    const initT = vt
    // Blur layout: dragging the video moves the whole text + video stack up or down.
    if (isRedditLayout) {
      // R164: the video moves on its own in every direction (the text stays); it snaps to the middle of the screen like the Meme video does
      const initVx = Number(vtx.vx) || 0
      const initVy = Number(vtx.vy) || 0
      const baseLeft = (STAGE_W - frameW) / 2
      const baseTop = frameT - blurShiftPy
      bindPointerDrag(e, (mv) => {
        let vx = initVx + (mv.clientX - startX) / stageScale
        let vy = initVy + (mv.clientY - startY) / stageScale
        const snap = snapCentre({ cx: baseLeft + vx + frameW / 2, cy: baseTop + vy + frameH / 2, stageW: STAGE_W, stageH: STAGE_H, threshold: SNAP_THRESHOLD })
        vx += snap.dx
        vy += snap.dy
        setVtx(prev => ({ ...prev, vx: Math.round(vx), vy: Math.round(vy) }))
        setSnapLines({ v: snap.v, h: snap.h, show: true })
      }, () => { setSnapLines({ h: false, v: false, show: false }) })
      return
    }

    bindPointerDrag(e, (mv) => {
      if (pinchActiveRef.current) return
      const dx = (mv.clientX - startX) / stageScale
      const dy = (mv.clientY - startY) / stageScale
      let nx = initL + dx
      let ny = initT + dy

      const snap = snapCentre({ cx: nx + vw / 2, cy: ny + vh / 2, stageW: STAGE_W, stageH: STAGE_H, threshold: SNAP_THRESHOLD })
      nx += snap.dx
      ny += snap.dy

      setVideoDragPos({ x: nx, y: ny })
      setSnapLines({ v: snap.v, h: snap.h, show: true })
    }, () => {
      setSnapLines({ h: false, v: false, show: false })
    })
  }, [vl, vt, vw, vh, stageScale, bindPointerDrag, isRedditLayout, isFillLayout, vtx.oy, vtx.vx, vtx.vy, frameW, frameH, frameT, blurShiftPy, isDuoLayout, startDuoDrag, isTwitchLayout, isSpeakerLayout, speakerBars, twitch, twitchPanels, twitchSrcW, twitchSrcH, speaker.panY, speakerBox])

  // R158: dragging the Twitch facecam panel moves the facecam box over the source (the picture follows the finger).
  const startCamDrag = useCallback((e) => {
    if (isDuoLayout && topPanel) { startDuoDrag(e, 'top'); return }
    if (!isTwitchLayout || !topPanel) return
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const base = sanitizeTwitch(twitch).camBox
    const k = topPanel.media.w / twitchSrcW        // stage px per source px
    // R160: a circle / rounded camera floats over the gameplay, so dragging it moves the camera itself (where it sits), not what it shows
    if (isPipVariant(twitch.variant)) {
      const centre = [(topPanel.left + topPanel.w / 2) / STAGE_W, (topPanel.top + topPanel.h / 2) / STAGE_H]
      bindPointerDrag(e, (mv) => {
        const dx = (mv.clientX - startX) / stageScale
        const dy = (mv.clientY - startY) / stageScale
        const snap = snapCentre({ cx: centre[0] * STAGE_W + dx, cy: centre[1] * STAGE_H + dy, stageW: STAGE_W, stageH: STAGE_H, threshold: SNAP_THRESHOLD })
        setTwitch(prev => sanitizeTwitch({ ...prev, pip: [centre[0] + (dx + snap.dx) / STAGE_W, centre[1] + (dy + snap.dy) / STAGE_H] }))
        setSnapLines({ v: snap.v, h: snap.h, show: true })
      }, () => { setSnapLines({ h: false, v: false, show: false }) })
      return
    }
    bindPointerDrag(e, (mv) => {
      const dx = (mv.clientX - startX) / stageScale
      const dy = (mv.clientY - startY) / stageScale
      setTwitch(prev => sanitizeTwitch({ ...prev, camBox: [base[0] - dx / k / twitchSrcW, base[1] - dy / k / twitchSrcH, base[2], base[3]] }))
    }, () => {})
  }, [isTwitchLayout, isDuoLayout, startDuoDrag, topPanel, twitch, twitchSrcW, twitchSrcH, stageScale, bindPointerDrag])

  // 2-finger pinch-to-zoom on the video box. Kept as native touch events (rather
  // than Pointer Events) because detecting "exactly 2 fingers" is directly given
  // by `e.touches.length`, whereas Pointer Events report one pointer per event and
  // would need extra bookkeeping to arrive at the same information.
  const handleVideoTouchStart = useCallback((e) => {
    if (e.touches.length !== 2 || isRedditLayout || (isFillLayout && !isTwitchLayout && !isSpeakerLayout)) return
    e.preventDefault()
    pinchActiveRef.current = true
    if (isFillLayout) {
      // R158: pinch zooms the gameplay panel (Twitch) or the whole picture (Speaker follow)
      const [f1, f2] = e.touches
      pinchStateRef.current = { startDist: Math.hypot(f2.clientX - f1.clientX, f2.clientY - f1.clientY), baseZoom: isTwitchLayout ? (sanitizeTwitch(twitch).gameZoom ?? 1) : (speaker.zoom || 1) }
      return
    }
    setVideoDragPos(null) // hand position control over to vtx for the rest of the gesture
    const [t1, t2] = e.touches
    pinchStateRef.current = {
      startDist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY),
      baseScale: vtx.scale,
      baseVl: vl,
      baseVt: vt,
      baseVw: vw,
      baseVh: vh,
    }
  }, [vtx.scale, vl, vt, vw, vh, isRedditLayout, isFillLayout, isTwitchLayout, isSpeakerLayout, twitch, speaker.zoom])

  const handleVideoTouchMove = useCallback((e) => {
    if (!pinchActiveRef.current || e.touches.length < 2) return
    e.preventDefault()
    const state = pinchStateRef.current
    if (!state || !state.startDist) return
    const [t1, t2] = e.touches
    const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY)
    const ratio = dist / state.startDist
    if (state.baseZoom != null) {
      const zoom = clamp(state.baseZoom * ratio, 1, 3)
      if (isTwitchLayout) setTwitch(prev => sanitizeTwitch({ ...prev, gameZoom: zoom }))
      else setSpeaker(prev => sanitizeSpeakerChoice({ ...prev, zoom }))
      return
    }
    // Uniform zoom only — never independent per axis, so the video can never
    // look stretched/squeezed while pinching.
    const scale = clamp(state.baseScale * ratio, 0.5, 2.6)
    // Zoom around the box's own center (simple, predictable — matches how pinch
    // zoom behaves in most photo/video editors).
    const centerX = state.baseVl + state.baseVw / 2
    const centerY = state.baseVt + state.baseVh / 2
    const newVw = pb.w * scale
    const newVh = pb.h * scale
    setVtx(prev => ({
      ...prev,
      scale,
      ox: (centerX - newVw / 2) - pb.l,
      oy: (centerY - newVh / 2) - pb.t,
    }))
  }, [pb.w, pb.h, pb.l, pb.t, isTwitchLayout])

  const handleVideoTouchEnd = useCallback((e) => {
    if (e.touches.length < 2) {
      pinchActiveRef.current = false
      pinchStateRef.current = null
    }
  }, [])

  // Corner/edge crop-resize handles. dirX in {null,'e','w'} and dirY in
  // {null,'n','s'} pick which edge(s) this handle moves — e.g. the top-right
  // corner handle passes dirX='e', dirY='n'; the bottom-mid edge handle passes
  // dirX=null, dirY='s'. This is a REAL crop: it only ever changes cropInsets
  // (the mask), never vtx.scale/ox/oy — the video itself never resizes, so it
  // can never look stretched or squeezed. Dragging a handle just reveals or
  // hides more of the video that's already there, exactly like a normal crop
  // tool (Photos/Instagram-style), independently per corner and per side.
  const startCropResize = useCallback((dirX, dirY, e) => {
    e.preventDefault()
    e.stopPropagation()
    setTab('canvas')
    const startX = e.clientX
    const startY = e.clientY
    const baseInsetL = insetL
    const baseInsetT = insetT
    const baseInsetR = insetR
    const baseInsetB = insetB
    // Blur: the layout's own cut of the source (blurAuto) can't be undone, the crop adds to it.
    const lo = blurAuto

    bindPointerDrag(e, (mv) => {
      const dx = (mv.clientX - startX) / stageScale
      const dy = (mv.clientY - startY) / stageScale

      let newInsetL = baseInsetL
      let newInsetR = baseInsetR
      if (dirX === 'w') newInsetL = clamp(baseInsetL + dx, lo.l, Math.max(lo.l, videoWidth - MIN_FRAME_SIZE - baseInsetR))
      else if (dirX === 'e') newInsetR = clamp(baseInsetR - dx, lo.r, Math.max(lo.r, videoWidth - MIN_FRAME_SIZE - baseInsetL))

      let newInsetT = baseInsetT
      let newInsetB = baseInsetB
      if (dirY === 'n') newInsetT = clamp(baseInsetT + dy, lo.t, Math.max(lo.t, videoHeight - MIN_FRAME_SIZE - baseInsetB))
      else if (dirY === 's') newInsetB = clamp(baseInsetB - dy, lo.b, Math.max(lo.b, videoHeight - MIN_FRAME_SIZE - baseInsetT))

      setCropInsets({ l: newInsetL - lo.l, t: newInsetT - lo.t, r: newInsetR - lo.r, b: newInsetB - lo.b })
    }, () => {})
  }, [insetL, insetT, insetR, insetB, videoWidth, videoHeight, stageScale, bindPointerDrag, blurAuto.l, blurAuto.t, blurAuto.r, blurAuto.b])

  // Dragging the text (R141): free in both directions, inside the stage. The position is saved as an anchor (textPlacement.js); the
  // slider offsets are folded into it, so the first drag starts exactly where the text is shown.
  const startTextDrag = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    setTab('overlay')
    const startX = e.clientX
    const startY = e.clientY
    const initLeft = ttx.x
    const initTop = ttx.y
    const align = alignForPos
    const blockW = ttx.w
    const visW = textVisW
    const blockH = textBlockHeight
    // The height of the text as it is DRAWN on screen (the grabbed element), for the centre guide: the layout's estimate can differ from the
    // drawn block, and "centred" has to mean centred to the eye.
    const drawnH = (e.currentTarget?.getBoundingClientRect?.().height || 0) / stageScale || blockH

    bindPointerDrag(e, (mv) => {
      const dx = (mv.clientX - startX) / stageScale
      const dy = (mv.clientY - startY) / stageScale
      let left = clampBlockLeft(initLeft + dx, blockW, visW, align, STAGE_W, 0)
      let top = clamp(initTop + dy, 0, STAGE_H - blockH)
      const rect = visibleRect(left, blockW, visW, align)
      // the centre of what is visible (sideways) and of the text block (up / down) against the middle of the screen
      const snap = snapCentre({ cx: rect.x + rect.w / 2, cy: top + drawnH / 2, stageW: STAGE_W, stageH: STAGE_H, threshold: SNAP_THRESHOLD })
      left += snap.dx
      top = clamp(top + snap.dy, 0, STAGE_H - blockH)
      setTextOffsetX(0)
      setTextOffsetY(0)
      setTextDragPos(null)
      setTextPos(prev => ({ ax: Math.round(anchorFromBlockLeft(left, blockW, align) * 10) / 10, top: Math.round(top * 10) / 10, h: prev?.h ?? Math.round(blockH * 10) / 10 }))
      setSnapLines({ v: snap.v, h: snap.h, show: true })
    }, () => {
      setSnapLines({ h: false, v: false, show: false })
    })
  }, [ttx.x, ttx.y, ttx.w, textBlockHeight, textVisW, alignForPos, stageScale, bindPointerDrag])

  // Keeps the text where it is shown before its wrapping changes (Text width, Size, alignment, the words), so those never move it.
  const pinTextPosition = useCallback(() => {
    setTextPos(current => current || { ax: Math.round(anchorFromBlockLeft(ttx.x, ttx.w, alignForPos) * 10) / 10, top: Math.round(ttx.y * 10) / 10, h: Math.round(textBlockHeight * 10) / 10, f: 1 })
    setTextOffsetX(0)
    setTextOffsetY(0)
    setTextDragPos(null)
  }, [ttx.x, ttx.y, ttx.w, alignForPos, textBlockHeight])

  // A new alignment keeps the block where it is: the anchor is re-read for the new alignment.
  const changeTextAlign = useCallback(next => {
    const nextAlign = isFloating || isCanvasLayout ? 'center' : alignOf(next)
    setTextPos(prev => ({ ax: Math.round(anchorFromBlockLeft(ttx.x, ttx.w, nextAlign) * 10) / 10, top: Math.round(ttx.y * 10) / 10, h: prev?.h ?? Math.round(textBlockHeight * 10) / 10, ...(prev ? (prev.f ? { f: 1 } : {}) : { f: 1 }) }))
    setTextOffsetX(0)
    setTextOffsetY(0)
    setTextDragPos(null)
    setTextAlign(next)
    setTextAlignSet(true)
  }, [ttx.x, ttx.y, ttx.w, isFloating, isCanvasLayout, textBlockHeight])

  // The subtitles on the stage (R141): dragged by hand in the Subtitles tab. y / x are the fractions the engine's overrides use (the
  // centre of the text block); a Twitch clip with no chosen y shows at its seam, like the export.
  const [subtitleDrag, setSubtitleDrag] = useState(null)
  const liveCaptionKit = useMemo(() => (
    isTwitchLayout && !twitch.variant && captionKit.overrides?.y == null ? { ...captionKit, overrides: { ...captionKit.overrides, y: twitch.split } } : captionKit
  ), [captionKit, isTwitchLayout, twitch.split, twitch.variant])
  // R153: the live subtitles stay on every tab (they used to exist only on the Subtitles tab and vanished when it was left); only the drag strip is tab-bound.
  const liveSubtitlesOn = enableCaptions && liveSubtitles
  const subtitleY = liveCaptionKit.overrides?.y ?? captionTemplateById(liveCaptionKit.template).y
  const subtitleX = liveCaptionKit.overrides?.x ?? 0.5
  const startSubtitleDrag = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const baseY = subtitleY
    const baseX = subtitleX
    let last = { dx: 0, dy: 0 }
    bindPointerDrag(e, (mv) => {
      last = {
        dx: Math.max(-baseX * stageWidth + stageWidth * 0.05, Math.min((1 - baseX) * stageWidth - stageWidth * 0.05, mv.clientX - startX)),
        dy: Math.max(-baseY * stageHeight + stageHeight * 0.05, Math.min((1 - baseY) * stageHeight - stageHeight * 0.05, mv.clientY - startY)),
      }
      // the middle of the subtitle block against the middle of the screen (screen pixels here, so the range scales with the stage)
      const snap = snapCentre({ cx: baseX * stageWidth + last.dx, cy: baseY * stageHeight + last.dy, stageW: stageWidth, stageH: stageHeight, threshold: SNAP_THRESHOLD * stageScale })
      last = { dx: last.dx + snap.dx, dy: last.dy + snap.dy }
      setSubtitleDrag(last)
      setSnapLines({ v: snap.v, h: snap.h, show: true })
    }, () => {
      setSnapLines({ h: false, v: false, show: false })
      setSubtitleDrag(null)
      if (Math.abs(last.dx) < 1 && Math.abs(last.dy) < 1) return
      setCaptionKit(prev => normalizeCaptionKit({
        ...prev,
        overrides: { ...prev.overrides, y: Math.round((baseY + last.dy / stageHeight) * 1000) / 1000, x: Math.round((baseX + last.dx / stageWidth) * 1000) / 1000 },
      }))
    })
  }, [subtitleX, subtitleY, stageWidth, stageHeight, stageScale, bindPointerDrag])

  const startLogoDrag = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    setTab('logo')
    const startX = e.clientX
    const startY = e.clientY
    const initX = logoLeft
    const initY = logoTop

    bindPointerDrag(e, (mv) => {
      const dx = (mv.clientX - startX) / stageScale
      const dy = (mv.clientY - startY) / stageScale
      let nx = initX + dx
      let ny = initY + dy

      const snap = snapCentre({ cx: nx + logoWidth / 2, cy: ny + logoHeight / 2, stageW: STAGE_W, stageH: STAGE_H, threshold: SNAP_THRESHOLD })
      nx += snap.dx
      ny += snap.dy

      // Same limits as the render clamp, so transparent padding can sit off-stage.
      setLogoX(Math.round(clamp(nx, -logoBounds.l * logoWidth, STAGE_W - logoWidth)))
      setLogoY(Math.round(clamp(ny, -logoBounds.t * logoHeight, STAGE_H - logoHeight)))
      setSnapLines({ v: snap.v, h: snap.h, show: true })
    }, () => {
      setSnapLines({ h: false, v: false, show: false })
    })
  }, [logoLeft, logoTop, logoWidth, logoHeight, logoBounds, stageScale, bindPointerDrag])

  const handleSeek = event => {
    if (!duration || !videoRef.current) return
    const rect = event.currentTarget.getBoundingClientRect()
    const pct = clamp((event.clientX - rect.left) / rect.width, 0, 1)
    videoRef.current.currentTime = pct * duration
  }

  // Sounds tab: edits to the clip's sound effects (always kept sorted and within the clip).
  const playheadTime = () => Math.max(0, Number(videoRef.current?.currentTime) || 0)
  const seekTo = time => {
    if (videoRef.current) videoRef.current.currentTime = Math.max(0, time)
  }
  const updateSfx = (index, changes) => {
    setSfx(previous => cleanSoundEffects(previous.map((item, i) => (i === index ? { ...item, ...changes } : item))))
  }
  const removeSfx = index => {
    setSfx(previous => previous.filter((_, i) => i !== index))
  }
  const addSfxHere = () => {
    setSfxEnabled(true)
    setSfx(previous => cleanSoundEffects([...previous, { t: playheadTime(), sound: newSfxSound }]))
  }

  // The full editor draft, in the shape both Export and autosave persist. A
  // single source for this object is what Bug 1 (Projects.jsx reading these
  // back under different key names) was missing — one place defines what "the
  // current edit" even means, so Export and autosave can never drift apart.
  const editorPayloadData = useMemo(() => ({
    ratio,
    bgType,
    bgCustomColor,
    blurStrength,
    customText,
    highlightWords,
    ...(redWordsChoice === null ? {} : { redWords: redWordsChoice }),
    ...(keyWordColorChoice ? { keyWordColor: keyWordColorChoice } : {}),
    ...(customHighlightWords === null ? {} : { customHighlightWords }),
    format,
    ...(isTwitchLayout ? { twitch } : {}),
    ...(isSpeakerLayout ? { speaker } : {}),
    ...(isDuoLayout ? { split2 } : {}),
    ...(autoClip && autoChoice ? { autoFormat: autoChoice } : {}),
    ...(canvasEff !== DEFAULT_CANVAS ? { canvas: canvasEff } : {}),
    textHidden,
    textAlign,
    textAlignSet,
    fontKey,
    textStyle,
    textStyleSet,
    boxColor,
    textColorSet,
    textColor,
    fontSize,
    fontSizeSet,
    textWidthPercent,
    textOffsetX,
    textOffsetY,
    vtx,
    blurShape,
    cropInsets,
    videoDragPos,
    textDragPos,
    ...(textPos ? { textPos } : {}),
    // Using the account's default logo stores the small sentinel, not another
    // full copy of the image — a copy per edited clip is what filled the
    // browser's storage quota (and bloated projects.json on the server).
    // A clip opened with the default marker keeps it until the logo is replaced
    // or removed, even if the image hasn't arrived yet — otherwise the first
    // autosave on a device without it saved "no logo" and lost it for good.
    logo: typeof logo === 'string'
      ? (savedDefaultLogo && logo === savedDefaultLogo ? DEFAULT_LOGO_SENTINEL : logo)
      : (logoIsDefaultMarkerRef.current ? DEFAULT_LOGO_SENTINEL : null),
    logoScale,
    logoScaleSet,
    // Only a position the user dragged to; null = follow the text/frame, like
    // a new clip. (Saving the computed spot froze every logo in place.)
    logoX,
    logoY,
    // Where everything actually is on the 405x720 stage, so the Projects card
    // and its Download show exactly what the editor shows (video drag, crop,
    // offset sliders, text drag, logo) instead of re-deriving defaults.
    // Derived, so it never triggers an autosave on its own (autosaveSnapshot).
    layout: {
      ratio,
      video: { x: frameL, y: frameT, w: frameW, h: frameH, mediaW: videoWidth, mediaH: videoHeight, insetL, insetT },
      text: ttx,
      logo: logo ? { x: logoLeft, y: logoTop, w: logoWidth } : null,
      caption2: caption2Text ? caption2Transform : null,
    },
    watermarkText: brandWatermarkText,
    watermarkColor: brandWatermarkColor,
    watermarkFontSize: brandWatermarkFontSize,
    caption2Text,
    caption2Align,
    caption2AlignSet,
    caption2Color,
    caption2FontSize,
    caption2FontSizeSet,
    caption2Style,
    ...(caption2StyleSet ? { caption2StyleSet: true } : {}),
    caption2OffsetY,
    caption2DragPos,
    volume,
    sfx,
    sfxEnabled,
    ...(autoEdit || !autoEditOn ? { autoEdit, autoEditOn } : {}),   // R169: an "off" is saved even before there is a list, so the download does not make one behind it
    enableCaptions,
    captionsUserSet,
    captionKit,
    captionText,
    progressBar,
    progressBarColor,
    progressEmoji,
    enhanceVideo: enhance,
    ...(followOff ? { followOff: true } : {}),
    variation: variationChoice,
  }), [
    ratio, bgType, bgCustomColor, blurStrength, customText, highlightWords, redWordsChoice, keyWordColorChoice, customHighlightWords, textHidden, textAlign, textAlignSet, format, twitch, speaker, split2, autoChoice, canvasEff, isDuoLayout, isSpeakerLayout, isTwitchLayout, fontKey,
    textStyle, textStyleSet, boxColor, textColorSet, textColor, fontSize, fontSizeSet, textWidthPercent, textOffsetX, textOffsetY, vtx, blurShape, cropInsets,
    videoDragPos, textDragPos, textPos, logo, savedDefaultLogo, logoScale, logoScaleSet, logoX, logoY, logoLeft, logoTop, logoWidth,
    frameL, frameT, frameW, frameH, videoWidth, videoHeight, insetL, insetT, ttx.x, ttx.y, ttx.w,
    brandWatermarkText,
    brandWatermarkColor, brandWatermarkFontSize, caption2Text, caption2Align, caption2AlignSet, caption2Color,
    caption2FontSize, caption2FontSizeSet, caption2Style, caption2StyleSet, caption2OffsetY, caption2DragPos, volume, sfx, sfxEnabled, autoEdit, autoEditOn, enableCaptions,
    captionsUserSet, captionKit, captionText, progressBar, progressBarColor, progressEmoji, enhance, followOff, variationChoice,
  ])

  // ── AUTOSAVE ──
  //
  // Export used to be the ONLY thing that ever persisted a change — every other
  // way of leaving the editor (its own Close button, the app's nav, browser
  // back, a tab close) discarded whatever was edited, silently. Rather than
  // chasing down and guarding every one of those exit paths individually (and
  // still never covering a tab close), this makes leaving safe by construction:
  // the draft is kept saved in the background, so there's nothing left to lose
  // by the time the clipper goes. Hits the lightweight /export/save-draft
  // endpoint — metadata only, no render — so it's cheap enough to call often.
  const editorPayloadRef = useRef(editorPayloadData)
  editorPayloadRef.current = editorPayloadData
  const clipIdRef = useRef(null)
  const lastSavedSnapshotRef = useRef(null)
  const savingRef = useRef(false)
  const savePromiseRef = useRef(null)
  // Set by the first real user action (tap, drag, typing) after a clip opens.
  // Until then, changes are the editor filling in its defaults and are not saved:
  // that save stamped an untouched clip as edited just by opening it.
  const userActedRef = useRef(false)
  useEffect(() => {
    const mark = () => { userActedRef.current = true }
    const events = ['pointerdown', 'keydown', 'input', 'change']
    events.forEach(type => document.addEventListener(type, mark, true))
    return () => events.forEach(type => document.removeEventListener(type, mark, true))
  }, [])

  const flushAutosave = useCallback(async () => {
    const thisClipId = clipIdRef.current
    if (!thisClipId) return
    // A save already running: wait for it, then save whatever changed since.
    // Returning straight away let Close/navigation leave before the last edit
    // was sent.
    if (savingRef.current) {
      try { await savePromiseRef.current } catch { /* handled by that save */ }
      if (savingRef.current) return
    }
    const snapshot = autosaveSnapshot(editorPayloadRef.current)
    if (snapshot === lastSavedSnapshotRef.current) return
    savingRef.current = true
    setSaveStatus('saving')
    let finish
    savePromiseRef.current = new Promise(resolve => { finish = resolve })
    try {
      const stamped = withEditVersion(editorPayloadRef.current)
      // This device's copy first, so the card shows the edit straight away even
      // while the upload is still going (the card takes whichever is newer).
      saveCachedEdits(thisClipId, stamped)
      const response = await api.post('/export/save-draft', { clip_id: thisClipId, editor_payload: stamped })
      if (!response?.data?.ok) {
        // Backend responded 200 but the write itself failed (e.g. a disk/volume
        // issue behind persistClipEditorPayload, or a not-yet-redeployed
        // backend). Treat it exactly like a thrown/network failure so the
        // debounce/periodic flush below actually retries, instead of wrongly
        // advancing the "already saved" baseline on a save that never landed.
        throw new Error('save-draft returned ok:false')
      }
      lastSavedSnapshotRef.current = snapshot
      setSaveStatus('saved')
    } catch {
      // Never interrupts editing — the debounce/periodic flush below just
      // tries again on the next change. The indicator is the only signal.
      setSaveStatus('error')
    } finally {
      savingRef.current = false
      finish()
    }
  }, [])

  // Registers this flush so navigation OUTSIDE the editor (App.jsx's back
  // arrow, sidebar/bottom-nav links) can await it before actually leaving —
  // see editorSaveGuard.js. Cleared on unmount, so this has zero effect on
  // navigation anywhere else in the app once the editor is closed.
  useEffect(() => {
    editorSaveGuard.current = flushAutosave
    return () => { editorSaveGuard.current = null }
  }, [flushAutosave])

  // Debounced: fires ~1.8s after the last change, reset on every new one so a
  // continuous drag doesn't fire mid-gesture.
  useEffect(() => {
    const thisClipId = getClipIdValue(clip)
    if (!clip || !thisClipId) return
    const snapshot = autosaveSnapshot(editorPayloadData)
    if (clipIdRef.current !== thisClipId) {
      // Just opened, or switched to a different clip — this is the baseline
      // state, not an edit. Record it without saving anything.
      clipIdRef.current = thisClipId
      lastSavedSnapshotRef.current = snapshot
      userActedRef.current = false
      setSaveStatus('idle')
      return
    }
    if (snapshot === lastSavedSnapshotRef.current) return
    if (!userActedRef.current) {
      // Still settling after opening: take this as the baseline, not an edit.
      lastSavedSnapshotRef.current = snapshot
      return
    }
    setSaveStatus('saving')
    const timer = setTimeout(flushAutosave, 1800)
    return () => clearTimeout(timer)
  }, [editorPayloadData, clip, flushAutosave])

  // Safety net: an uninterrupted burst of edits (dragging a slider back and
  // forth for a while) keeps resetting the debounce above and could otherwise
  // never fire. This guarantees a save at least every ~15s regardless.
  useEffect(() => {
    const interval = setInterval(flushAutosave, 15000)
    return () => clearInterval(interval)
  }, [flushAutosave])

  // True unmount only (empty deps, so this never fires on a routine re-render)
  // — catches the case where the debounce above hadn't fired yet when the
  // clipper navigated away, so an edit made in the last ~1.8s isn't lost to
  // the timer simply not having gone off yet. Fire-and-forget: there's nothing
  // left to update once the component is gone.
  useEffect(() => {
    return () => {
      const snapshot = autosaveSnapshot(editorPayloadRef.current)
      if (clipIdRef.current && snapshot !== lastSavedSnapshotRef.current) {
        const stamped = withEditVersion(editorPayloadRef.current)
        saveCachedEdits(clipIdRef.current, stamped)
        api.post('/export/save-draft', {
          clip_id: clipIdRef.current,
          editor_payload: stamped,
        }).catch(() => {})
      }
    }
  }, [])

  // A hard reload or a closed tab never runs the unmount flush above: keep the newest edits (the subtitle look included) in this device's copy
  // when the page is hidden or closed, and the next open picks the fresher one (pickFresherEdits).
  useEffect(() => {
    const keep = () => {
      if (!clipIdRef.current) return
      const snapshot = autosaveSnapshot(editorPayloadRef.current)
      if (snapshot === lastSavedSnapshotRef.current) return
      try { saveCachedEdits(clipIdRef.current, withEditVersion(editorPayloadRef.current)) } catch { /* storage blocked */ }
    }
    window.addEventListener('pagehide', keep)
    const onHidden = () => { if (document.visibilityState === 'hidden') keep() }
    document.addEventListener('visibilitychange', onHidden)
    return () => { window.removeEventListener('pagehide', keep); document.removeEventListener('visibilitychange', onHidden) }
  }, [])

  // ── FINAL RENDERING EXPORTER TRIGGER ──
  const handleExport = async () => {
    if (!clipUrl || !clip) return
    const exportStartedAt = Date.now()
    try {
      setExporting(true)
      setExportPhase('Preparing…')
      // Speaker: the crop follows the face track, so wait for it (a slow first request) instead of exporting a centred crop.
      const followNow = followCanApply && !followOff
        ? followPayload({ on: true, settings: followSettings((await fetchFaceTrack(clipId, canvasEff, followAspect(videoWidth, videoHeight))) ?? followTrack.track), srcW: twitchSrcW, srcH: twitchSrcH, boxW: videoWidth, boxH: videoHeight, hasSourceCrop })
        : null
      // Twitch: the gameplay window follows the action track, so wait for it (a slow first request) rather than exporting a still window.
      const twitchNow = isTwitchLayout ? sanitizeTwitch({ ...twitch, gt: twitchFollowOn ? gameTrackFromEngine((await fetchActionTrack(clipId, twitch.camBox)) ?? actionTrack.track) : null }) : null
      const duoNow = isDuoLayout ? splitSettings(split2, (await fetchFaceTrack(clipId, canvasEff, null, fillCropTag)) ?? faceTrack.track, twitchSrcW, twitchSrcH, canvasEff) : null
      const switchNow = isSpeakerLayout && speaker.follow === 'speakers' ? ((await fetchSpeakerSwitch(clipId, canvasEff, fillCropTag)).switch ?? speakerSwitch.data) : null
      const speakerNow = isSpeakerLayout ? speakerSettings(speaker, (await fetchFaceTrack(clipId, canvasEff, null, fillCropTag)) ?? faceTrack.track, switchNow) : null
      // No logo on a Blur clip (blurLayout.js); its image isn't on the stage then anyway.
      const logoImgElement = isCanvasLayout ? null : document.querySelector('img[alt="Brand logo"]')

      // Make sure the bundled overlay font has actually finished loading before
      // burning text into the canvas — otherwise the very first export on a cold
      // page load could silently fall back to a system font.
      if (document.fonts) {
        // The clip's OWN face, not a hardcoded one — otherwise the export PNG is
        // drawn before the selected font has loaded and quietly uses a fallback.
        const exportFace = overlayFont(fontKey)
        try { await document.fonts.load(`${exportFace.weight} ${drawFontSize * EXPORT_SCALE}px ${exportFace.family}`) } catch { /* falls back to font stack */ }
      }

      // Packs layout variables and compiles the watermark overlay PNG base64 string
      const overlayImage = makeOverlayImage({
        canvasId: canvasEff,
        lines: textHidden || usesCanvasText ? [] : lines,
        textBox: ttx,
        floating: !textHidden && usesCanvasText ? { layout: floatingLayout, options: canvasTextOptions } : null,
        highlightWords: redWords,
        highlightColor: keyWordColor,
        fontSize: drawFontSize,
        color: textColor,
        align: textAlign,
        style: textStyle,
        shadow: shouldShadowText && !usesCanvasText,
        caption2Lines: caption2Lines,
        caption2Floating: caption2Layout?.lines?.length ? { layout: caption2Layout, options: caption2Options } : null,
        caption2Box: caption2Transform,
        caption2FontSize: caption2DrawSize,
        caption2Color: caption2Color,
        caption2Align: caption2AlignEff,
        caption2Style: caption2StyleEff,
        caption2Shadow,
        logoImg: logoImgElement,
        logoLeft: logoLeft,
        logoTop: logoTop,
        logoWidth: logoWidth,
        logoHeight: logoHeight,
        // Off while the watermark feature is switched off; the clip keeps its saved text.
        watermarkText: WATERMARK_ENABLED ? brandWatermarkText : '',
        watermarkColor: brandWatermarkColor,
        watermarkFontSize: brandWatermarkDrawSize,
        videoFrameBottom: frameT + frameH,
        // The account name saved on the Post page / in Profile, on the visible video.
        accountWatermark: { text: accountWatermarkText(), frame: accountWatermarkFrame },
        // Rounds the background canvas's own four corners, nothing else.
        cornerFill: CANVAS_CORNER_COLOR,
        fontKey,
      })

      // editorPayloadData is the memoized draft defined above handleExport —
      // shared with autosave so Export and autosave can never save a different
      // shape of "what the current edit is."
      const stampedPayload = withEditVersion(editorPayloadData)

      // Sends completed details to Python server `/export/preview`
      const preparedAt = Date.now()
      setExportPhase('Rendering…')
      const response = await api.post(
        '/export/preview',
        {
          clip_id: getClipIdValue(clip),
          ratio: ratio === EXACT_CROP_RATIO ? 'original' : ratio,
          bg_type: bgType,
          bg_custom_color: bgCustomColor,
          blur_strength: blurStrength,
          custom_text: cleanOverlayText(customText),
          text_hidden: textHidden,
          text_align: textAlign,
          text_style: effectiveTextStyle,
          // The Blur layout (blurLayout.js): the server adds its slow zoom and its own blurred background.
          ...(isRedditLayout ? { format: 'reddit' } : isTwitchLayout ? { format: 'twitch', twitch: twitchNow } : isSpeakerLayout ? { format: 'speaker', speaker: speakerNow } : isDuoLayout ? { format: 'split2', split2: duoNow } : {}),
          ...(canvasEff !== DEFAULT_CANVAS ? { canvas: canvasEff } : {}),
          text_color: textColor,
          font_size: renderedFontSize,
          volume,
          // x/y/w/h = the visible CROPPED frame (what actually shows on the canvas).
          // mediaW/mediaH/insetL/insetT describe the full-size (uncropped, zoomed)
          // video box and where the frame sits inside it, so the backend can
          // replicate the crop with a second, non-rescaling crop step — never
          // stretching the video to fit the frame's shape.
          video_transform: isTwitchLayout ? TWITCH_VIDEO_TRANSFORM : isSpeakerLayout ? SPEAKER_VIDEO_TRANSFORM : isDuoLayout ? SPLIT_VIDEO_TRANSFORM : {
            ...vtx,
            x: frameL,
            y: frameT,
            w: frameW,
            h: frameH,
            mediaW: videoWidth,
            mediaH: videoHeight,
            insetL,
            insetT,
          },
          text_transform: ttx,
          caption2_text: caption2Allowed ? cleanOverlayText(caption2Text) : '',
          caption2_align: caption2Align,
          caption2_color: caption2Color,
          caption2_font_size: caption2FontSizeRendered,
          caption2_style: caption2StyleEff,
          caption2_transform: caption2Transform,
          overlay_image: overlayImage,
          sound_effects: SOUND_EFFECTS_ENABLED && sfxEnabled ? sfx : [],
          // Auto-Edit's edit list: the server ignores it while the feature is off, and it is part of the download's cache key.
          ...(autoEditOn && autoEdit ? { auto_edit: autoEdit } : {}),
          enable_captions: enableCaptions,
          // The Caption Kit's look for this clip (backend/caption_kit.js draws it, 1080x1920, last).
          caption_kit: captionKitPayload(captionKit),
          progress_bar: progressBarForExport({ progressBar, progressBarColor, progressEmoji }),
          // Only "on" is sent; the server doesn't enhance otherwise.
          ...(enhance ? { enhance: true } : {}),
          ...(variation !== 'off' ? { variation } : {}),
          // R153 follow people: the keyframes the crop in the box follows (the server re-checks them).
          ...(followNow ? { follow: followNow } : {}),
          editor_payload: stampedPayload,
        },
      )

      // Keep localStorage in sync so reopening the clip in the same session (before
      // Projects refetches) also shows the saved edits.
      try {
        const thisClipId = getClipIdValue(clip)
        const editorPayloadSaveFailed = !!response?.data?.editor_payload_save_failed
        // Per-clip cache: survives Projects refetch + reopen even without the
        // backend, and keeps the user's actual latest edit available locally
        // even if the backend write below failed.
        saveCachedEdits(thisClipId, stampedPayload)
        clipIdRef.current = thisClipId
        if (!editorPayloadSaveFailed) {
          // Export just persisted this exact draft too — update autosave's
          // baseline so it doesn't immediately fire a redundant save-draft
          // right after.
          lastSavedSnapshotRef.current = autosaveSnapshot(editorPayloadData)
          setSaveStatus('saved')
        } else {
          // Render/download succeeded, but the backend did NOT persist this
          // draft. Leave the autosave baseline alone so the debounce/periodic
          // flush above retries it via /export/save-draft, and surface it.
          setSaveStatus('error')
        }
        const storedClip = JSON.parse(localStorage.getItem('editClip') || 'null')
        if (storedClip && getClipIdValue(storedClip) === thisClipId) {
          localStorage.setItem('editClip', JSON.stringify({ ...storedClip, editor_payload: stampedPayload }))
        }
        const storedList = JSON.parse(localStorage.getItem('editClipList') || '[]')
        if (Array.isArray(storedList)) {
          const nextList = storedList.map(item =>
            getClipIdValue(item) === thisClipId ? { ...item, editor_payload: stampedPayload } : item,
          )
          localStorage.setItem('editClipList', JSON.stringify(nextList))
        }
      } catch {}

      try {
        console.info(`[export] prepare ${((preparedAt - exportStartedAt) / 1000).toFixed(1)}s, render ${((Date.now() - preparedAt) / 1000).toFixed(1)}s`, response.data.timing || '')
      } catch { /* logging only */ }

      // Successfully rendered! Navigates to ExportPage view
      const exportedUrl = resolveUrl(response.data.url)
      const downloadName = response.data.filename || `clip-export.mp4`
      const clipNumber = clipIndex >= 0 ? clipIndex + 1 : 1

      navigate('/export', {
        state: {
          previewUrl: exportedUrl,
          downloadUrl: exportedUrl,
          downloadName,
          caption: captionText || clip?.clip_caption || '',
          title: clip?.hook || `Clip ${clipNumber}`,
          source: 'editor',
          captionsProblem: response.data.captions_problem || '',
        },
      })
    } catch (error) {
      window.alert(error?.message || 'Could not export this clip.')
    } finally {
      setExporting(false)
      setExportPhase('')
    }
  }

  // Route state and localStorage didn't have the URL's clip — the fallback
  // fetch above is asking the server for it. Show a real loading state rather
  // than the dead-end below, which used to fire instantly and permanently in
  // this exact case (a direct URL, a different device, cleared storage) even
  // though the clip was reachable the whole time.
  if (!clip && clipFetchStatus === 'loading') {
    return (
      <div className="page page-compact">
        <section className="glass-thin section-pad stack" style={{ alignItems: 'center', textAlign: 'center', padding: 32 }}>
          <span className="material-symbols-outlined anim-spin" style={{ fontSize: 42, color: 'var(--text-muted)' }}>
            progress_activity
          </span>
          <h1 style={{ margin: 0, fontSize: 19 }}>Loading clip…</h1>
        </section>
      </div>
    )
  }

  // Safety fallback: no clip in routing parameters/storage, and — if a fetch
  // was attempted — the server didn't have it either.
  if (!clip) {
    return (
      <div className="page page-compact">
        <section className="glass-thin section-pad stack" style={{ alignItems: 'center', textAlign: 'center', padding: 32 }}>
          <span className="material-symbols-outlined" style={{ fontSize: 42, color: 'var(--text-muted)' }}>
            movie_off
          </span>
          <h1 style={{ margin: 0, fontSize: 19 }}>No clip selected</h1>
          <p style={{ margin: 0, color: 'var(--text-soft)' }}>Open a clip from Projects or Studio first.</p>
          <button className="btn btn-solid-white" onClick={() => navigate('/projects')}>
            Go to Projects
          </button>
        </section>
      </div>
    )
  }

  const wideControls = tab === 'overlay' || tab === 'subtitles' || tab === 'canvas'
  const controlPaneClass = `editor-control-pane${wideControls ? ' editor-control-pane-wide' : ''} editor-mobile-sheet-${mobileSheet}${panelOpen ? ' sheet-open' : ''}`
  // Auto-Edit: ask the server for a fresh edit list for this clip (re-runs the AI plan + rules only, never the clipping).
  const regenerateAutoEdit = async (choice = autoEditChoice) => {
    setAutoEditBusy(true)
    setAutoEditError('')
    try {
      const { data } = await api.post(`/api/autoedit/${getClipIdValue(clip)}/plan`, { preset: choice.preset, intensity: choice.intensity / 100, music: choice.music, musicDb: choice.musicDb, visuals: Boolean(choice.visuals), seed: Math.floor(Math.random() * 4294967295) })
      setAutoEdit(data.edl)
      setAutoEditOn(true)
    } catch (error) {
      setAutoEditError(error?.response?.data?.detail || error?.response?.data?.error || 'Could not make an Auto-Edit. Try again.')
    } finally {
      setAutoEditBusy(false)
    }
  }
  const removeAutoEditItem = (key, index) => setAutoEdit(previous => (previous ? { ...previous, [key]: previous[key].filter((_, i) => i !== index) } : previous))
  const visibleTabs = TABS.filter(item => (item.id !== 'autoedit' || autoEditAvailable) && (item.id !== 'caption2' || caption2Allowed))
  const activeTool = TABS.find(item => item.id === tab)

  return (
    <div className="editor-page mobile-page mobile-editor-page">

      {/* ── SECTION A: TOP BAR — close · quality · export ── */}
      <header className="editor-topbar-v2">
        <button type="button" className="editor-top-close" onClick={goBack} aria-label="Close editor">
          <span className="material-symbols-outlined">close</span>
        </button>
        <div className="editor-top-right">
          <span className="editor-quality-pill">HD</span>
          {/* Reflects the background autosave, not Export — this is what
              answers "is my edit actually saved" without needing to trust it
              blindly, especially when leaving any way other than Export. */}
          <span
            className="editor-save-status"
            style={{
              fontSize: 12,
              color: saveStatus === 'error' ? 'var(--danger, #ff5a5a)' : 'var(--text-soft)',
              opacity: saveStatus === 'idle' ? 0 : 0.85,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              transition: 'opacity 0.15s',
            }}
          >
            {saveStatus === 'saving' ? (
              <span className="material-symbols-outlined anim-spin" style={{ fontSize: 14 }}>progress_activity</span>
            ) : null}
            {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'saved' ? 'Saved' : saveStatus === 'error' ? "Couldn't save" : ''}
          </span>
          <button
            type="button"
            className="editor-top-export"
            disabled={exporting || !clipUrl}
            onClick={handleExport}
          >
            {exporting ? (
              <span className="material-symbols-outlined anim-spin" style={{ fontSize: 16 }}>progress_activity</span>
            ) : null}
            {exporting ? (exportPhase || 'Exporting…') : 'Export'}
          </button>
        </div>
      </header>

      {/* ── SECTION B: EDIT LAYOUT ── */}
      <div className="editor-layout">

        {/* LEFT COLUMN: The live visual mockup canvas stage player */}
        <section ref={previewPaneRef} className="editor-preview-pane" data-theme="dark" style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
          <div className="glass-strong editor-preview-shell" style={{ width: previewPanelWidth, maxWidth: '100%', position: 'relative' }}>
            <div className="editor-stage-shell" style={{ width: stageWidth }}>
              <div className="editor-stage-wrap" style={{ width: stageWidth, height: stageHeight }}>
                <div className="editor-stage-frame" style={{ width: stageWidth, height: stageHeight }}>

                  {/* THE ABSOLUTE STAGE VIEWER CANVAS: Styled in HSL/iOS variables (.app-water bubbles, margins, colors) */}
                  <div
                    ref={stageRef}
                    onMouseDown={() => { if (tab !== 'subtitles') setTab('background') }}
                    style={{
                      position: 'relative',
                      width: STAGE_W,
                      height: STAGE_H,
                      transform: `scale(${stageScale})`,
                      transformOrigin: 'top left',
                      background: stageBg,
                      borderRadius: 24,
                      border: '1px solid rgba(255, 255, 255, 0.09)',
                      boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.03)',
                      overflow: 'hidden',
                    }}
                  >

                    {/* Speaker, whole picture with bars: a blurred copy of the picture (its thumbnail) behind it; black bars need nothing. */}
                    {speakerBars && speaker.bars !== 'black' && clip?.thumb_url ? (
                      <img src={resolveUrl(clip.thumb_url)} alt="" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(14px) brightness(0.8)', transform: 'scale(1.15)', zIndex: 1, pointerEvents: 'none' }} />
                    ) : null}
                    {/* BLURRED BACKGROUND VIDEO PREVIEWER */}
                    {bgType === 'blur' && videoReady && !isFillLayout ? (
                      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity: (!playing || foregroundPlaying) ? 1 : 0, zIndex: 0 }}>
                        {lightBlurThumb ? (
                          // Phones: the blurred background is the clip's thumbnail (the same blur), not a second video
                          // decoding and blurring every frame. The download is unaffected.
                          <img
                            src={lightBlurThumb}
                            alt=""
                            draggable={false}
                            style={{ width: '100%', height: '100%', objectFit: 'cover', ...blurPreviewStyle(blurStrength), pointerEvents: 'none' }}
                          />
                        ) : sourceCropCoverStyle(clip, STAGE_W, STAGE_H) ? (
                          // A clip whose borders are cropped at download: the crop box covers the stage.
                          <div style={{
                            ...sourceCropCoverStyle(clip, STAGE_W, STAGE_H),
                            ...blurPreviewStyle(blurStrength),
                            pointerEvents: 'none',
                          }}>
                            <video
                              ref={bgVideoRef}
                              src={clipUrl}
                              muted
                              playsInline
                              loop
                              preload="auto"
                              crossOrigin="anonymous"
                              style={sourceCropVideoStyle(clip)}
                            />
                          </div>
                        ) : (
                          <video
                            ref={bgVideoRef}
                            src={clipUrl}
                            muted
                            playsInline
                            loop
                            preload="auto"
                            crossOrigin="anonymous"
                            style={{
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                              ...blurPreviewStyle(blurStrength),
                              pointerEvents: 'none',
                            }}
                          />
                        )}
                      </div>
                    ) : null}

                    {/* TWITCH: the facecam panel (top). The gameplay panel is the frame below, which plays the main video. */}
                    {topPanel ? (
                      <div onPointerDown={startCamDrag} title={isDuoLayout ? 'Drag to move the picture in this panel' : isPipVariant(twitch.variant) ? 'Drag to move the camera' : 'Drag to move the facecam crop'} style={{ position: 'absolute', left: topPanel.left, top: topPanel.top, width: topPanel.w, height: topPanel.h, overflow: 'hidden', background: '#000', zIndex: topPanel.radius ? 12 : 10, cursor: 'grab', touchAction: 'none', borderRadius: topPanel.radius || 0, ...(topPanel.radius ? { boxShadow: '0 2px 10px rgba(0,0,0,0.45)' } : {}) }}>
                        <div ref={camBoxRef} style={{ position: 'absolute', left: -topPanel.media.offX, top: -topPanel.media.offY, width: topPanel.media.w, height: topPanel.media.h, overflow: 'hidden', pointerEvents: 'none' }}>
                          <video
                            ref={camVideoRef}
                            src={clipUrl}
                            muted
                            playsInline
                            loop
                            preload="auto"
                            crossOrigin="anonymous"
                            style={{ ...(fillCrop ? sourceCropVideoStyle(clip) : { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }), objectFit: 'fill', maxWidth: 'none', pointerEvents: 'none', opacity: videoReady ? 1 : 0 }}
                          />
                        </div>
                      </div>
                    ) : null}

                    {/* CROP FRAME (the mask) — sized/positioned by the 8 handles below.
                        Pointer Events give mouse + single-finger touch drag-to-move; the
                        touch handlers add 2-finger pinch-to-zoom. touchAction:'none' stops
                        the browser's own scroll/zoom gestures from stealing the touch. */}
                    <div
                      onPointerDown={e => startVideoDrag(e)}
                      onTouchStart={handleVideoTouchStart}
                      onTouchMove={handleVideoTouchMove}
                      onTouchEnd={handleVideoTouchEnd}
                      onTouchCancel={handleVideoTouchEnd}
                      style={{
                        position: 'absolute',
                        left: frameL,
                        top: frameT,
                        width: frameW,
                        height: frameH,
                        overflow: 'hidden',
                        borderRadius: 0,
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                        background: speakerBars ? 'transparent' : '#05070c',
                        boxShadow: speakerBars ? 'none' : '0 20px 44px rgba(0, 0, 0, 0.34)',
                        cursor: 'grab',
                        opacity: 1,
                        zIndex: 10,
                        touchAction: 'none',
                      }}
                    >
                      {/* MEDIA — the video's own box. Its size/zoom is driven ONLY by
                          vtx.scale (uniform), never by the crop insets, so it can never
                          look stretched/squeezed. The crop frame's overflow:hidden simply
                          masks whatever part of this box falls outside the frame. */}
                      <div
                        ref={speakerMediaRef}
                        style={{
                          position: 'absolute',
                          left: videoLeft - frameL,
                          top: videoTop - frameT,
                          width: videoWidth,
                          height: videoHeight,
                          // Hides the borders of a clip that's cropped at download (sourceCropVideoStyle).
                          overflow: 'hidden',
                        }}
                      >
                        <video
                          ref={videoRef}
                          src={clipUrl}
                          playsInline
                          loop
                          preload="auto"
                          crossOrigin="anonymous"
                          onLoadedData={revealVideoAfterFramePaint}
                          onCanPlay={revealVideoAfterFramePaint}
                          onLoadedMetadata={event => {
                            setDuration(event.target.duration || 0)
                            setCurrentTime(0)
                          }}
                          onTimeUpdate={event => setCurrentTime(event.target.currentTime)}
                          onPlaying={() => setForegroundPlaying(true)}
                          onWaiting={() => setForegroundPlaying(false)}
                          onSeeking={() => setForegroundPlaying(false)}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            // A clip cropped at download shows only its crop box.
                            ...(!isFillLayout ? sourceCropVideoStyle(clip, videoWidth, videoHeight) || {} : fillCrop ? sourceCropVideoStyle(clip) || {} : {}),   // (R162: Speaker / Podcast split show the smart-crop box, like the export; Twitch the whole file)
                            ...(followOn ? followVideoStyle(followSet, twitchSrcW, twitchSrcH, videoWidth, videoHeight, 0) : {}),
                            pointerEvents: 'none',
                            opacity: videoReady ? 1 : 0,
                            display: 'block',
                            // The colour part of the download's enhancement (sharpening only shows there).
                            // The edit variation is applied on the download only.
                            filter: enhance ? 'contrast(1.03) saturate(1.06)' : undefined,
                          }}
                        />
                      </div>
                    </div>

                    {/* CROP HANDLES — 4 corners + 4 edges, each independently draggable
                        (dirX/dirY pick which edge(s) that handle moves). Positioned on the
                        FRAME's corners/edges (not the video's), since the frame is what
                        actually gets cropped. Works with touch the same as mouse (Pointer
                        Events via startCropResize). */}
                    {!isFillLayout && [
                      { id: 'nw', dirX: 'w', dirY: 'n', x: frameL, y: frameT, cursor: 'nwse-resize' },
                      { id: 'n', dirX: null, dirY: 'n', x: frameL + frameW / 2, y: frameT, cursor: 'ns-resize' },
                      { id: 'ne', dirX: 'e', dirY: 'n', x: frameL + frameW, y: frameT, cursor: 'nesw-resize' },
                      { id: 'e', dirX: 'e', dirY: null, x: frameL + frameW, y: frameT + frameH / 2, cursor: 'ew-resize' },
                      { id: 'se', dirX: 'e', dirY: 's', x: frameL + frameW, y: frameT + frameH, cursor: 'nwse-resize' },
                      { id: 's', dirX: null, dirY: 's', x: frameL + frameW / 2, y: frameT + frameH, cursor: 'ns-resize' },
                      { id: 'sw', dirX: 'w', dirY: 's', x: frameL, y: frameT + frameH, cursor: 'nesw-resize' },
                      { id: 'w', dirX: 'w', dirY: null, x: frameL, y: frameT + frameH / 2, cursor: 'ew-resize' },
                    ].map(handle => (
                      <div
                        key={handle.id}
                        onPointerDown={e => startCropResize(handle.dirX, handle.dirY, e)}
                        style={{
                          position: 'absolute',
                          left: handle.x - 14,
                          top: handle.y - 14,
                          width: 28,
                          height: 28,
                          // Above the text, subtitle and logo (20-25): the logo sits
                          // just over the frame's top edge by default, and grabbing a
                          // crop handle there used to drag the logo instead.
                          zIndex: 30,
                          cursor: handle.cursor,
                          touchAction: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <span style={{
                          width: 11,
                          height: 11,
                          borderRadius: 3,
                          background: '#fff',
                          border: '1.5px solid rgba(0, 0, 0, 0.55)',
                          boxShadow: '0 1px 4px rgba(0, 0, 0, 0.4)',
                        }} />
                      </div>
                    ))}

                    {/* DRAGGABLE TITLE OVERLAY TEXT BLOCK */}
                    {!textHidden ? (
                      <div
                        onPointerDown={usesCanvasText ? undefined : e => startTextDrag(e)}
                        style={{
                          position: 'absolute',
                          left: ttx.x,
                          top: ttx.y,
                          width: ttx.w,
                          textAlign,
                          zIndex: 20,
                          cursor: usesCanvasText ? 'default' : 'grab',
                          userSelect: 'none',
                          padding: usesCanvasText ? 0 : '4px 0',
                          height: usesCanvasText ? textBlockHeight : undefined,
                          touchAction: 'none',
                          pointerEvents: usesCanvasText ? 'none' : undefined,
                        }}
                      >
                        {usesCanvasText ? (
                          // Only the visible text (the widest line's box) is the handle, so the empty space beside it never grabs the drag.
                          <div
                            data-text-handle="true"
                            onPointerDown={e => startTextDrag(e)}
                            style={{
                              position: 'absolute',
                              top: 0,
                              height: textBlockHeight,
                              left: visibleRect(0, ttx.w, textVisW, alignForPos).x,
                              width: visibleRect(0, ttx.w, textVisW, alignForPos).w,
                              cursor: 'grab',
                              touchAction: 'none',
                              pointerEvents: 'auto',
                            }}
                          />
                        ) : null}
                        {usesCanvasText ? <FloatingTextCanvas layout={floatingLayout} width={ttx.w} height={textBlockHeight} highlightColor={keyWordColor} options={canvasTextOptions} scale={EXPORT_SCALE} /> : null}
                        {!usesCanvasText && lines.map((line, index) => (
                          <div
                            key={`${line}-${index}`}
                            style={{
                              width: '100%',
                              textAlign,
                              marginBottom: index < lines.length - 1 ? lineGap : 0,
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-block',
                                maxWidth: '100%',
                                padding: textStyle === 'box' ? '5px 10px' : 0,
                                borderRadius: textStyle === 'box' ? 6 : 0,
                                background: textStyle === 'box' ? 'rgba(10, 15, 25, 0.76)' : 'transparent',
                                color: textColor,
                                fontFamily: overlayFont(fontKey).stack,
                                fontWeight: overlayFont(fontKey).weight,
                                fontSize: drawFontSize,
                                lineHeight: 1.25,
                                whiteSpace: 'nowrap',
                                textShadow: shouldShadowText ? '0 2px 8px rgba(0, 0, 0, 0.8)' : 'none',
                              }}
                            >
                              {lineSegments(line, redWordSet).map((segment, segmentIndex) => (segment.red
                                ? <span key={segmentIndex} style={{ color: keyWordColor, WebkitTextStroke: `${keyWordStroke(drawFontSize)}px ${keyWordColor}` }}>{segment.text}</span>
                                : segment.text))}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {/* PROGRESS BAR: on the video's bottom edge, under the text and logo, as in the download */}
                    {PROGRESS_BAR_ENABLED && progressBar ? (
                      <div
                        className="editor-progress-bar"
                        style={{
                          position: 'absolute',
                          left: frameL,
                          top: frameT + frameH - PROGRESS_BAR_HEIGHT,
                          width: frameW,
                          height: PROGRESS_BAR_HEIGHT,
                          background: 'rgba(0, 0, 0, 0.35)',
                          zIndex: 12,
                          pointerEvents: 'none',
                          overflow: 'hidden',
                        }}
                      >
                        <div ref={progressFillRef} style={{ width: '100%', height: '100%', background: progressBarColor, transform: 'scaleX(0)', transformOrigin: 'left center' }} />
                      </div>
                    ) : null}
                    {PROGRESS_BAR_ENABLED && progressBar && progressEmoji ? (
                      <span
                        ref={progressTipRef}
                        className="editor-progress-tip"
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: frameL,
                          top: frameT + frameH - PROGRESS_BAR_HEIGHT - TIP_EMOJI_SIZE * 0.8,
                          width: TIP_EMOJI_SIZE,
                          height: TIP_EMOJI_SIZE,
                          fontSize: TIP_EMOJI_SIZE * 0.82,
                          fontFamily: TIP_EMOJI_FONT,
                          lineHeight: `${TIP_EMOJI_SIZE}px`,
                          textAlign: 'center',
                          zIndex: 13,
                          pointerEvents: 'none',
                          transform: 'translateX(0px)',
                        }}
                      >
                        {progressEmoji}
                      </span>
                    ) : null}

                    {/* DRAGGABLE WATERMARK LOGO */}
                    {logo && !isCanvasLayout ? (
                      <>
                        <img
                          src={logo}
                          alt="Brand logo"
                          draggable={false}
                          style={{
                            position: 'absolute',
                            left: logoLeft,
                            top: logoTop,
                            width: logoWidth,
                            height: logoHeight,
                            objectFit: 'contain',
                            zIndex: 25,
                            userSelect: 'none',
                            // Not clickable itself: its box includes the image's
                            // transparent padding, which covered the crop handles.
                            pointerEvents: 'none',
                          }}
                        />
                        {/* Grab area = only the logo's visible pixels. */}
                        <div
                          onPointerDown={startLogoDrag}
                          style={{
                            position: 'absolute',
                            left: logoLeft + logoBounds.l * logoWidth,
                            top: logoTop + logoBounds.t * logoHeight,
                            width: Math.max(12, (logoBounds.r - logoBounds.l) * logoWidth),
                            height: Math.max(12, (logoBounds.b - logoBounds.t) * logoHeight),
                            zIndex: 25,
                            cursor: 'grab',
                            touchAction: 'none',
                          }}
                        />
                      </>
                    ) : null}

                    {/* SECOND TEXT OVERLAY (caption2) — positioned below video frame, above watermark.
                        Draggable like hook text, with alignment, color, style support. */}
                    {caption2Shown ? (
                      <div
                        style={{
                          position: 'absolute',
                          left: caption2X,
                          top: caption2Y,
                          width: caption2Transform.w,
                          zIndex: 21,
                          userSelect: 'none',
                        }}
                        onMouseDown={() => setCaption2DragPos({ x: caption2X, y: caption2Y })}
                        onMouseUp={() => setCaption2DragPos(null)}
                      >
                        {caption2Layout?.lines?.length ? <FloatingTextCanvas layout={caption2Layout} width={caption2Transform.w} height={caption2BlockHeight} highlightColor={keyWordColor} options={caption2Options} scale={EXPORT_SCALE} /> : null}
                        {caption2Lines.map((line, i) => (
                          <div key={i} style={{ display: 'flex', justifyContent: caption2AlignEff === 'left' ? 'flex-start' : caption2AlignEff === 'right' ? 'flex-end' : 'center', margin: '0 0 4px 0' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                fontFamily: overlayFont(fontKey).stack,
                                fontWeight: overlayFont(fontKey).weight,
                                fontSize: caption2DrawSize,
                                color: caption2Color,
                                padding: caption2StyleEff === 'box' ? '4px 8px' : '0',
                                backgroundColor: caption2StyleEff === 'box' ? 'rgba(10, 15, 25, 0.76)' : 'transparent',
                                borderRadius: '4px',
                                ...(caption2Shadow && {
                                  textShadow: `0 2px 8px rgba(0, 0, 0, 0.8)`,
                                }),
                              }}
                            >
                              {line}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {/* FIXED BOTTOM-CENTER BRAND WATERMARK (not draggable, always centered).
                        Anchored to the cropped video frame's own bottom edge (frameT + frameH),
                        not the stage's, so it sits on the video instead of in a letterboxed
                        background bar beneath it. */}
                    {/* ACCOUNT-NAME WATERMARK: faint, near the bottom of the visible video, same as the
                        download (accountWatermark.js). */}
                    {accountWatermarkText() ? (
                      <div style={{ ...accountWatermarkStyle(accountWatermarkFrame, EXPORT_SCALE, overlayFont(fontKey).stack), zIndex: 22 }}>
                        {accountWatermarkText()}
                      </div>
                    ) : null}
                    {WATERMARK_ENABLED && brandWatermarkText.trim() ? (
                      <div
                        style={{
                          position: 'absolute',
                          left: frameL,
                          width: frameW,
                          top: frameT + frameH - (brandWatermarkDrawSize + 14),
                          textAlign: 'center',
                          zIndex: 22,
                          pointerEvents: 'none',
                          userSelect: 'none',
                        }}
                      >
                        <span
                          style={{
                            display: 'inline-block',
                            fontFamily: overlayFont(fontKey).stack,
                            fontWeight: overlayFont(fontKey).weight,
                            fontSize: brandWatermarkDrawSize,
                            color: brandWatermarkColor,
                            letterSpacing: '0.035em',
                          }}
                        >
                          {brandWatermarkText}
                        </span>
                      </div>
                    ) : null}

                  </div>

                  {/* LIVE SUBTITLES: the download's own .ass drawn by libass (WebAssembly) over the stage, timed from the video */}
                  {/* While the finger is down the canvas just slides (CSS); the new place is saved when it lets go, so no subtitle file is built per move. */}
                  <div style={{ position: 'absolute', left: 0, top: 0, width: stageWidth, height: stageHeight, pointerEvents: 'none', transform: subtitleDrag ? `translate(${subtitleDrag.dx}px, ${subtitleDrag.dy}px)` : undefined }}>
                    <CaptionLive refresh={captionRetry} canvasId={canvasEff} videoRef={videoRef} clipId={clip?.clip_id} kit={liveCaptionKit} enabled={liveSubtitlesOn} videoReady={videoReady} width={stageWidth} height={stageHeight} />
                  </div>
                  {/* On every other tab the subtitles can still be moved: a small grab handle at the subtitles' left edge (R158) */}
                  {liveSubtitlesOn && tab !== 'subtitles' ? (
                    <div
                      onPointerDown={startSubtitleDrag}
                      title="Drag to move the subtitles"
                      style={{
                        position: 'absolute',
                        left: 6,
                        top: Math.min(stageHeight - 26, Math.max(0, (subtitleDrag ? subtitleY + subtitleDrag.dy / stageHeight : subtitleY) * stageHeight - 12)),
                        zIndex: 32,
                        cursor: 'grab',
                        touchAction: 'none',
                        padding: '3px 8px',
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#fff',
                        background: 'rgba(0,0,0,0.55)',
                        border: '1px solid rgba(255,255,255,0.4)',
                        borderRadius: 999,
                        userSelect: 'none',
                      }}
                    >⠿ Subtitles</div>
                  ) : null}
                  {/* CENTRE GUIDES (R168): faint while anything is being dragged, bright with a glow when it has snapped to that centre line. Above the video and subtitles. */}
                  {snapLines.show ? (
                    <div style={{ position: 'absolute', left: 0, top: 0, width: stageWidth, height: stageHeight, pointerEvents: 'none', zIndex: 40, overflow: 'hidden' }} data-testid="centre-guides">
                      <div data-testid="guide-v" data-snapped={snapLines.v ? '1' : '0'} style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: snapLines.v ? 2 : 1, marginLeft: snapLines.v ? -1 : -0.5, background: snapLines.v ? '#3fd0ff' : 'rgba(99,202,255,0.38)', boxShadow: snapLines.v ? '0 0 8px 1px rgba(63,208,255,0.9)' : 'none' }} />
                      <div data-testid="guide-h" data-snapped={snapLines.h ? '1' : '0'} style={{ position: 'absolute', top: '50%', left: 0, right: 0, height: snapLines.h ? 2 : 1, marginTop: snapLines.h ? -1 : -0.5, background: snapLines.h ? '#3fd0ff' : 'rgba(99,202,255,0.38)', boxShadow: snapLines.h ? '0 0 8px 1px rgba(63,208,255,0.9)' : 'none' }} />
                    </div>
                  ) : null}
                  {liveSubtitlesOn && tab === 'subtitles' ? (
                    <div
                      onPointerDown={startSubtitleDrag}
                      title="Drag to move the subtitles"
                      style={{
                        position: 'absolute',
                        left: 0,
                        width: stageWidth,
                        top: Math.min(stageHeight * 0.82, Math.max(0, (subtitleDrag ? subtitleY + subtitleDrag.dy / stageHeight : subtitleY) * stageHeight - stageHeight * 0.09)),
                        height: stageHeight * 0.18,
                        zIndex: 32,
                        cursor: 'grab',
                        touchAction: 'none',
                        border: '1px dashed rgba(255,255,255,0.35)',
                        borderRadius: 8,
                      }}
                    />
                  ) : null}

                </div>
              </div>
            </div>

            {/* TIMELINE MEDIA CONTROLS BAR */}
            <div className="glass-thin editor-playbar" style={{ width: stageWidth, flexDirection: 'column', gap: 6, padding: '8px 12px' }}>

              {/* Row 1: Play + progress + time */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                <button type="button" className="btn btn-solid-white btn-sm" style={{ flexShrink: 0 }} onClick={() => setPlaying(prev => !prev)}>
                  <span className="material-symbols-outlined" style={{ fontSize: 18, fontVariationSettings: "'FILL' 1" }}>
                    {playing ? 'pause' : 'play_arrow'}
                  </span>
                </button>

                <div className="editor-progress" style={{ flex: 1 }}>
                  <div className="editor-time-row">
                    <span>{formatTime(currentTime)}</span>
                    <span>{formatTime(duration)}</span>
                  </div>
                  <div className="editor-progress-track" onClick={handleSeek}>
                    <div className="editor-progress-fill" style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }} />
                  </div>
                </div>
              </div>

              {/* Row 2: Volume */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                <span className="material-symbols-outlined" style={{ fontSize: 15, color: 'var(--text-soft)', flexShrink: 0 }}>
                  {volume === 0 ? 'volume_off' : volume < 0.5 ? 'volume_down' : 'volume_up'}
                </span>
                <input
                  type="range"
                  className="range"
                  min="0"
                  max="2"
                  step="0.01"
                  value={volume}
                  onChange={event => setVolume(parseFloat(event.target.value))}
                  style={{ flex: 1 }}
                />
                <span style={{ fontSize: 11, width: 34, textAlign: 'right', flexShrink: 0, fontWeight: volume > 1.0 ? 700 : 500, color: volume > 1.0 ? 'var(--ok)' : 'var(--text-secondary)' }}>
                  {Math.round(volume * 100)}%
                </span>
              </div>
            </div>


          </div>
        </section>


        {/* RIGHT COLUMN: The editor dashboard panel switches tab forms */}
        <aside className={controlPaneClass}>

          {/* MOBILE SHEET HEADER: title of the open tool + Done to close the sheet. */}
          <div className="editor-sheet-head">
            <span className="editor-sheet-title">
              {activeTool ? <span className="material-symbols-outlined">{activeTool.icon}</span> : null}
              {activeTool?.label || 'Edit'}
            </span>
            <button type="button" className="editor-sheet-done" onClick={() => setPanelOpen(false)}>
              Done
            </button>
          </div>

          {/* DESKTOP TAB HEADER (hidden on mobile — mobile uses the bottom toolbar) */}
          <section className="editor-card editor-desktop-tabs">
            <div className="editor-tab-list">
              {visibleTabs.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`editor-tab${tab === item.id ? ' active' : ''}`}
                  onClick={() => setTab(item.id)}
                >
                  <span className="material-symbols-outlined">{item.icon}</span>
                  <span className="editor-tab-label">{item.label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* ACTIVE TOOL SETTINGS PANEL CARDS */}
          <section className={`editor-card editor-tool-card${wideControls ? ' editor-card-wide' : ''}`}>

            {/* TAB 1: OVERLAY CUSTOMIZER (text hook headers) */}
            {tab === 'overlay' ? (
              <div className="editor-dual-panel">

                {/* Column A: Text values */}
                <div className="editor-panel-column">
                  <label className="editor-field">
                    <span className="text-label">Overlay text</span>
                    <textarea className="glass-input" rows={2} style={{ minHeight: 52, resize: 'none' }} value={customText} onChange={event => { pinTextPosition(); setCustomText(event.target.value) }} />
                  </label>
                  {campaignDeclinedNote(clip) ? (
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{campaignDeclinedNote(clip)}</span>
                  ) : null}

                  {/* Apply the exact overlay text that was on the original input video */}
                  {clip?.original_overlay ? (
                    <button
                      className="btn btn-glass btn-sm"
                      style={{ textAlign: 'left', whiteSpace: 'normal', padding: '8px 12px' }}
                      onClick={() => { pinTextPosition(); setCustomText(cleanOverlayText(clip.original_overlay)) }}
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: 15, marginRight: 6 }}>history</span>
                      Use original input text
                    </button>
                  ) : null}

                  {/* AI hook helpers picker — collapsed by default so Alignment/Style/Color/
                      Size (below, or in Column B) are reachable without scrolling past this list. */}
                  {clip?.analysis_source === 'clipper' && (clip?.overlay_texts?.length || 0) < 5 && (
                    <div className="editor-field stack">
                      <button type="button" className="btn btn-glass btn-sm" onClick={() => writeTextOptions(false)} disabled={writingOptions} style={{ width: '100%' }}>
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{writingOptions ? 'progress_activity' : 'auto_awesome'}</span>
                        {writingOptions ? 'Writing…' : 'Write 10 text options'}
                      </button>
                      {optionsError ? <span className="subtle" style={{ fontSize: 12, color: 'var(--accent)' }}>{optionsError}</span> : null}
                    </div>
                  )}
                  {clip?.overlay_texts?.length > 1 && (
                    <div className="editor-field stack">
                      <button
                        type="button"
                        className="btn btn-glass btn-sm"
                        style={{ justifyContent: 'space-between', width: '100%' }}
                        onClick={() => setShowAiHooks(v => !v)}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>auto_awesome</span>
                          AI Suggested Hooks ({clip.overlay_texts.length})
                        </span>
                        <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                          {showAiHooks ? 'expand_less' : 'expand_more'}
                        </span>
                      </button>
                      {showAiHooks && (
                        <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 4, paddingBottom: 4 }}>
                          {clip.overlay_texts.map((txt, i) => (
                            <button
                              key={i}
                              className="btn btn-glass btn-sm"
                              style={{ textAlign: 'left', whiteSpace: 'normal', padding: '8px 12px', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
                              onClick={() => {
                                pinTextPosition()
                                setCustomText(cleanOverlayText(txt))
                                // Its own key words come along (the AI's nouns for that line), automatic again.
                                setHighlightWords(Array.isArray(clip.overlay_highlights?.[i]) ? clip.overlay_highlights[i] : [])
                                setCustomHighlightWords(null)
                                redPickAskedRef.current.add(cleanOverlayText(txt))
                                // Its paired bottom line comes along, unless the bottom text is the clipper's own.
                                const pairedBottom = aiBottomTexts[i] || ''
                                const ownBottom = caption2Text.trim() && !aiBottomList.includes(caption2Text.trim())
                                // A Clipper clip never gets a bottom text by itself (R148): its bottom options are in the Caption 2 tab.
                                if (caption2Allowed && pairedBottom && !ownBottom && clip?.analysis_source !== 'clipper') setCaption2Text(pairedBottom)
                              }}
                            >
                              <span>"{cleanOverlayText(txt)}"</span>
                              {caption2Allowed && aiBottomTexts[i] && clip?.analysis_source !== 'clipper' ? <span className="subtle" style={{ fontSize: 12 }}>↳ {aiBottomTexts[i]}</span> : null}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="row-wrap" style={{ marginTop: 8 }}>
                    <label className="row" style={{ gap: 6 }}>
                      <input type="checkbox" checked={textHidden} onChange={event => setTextHidden(event.target.checked)} />
                      <span className="text-label">Hide overlay text</span>
                    </label>
                    {/* Key words on or off for this clip (Profile sets the default). */}
                    <label className="row" style={{ gap: 6 }}>
                      <input type="checkbox" checked={redWordsOn} onChange={event => setRedWordsChoice(event.target.checked)} />
                      <span className="text-label">Coloured key words</span>
                    </label>
                  </div>

                  {/* Their colour for this clip (Profile sets the default). */}
                  {redWordsOn ? (
                    <div style={{ marginTop: 10 }}>
                      <span className="text-label">Key word colour{keyWordColorChoice ? '' : ' (from Profile)'}</span>
                      <div className="row-wrap" style={{ gap: 8, marginTop: 6 }}>
                        {KEY_WORD_COLORS.map(color => {
                          const active = keyWordHex(keyWordColorChoice ?? loadDefaultKeyWordColor()) === color.hex
                          return (
                            <button
                              key={color.id}
                              type="button"
                              aria-label={`Key word colour ${color.label}`}
                              aria-pressed={active}
                              onClick={() => setKeyWordColorChoice(color.id)}
                              className="btn btn-glass btn-sm"
                              style={{ display: 'flex', alignItems: 'center', gap: 6, borderColor: active ? color.hex : undefined, borderWidth: active ? 2 : undefined, fontWeight: active ? 700 : undefined }}
                            >
                              <span style={{ width: 14, height: 14, borderRadius: '50%', background: color.hex, display: 'inline-block' }} />
                              {color.label}
                            </button>
                          )
                        })}
                        {keyWordColorChoice ? (
                          <button type="button" className="btn btn-accent btn-sm" onClick={() => setKeyWordColorChoice(null)}>Use Profile colour</button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {/* Key words: automatic by default; tapping words makes it this clip's own choice. */}
                  {redWordsOn && textWords.length ? (
                    <div style={{ marginTop: 10 }}>
                      <span className="text-label">
                        Key words: {customHighlightWords === null ? 'automatic (tap words to choose your own)' : 'your choice'}
                      </span>
                      <div className="row-wrap" style={{ gap: 6, marginTop: 6 }}>
                        {textWords.map(word => {
                          const on = redWordSet.has(wordKey(word))
                          return (
                            <button
                              key={word}
                              type="button"
                              className="btn btn-glass btn-sm"
                              onClick={() => toggleKeyWord(word)}
                              style={{ color: on ? keyWordColor : undefined, borderColor: on ? keyWordColor : undefined, fontWeight: on ? 700 : undefined }}
                            >
                              {word}
                            </button>
                          )
                        })}
                        {customHighlightWords !== null ? (
                          <button type="button" className="btn btn-accent btn-sm" onClick={() => setCustomHighlightWords(null)}>Automatic</button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                </div>

                {/* Column B: Design values (align, styles, colors, size, offsets sliders) */}
                <div className="editor-panel-column">
                  <h4 style={{ margin: 0, fontSize: 14 }}>Overlay Styling</h4>

                  <div className="editor-field">
                    <span className="text-label">Alignment</span>
                    <div className="row-wrap">
                      <AlignButton active={textAlignEff === 'left'} icon="format_align_left" onClick={() => changeTextAlign('left')} />
                      <AlignButton active={textAlignEff === 'center'} icon="format_align_center" onClick={() => changeTextAlign('center')} />
                      <AlignButton active={textAlignEff === 'right'} icon="format_align_right" onClick={() => changeTextAlign('right')} />
                    </div>
                  </div>

                  {/* Overlay font. Each option previews in its own face so the
                      difference is visible before committing to it. */}
                  <label className="editor-field">
                    <span className="text-label">Font</span>
                    <select
                      className="glass-input"
                      value={fontKey}
                      onChange={event => setFontKey(event.target.value)}
                      style={{ fontFamily: overlayFont(fontKey).stack, fontWeight: overlayFont(fontKey).weight }}
                    >
                      {Object.entries(OVERLAY_FONTS).map(([key, font]) => (
                        <option key={key} value={key} style={{ fontFamily: font.family + ', ' + OVERLAY_FONT_FALLBACKS }}>
                          {font.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="editor-inline-field">
                    <label className="editor-field">
                      <span className="text-label">Style</span>
                      <select className="glass-input" value={effectiveTextStyle} onChange={event => { setTextStyle(event.target.value); setTextStyleSet(true) }}>
                        <option value="plain">Plain</option>
                        <option value="box">Box</option>
                        <option value="floating">Floating (big, outlined)</option>
                      </select>
                    </label>

                    {isBoxText ? (
                      <label className="editor-field">
                        <span className="text-label">Box color</span>
                        <ColorSwatchRow value={boxColor || (bgType === 'white' ? '#000000' : '#FFFFFF')} onChange={value => { setBoxColor(value); if (/^#[0-9a-f]{6}$/i.test(value)) setTextColorSet(false) }} colors={BOX_SWATCHES} />
                        {boxColor ? <button type="button" className="btn btn-glass btn-sm" style={{ marginTop: 6 }} onClick={() => setBoxColor('')}>Auto (white box, black text)</button> : <span className="subtle" style={{ fontSize: 12 }}>Auto: white box with black text (black box on a white background).</span>}
                      </label>
                    ) : null}

                    <label className="editor-field">
                      <span className="text-label">{isBoxText ? 'Text color' : 'Color'}</span>
                      <ColorSwatchRow value={isBoxText && !textColorSet ? (boxPaint(bgType, textColor, { boxColor }).textColor) : textColor} onChange={value => { setTextColor(value); setTextColorSet(true) }} />
                    </label>
                  </div>

                  <label className="editor-field">
                    <span className="text-label">Size</span>
                    <input type="range" className="range" min={usesCanvasText ? 10 : 14} max={usesCanvasText ? 29 : 64} value={usesCanvasText ? Math.min(29, Math.max(10, fontSize)) : fontSize} onChange={event => { pinTextPosition(); setFontSize(parseInt(event.target.value, 10)); setFontSizeSet(true) }} />
                    <span className="editor-value">{fontSize}px</span>
                  </label>

                  <label className="editor-field">
                    <span className="text-label">Text width</span>
                    <input type="range" className="range" min="55" max="100" value={textWidthPercent} onChange={event => { pinTextPosition(); setTextWidthPercent(parseInt(event.target.value, 10)) }} />
                    <span className="editor-value">{textWidthPercent}%</span>
                  </label>

                  <label className="editor-field">
                    <span className="text-label">Horizontal offset</span>
                    <input type="range" className="range" min="-120" max="120" value={textOffsetX} onChange={event => setTextOffsetX(parseInt(event.target.value, 10))} />
                  </label>

                  <label className="editor-field">
                    <span className="text-label">Vertical offset</span>
                    <input type="range" className="range" min="-180" max="260" value={textOffsetY} onChange={event => setTextOffsetY(parseInt(event.target.value, 10))} />
                  </label>
                </div>

              </div>
            ) : null}

            {/* TAB 2: SUBTITLES CUSTOMIZER */}
            {tab === 'subtitles' ? (
              <div className="editor-form">
                <div className="editor-panel-column">
                  <label className="row" style={{ gap: 8 }}>
                    <input type="checkbox" checked={enableCaptions} onChange={event => { setCaptionsUserSet(true); setEnableCaptions(event.target.checked) }} />
                    <span className="text-label">Enable subtitles</span>
                  </label>
                  <span className="subtle" style={{ fontSize: 12 }}>
                    {captionLoading
                      ? 'Loading real word timings... (the first time can take up to a minute)'
                      : captionError
                        ? `Subtitles could not load: ${captionError}`
                        : captionWords.length ? `Using real speaker word timings (${captionWords.length} words).` : 'No speech was found in this clip.'}
                    {captionError && !captionLoading ? (
                      <button type="button" className="btn btn-glass btn-sm" style={{ marginLeft: 8 }} onClick={() => setCaptionRetry(count => count + 1)}>
                        Retry
                      </button>
                    ) : null}
                  </span>
                  <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-glass btn-sm" onClick={redoSubtitles} disabled={redoState === 'running'}>
                      <span className={`material-symbols-outlined${redoState === 'running' ? ' anim-spin' : ''}`} style={{ fontSize: 16 }}>
                        {redoState === 'running' ? 'progress_activity' : 'refresh'}
                      </span>
                      {redoState === 'running' ? 'Redoing subtitles…' : 'Redo subtitles'}
                    </button>
                    <span className="subtle" style={{ fontSize: 12, color: redoState === 'failed' ? 'var(--danger, #ff5a5a)' : redoState === 'done' ? 'var(--success, #4ade80)' : undefined }}>
                      {redoState === 'running' ? 'About a minute. You can keep editing.'
                        : redoState === 'done' ? 'Done: words and timings redone with the new model.'
                          : redoState === 'failed' ? redoError
                            : 'Listens to the clip again with the more accurate model. For clips made before it.'}
                    </span>
                  </div>
                  {enableCaptions ? (
                    <label className="row" style={{ gap: 8 }}>
                      <input type="checkbox" checked={liveSubtitles} onChange={event => setLiveSubtitlesStored(event.target.checked)} />
                      <span className="text-label">Show subtitles on the video</span>
                      <span className="subtle" style={{ fontSize: 12 }}>(turn off if this phone is slow; "Preview 3 seconds" still works)</span>
                    </label>
                  ) : null}
                  {enableCaptions ? (
                    <CaptionPicker kit={captionKit} onChange={setCaptionKit} clipId={clip?.clip_id} ColorControl={ColorSwatchRow} defaultY={isTwitchLayout && !twitch.variant ? twitch.split : undefined} />
                  ) : (
                    <span className="subtle" style={{ fontSize: 12 }}>Subtitles are off for this clip. Turn them on to pick a style.</span>
                  )}
                </div>
              </div>
            ) : null}

            {/* TAB 3: RATIO & CROP CONTROLLER */}
            {tab === 'canvas' ? (
              <div className="editor-dual-panel">

                {/* Column A: presets selection */}
                <div className="editor-panel-column">
                  {autoClip && (isSpeakerLayout || isDuoLayout) ? (
                    <div className="editor-field" data-testid="auto-note">
                      <span className="text-label">Auto framing</span>
                      <span className="subtle" style={{ fontSize: 12 }}>
                        {faceTrack.status === 'loading' ? 'Looking at the clip to pick the framing…'
                          : autoChoice ? `Using ${isDuoLayout ? 'the Podcast split' : 'Speaker follow'} (your choice).`
                            : isDuoLayout ? 'Auto framing picked the Podcast split (two people were found).' : 'Auto framing picked Speaker follow (one person was found).'}
                      </span>
                      <div className="row-wrap">
                        <button type="button" className="btn btn-glass btn-sm" onClick={() => { const next = isDuoLayout ? 'speaker' : 'split2'; setAutoChoice(next); setFormat(next) }}>{isDuoLayout ? 'Use Speaker follow instead' : 'Use the Podcast split instead'}</button>
                      </div>
                    </div>
                  ) : null}
                  {/* Meme is always a full 9:16 picture (R157): the row only shows for a Meme clip that already has another size, so it can be set back */}
                  {format !== 'meme' || canvasId !== DEFAULT_CANVAS ? (
                    <div className="editor-field">
                      <span className="text-label">Output size</span>
                      <div className="row-wrap" role="radiogroup" aria-label="Output size">
                        {Object.entries(CANVASES).map(([id, item]) => (
                          <button key={id} type="button" role="radio" aria-checked={canvasId === id} title={item.hint} className={`btn btn-sm ${canvasId === id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setCanvasId(id)}>{item.label}</button>
                        ))}
                      </div>
                      <span className="subtle" style={{ fontSize: 12 }}>{CANVASES[canvasId]?.hint}: {CANVASES[canvasId]?.w}x{CANVASES[canvasId]?.h}. This is the size of the finished video; how the main video itself is cropped inside it is the separate video shape / crop choice.{canvasId !== DEFAULT_CANVAS ? ' Layout positions are kept as fractions of the screen; check the text and subtitles.' : ''}</span>
                    </div>
                  ) : null}
                  {isSpeakerLayout || isDuoLayout ? (
                    <div className="editor-field" data-testid="smart-crop-row">
                      <span className="text-label">Smart crop</span>
                      <span className="subtle" style={{ fontSize: 12 }}>
                        {fillCrop ? 'On: the picture is cut to the part that moves first (borders and still background gone), then framed to the output size.' : 'Off for this clip: the whole file is framed, borders and background included.'}
                      </span>
                      <button type="button" className="btn btn-glass btn-sm" disabled={smartCropState.busy} onClick={runSmartCrop}>{smartCropState.busy ? 'Measuring…' : fillCrop ? 'Measure again' : 'Run smart crop'}</button>
                      {smartCropState.note ? <span className="subtle" style={{ fontSize: 12 }}>{smartCropState.note}</span> : null}
                    </div>
                  ) : null}
                  {isTwitchLayout ? (
                    <>
                      <div className="editor-field">
                        <span className="text-label">Layout</span>
                        <div className="row-wrap" role="radiogroup" aria-label="Twitch layout">
                          {TWITCH_VARIANTS.map(id => {
                            const current = twitch.variant || 'stack'
                            return (
                              <button key={id} type="button" role="radio" aria-checked={current === id} title={TWITCH_VARIANT_INFO[id].hint} data-testid={`twitch-layout-${id}`}
                                className={`btn btn-sm ${current === id ? 'btn-solid-white' : 'btn-glass'}`}
                                onClick={() => setTwitch(prev => sanitizeTwitch({ ...prev, variant: id, camBox: camBoxForSize(prev.camBox[2], prev.split, twitchSrcW, twitchSrcH, prev.camBox, id, canvasEff) }))}>{TWITCH_VARIANT_INFO[id].name}</button>
                            )
                          })}
                        </div>
                        <span className="subtle" style={{ fontSize: 12 }}>{TWITCH_VARIANT_INFO[twitch.variant || 'stack'].hint}. The gameplay always takes the output size you chose.{isPipVariant(twitch.variant) ? ' Drag the camera on the screen to move it.' : ''}</span>
                      </div>
                      {twitchCamNotFound && !camPickerOpen ? (
                        <div className="editor-field"><span className="subtle" style={{ fontSize: 12, color: '#ffb23e' }}>Facecam not found. Tap "Choose the camera area" and drag the box over the streamer.</span></div>
                      ) : null}
                      <button type="button" className={`btn btn-sm ${camPickerOpen ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setCamPickerOpen(open => !open)}>
                        {camPickerOpen ? 'Hide the camera area picker' : 'Choose the camera area'}
                      </button>
                      {camPickerOpen ? (
                        <CamAreaPicker
                          twitch={twitch}
                          onChange={next => setTwitch(sanitizeTwitch(next))}
                          onReset={() => setTwitch(prev => sanitizeTwitch({ ...clip?.twitch, variant: prev.variant, pip: prev.pip }))}
                          srcW={twitchSrcW}
                          srcH={twitchSrcH}
                          videoUrl={clipUrl}
                          posterUrl={clip?.thumb_url ? resolveUrl(clip.thumb_url) : ''}
                          startTime={videoRef.current?.currentTime || 0}
                          notFound={twitchCamNotFound}
                          canvasId={canvasEff}
                        />
                      ) : null}
                      <label className="editor-field">
                        <span className="text-label">{isPipVariant(twitch.variant) ? 'Camera size on screen' : twitch.variant === 'side' ? 'Facecam panel width' : 'Facecam panel height'}</span>
                        <input type="range" className="range" min={Math.round(TWITCH_SPLIT_MIN * 100)} max={Math.round(TWITCH_SPLIT_MAX * 100)} value={Math.round(twitch.split * 100)}
                          onChange={event => { const split = parseInt(event.target.value, 10) / 100; setTwitch(prev => sanitizeTwitch({ ...prev, split, camBox: camBoxForSize(prev.camBox[2], split, twitchSrcW, twitchSrcH, prev.camBox, prev.variant || 'stack', canvasEff) })) }} />
                        <span className="editor-value">{Math.round(twitch.split * 100)}%</span>
                      </label>
                      <label className="editor-field">
                        <span className="text-label">Facecam size (zoom)</span>
                        <input type="range" className="range" min="8" max="100" value={Math.round(twitch.camBox[2] * 100)}
                          onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, camBox: camBoxForSize(parseInt(event.target.value, 10) / 100, prev.split, twitchSrcW, twitchSrcH, prev.camBox, prev.variant || 'stack', canvasEff) }))} />
                        <span className="editor-value">{Math.round(twitch.camBox[2] * 100)}%</span>
                      </label>
                      <label className="editor-field">
                        <span className="text-label">Facecam left / right</span>
                        <input type="range" className="range" min="0" max="100" value={Math.round((twitch.camBox[0] / Math.max(0.001, 1 - twitch.camBox[2])) * 100)}
                          onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, camBox: [(parseInt(event.target.value, 10) / 100) * (1 - prev.camBox[2]), prev.camBox[1], prev.camBox[2], prev.camBox[3]] }))} />
                      </label>
                      <label className="editor-field">
                        <span className="text-label">Facecam up / down</span>
                        <input type="range" className="range" min="0" max="100" value={Math.round((twitch.camBox[1] / Math.max(0.001, 1 - twitch.camBox[3])) * 100)}
                          onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, camBox: [prev.camBox[0], (parseInt(event.target.value, 10) / 100) * (1 - prev.camBox[3]), prev.camBox[2], prev.camBox[3]] }))} />
                      </label>
                      <label className="row" style={{ gap: 8, alignItems: 'flex-start', margin: '4px 0 10px' }} data-testid="twitch-follow-action">
                        <input type="checkbox" checked={twitchFollowOn} onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, gameFollow: event.target.checked ? undefined : false }))} style={{ marginTop: 3 }} />
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <span className="text-label">Follow the action</span>
                          <span className="subtle" style={{ fontSize: 12 }}>
                            {!twitchFollowOn ? 'Off: the gameplay stays where you put it with the sliders.'
                              : actionTrack.status === 'loading' ? 'Looking at the clip to see where the action is…'
                                : actionTrack.status === 'ready' ? 'The gameplay window follows what moves (the character, the opponent, the ball). Moving it by hand switches this off.'
                                  : actionTrack.status === 'still' ? 'Nothing moves enough to follow (a first-person game keeps the action in the middle), so the window stays put.'
                                    : actionTrack.status === 'failed' ? 'The action tracker is not available right now, so the window stays put.' : ''}
                          </span>
                        </span>
                      </label>
                      <label className="editor-field">
                        <span className="text-label">Gameplay: follow left / right</span>
                        <input type="range" className="range" min="0" max="100" value={Math.round(twitch.focusX * 100)}
                          onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, focusX: parseInt(event.target.value, 10) / 100, gameFollow: false, gameManual: true }))} />
                        <span className="editor-value">{Math.round(twitch.focusX * 100)}%</span>
                      </label>
                      <label className="editor-field">
                        <span className="text-label">Gameplay: follow up / down</span>
                        <input type="range" className="range" min="0" max="100" value={Math.round((twitch.focusY ?? 0.5) * 100)}
                          onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, focusY: parseInt(event.target.value, 10) / 100, gameFollow: false, gameManual: true }))} />
                      </label>
                      <label className="editor-field">
                        <span className="text-label">Gameplay zoom</span>
                        <input type="range" className="range" min="100" max="300" value={Math.round((twitch.gameZoom ?? 1) * 100)}
                          onChange={event => setTwitch(prev => sanitizeTwitch({ ...prev, gameZoom: parseInt(event.target.value, 10) / 100 }))} />
                        <span className="editor-value">{(twitch.gameZoom ?? 1).toFixed(1)}x</span>
                      </label>
                      <button type="button" className="btn btn-glass btn-sm" onClick={() => setTwitch(prev => sanitizeTwitch({ ...clip?.twitch, variant: prev.variant, pip: prev.pip }))}>Reset to the detected facecam</button>
                    </>
                  ) : isDuoLayout ? (
                    <>
                      <div className="editor-field">
                        <span className="text-label">Two people</span>
                        <span className="subtle" style={{ fontSize: 12 }} data-testid="duo-status">
                          {faceTrack.status === 'loading' ? 'Finding the two faces in this clip…'
                            : duoHasPair ? (duoMoves ? 'Found two people: each panel follows its own person.' : 'Found two people: one in each panel.')
                              : 'Only one person was found, so the panels show the left and right half of the picture. Move the boxes to choose who is in each panel.'}
                        </span>
                        <div className="row-wrap">
                          <button type="button" className={`btn btn-sm ${camPickerOpen ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setCamPickerOpen(open => !open)}>{camPickerOpen ? 'Hide the picker' : 'Choose who is in each panel'}</button>
                          <button type="button" className="btn btn-glass btn-sm" onClick={() => setSplit2(prev => ({ ...prev, swap: !prev.swap }))}>Swap the two people</button>
                        </div>
                      </div>
                      {duoHasPair && faceTrack.track?.pair_tracks ? (
                        <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                          <input type="checkbox" checked={!split2.still} onChange={event => setSplit2(prev => ({ ...prev, still: !event.target.checked }))} style={{ marginTop: 3 }} />
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span className="text-label">Follow each person</span>
                            <span className="subtle" style={{ fontSize: 12 }}>Each panel moves with its own person so they stay in view. Off: both panels stay where the boxes are.</span>
                          </span>
                        </label>
                      ) : null}
                      {camPickerOpen ? (
                        <CamAreaPicker
                          mode="duo"
                          canvasId={canvasEff}
                          twitch={duoGraph}
                          onChange={next => setSplit2(prev => ({ ...prev, a: prev.swap ? next.bottom : next.top, b: prev.swap ? next.top : next.bottom }))}
                          onReset={() => setSplit2(prev => ({ ...prev, a: null, b: null }))}
                          srcW={twitchSrcW}
                          srcH={twitchSrcH}
                          videoUrl={clipUrl}
                          posterUrl={clip?.thumb_url ? resolveUrl(clip.thumb_url) : ''}
                          startTime={videoRef.current?.currentTime || 0}
                        />
                      ) : null}
                      <label className="editor-field">
                        <span className="text-label">Zoom on each face</span>
                        <input type="range" className="range" min={Math.round(SPLIT_ZOOM_MIN * 10)} max={Math.round(SPLIT_ZOOM_MAX * 10)} value={Math.round(split2.zoom * 10)}
                          onChange={event => setSplit2(prev => ({ ...prev, zoom: parseInt(event.target.value, 10) / 10, a: null, b: null }))} />
                        <span className="editor-value">{split2.zoom.toFixed(1)}x</span>
                      </label>
                    </>
                  ) : isSpeakerLayout ? (
                    <>
                      <div className="editor-field">
                        <span className="text-label">Follow</span>
                        <div className="row-wrap">
                          <button type="button" className={`btn btn-sm ${speaker.follow === 'face' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, follow: 'face' }))}>Follow the speaker</button>
                          <button type="button" className={`btn btn-sm ${speaker.follow === 'speakers' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, follow: 'speakers' }))}>Switch to who talks</button>
                          <button type="button" className={`btn btn-sm ${speaker.follow === 'lock' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, follow: 'lock' }))}>Lock the position</button>
                        </div>
                        <span className="subtle" style={{ fontSize: 12 }} data-testid="speaker-status">
                          {speaker.follow === 'lock' ? 'The crop stays where you put it.'
                            : speaker.follow === 'speakers' ? (speakerSwitch.status === 'loading' ? 'Finding out who is speaking (this can take a few minutes)…'
                              : speakerSwitch.status === 'ready' ? `Cuts to whoever talks (${speakerSwitch.data.keyframes?.length || 0} cuts${speakerSwitch.data.pillarbox?.length ? `, the whole picture shows while several talk: ${speakerSwitch.data.pillarbox.length} time(s), in the download` : ''}).${speakerSwitch.data.mapping === 'guess' ? ' Which person is which was a guess: use "Swap who is who" if it cut to the wrong one.' : ''}`
                                : speakerSwitch.status === 'error' ? `${speakerSwitch.detail || 'Speaker detection is not available.'} The picture follows the face instead.` : '')
                            : faceTrack.status === 'loading' ? 'Finding the face in this clip…'
                              : faceTrack.status === 'ready' ? (talkKeyframes(faceTrack.track) ? (faceTrack.track.speaking.mode === 'motion' ? 'No face in this clip, so the picture follows where the action is.' : 'Cuts to whoever is talking (the face whose mouth moves while there is speech).') : 'Following the face: the picture moves with the speaker.')
                                : faceTrack.status === 'noface' ? (faceTrack.track?.speaking?.mode === 'motion' ? 'No face in this clip, so the picture follows where the action is.' : 'No face found in this clip, so the crop stays in the centre. Use "Lock the position" to choose where it sits.')
                                  : faceTrack.status === 'failed' ? 'The face tracker is not available right now, so the crop stays in the centre.' : ''}
                        </span>
                      </div>
                      <div className="editor-field">
                        <span className="text-label">Picture</span>
                        <div className="row-wrap">
                          <button type="button" className={`btn btn-sm ${speaker.fit !== 'bars' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, fit: 'fill' }))}>Fill the screen</button>
                          <button type="button" className={`btn btn-sm ${speaker.fit === 'bars' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, fit: 'bars' }))}>Whole picture with bars</button>
                        </div>
                        {speaker.fit === 'bars' ? (
                          <div className="row-wrap">
                            <button type="button" className={`btn btn-sm ${speaker.bars !== 'black' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, bars: 'blur' }))}>Blurred bars</button>
                            <button type="button" className={`btn btn-sm ${speaker.bars === 'black' ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, bars: 'black' }))}>Black bars</button>
                          </div>
                        ) : null}
                      </div>
                      {speaker.follow === 'speakers' && speakerSwitch.status === 'ready' ? (
                        <div className="editor-field">
                          <button type="button" className="btn btn-glass btn-sm" onClick={() => setSpeaker(prev => ({ ...prev, swap: !prev.swap }))}>Swap who is who</button>
                        </div>
                      ) : null}
                      {speaker.follow === 'face' || (speaker.follow === 'speakers' && speakerSwitch.status !== 'ready') ? (
                        <div className="editor-field">
                          <span className="text-label">Follow speed</span>
                          <div className="row-wrap">
                            {FOLLOW_SPEEDS.map(item => (
                              <button key={item.id} type="button" title={item.hint} className={`btn btn-sm ${speaker.speed === item.id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setSpeaker(prev => ({ ...prev, speed: item.id }))}>{item.label}</button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <label className="editor-field">
                          <span className="text-label">Crop position (left / right)</span>
                          <input type="range" className="range" min="0" max="100" value={Math.round(speaker.lockX * 100)}
                            onChange={event => setSpeaker(prev => ({ ...prev, lockX: parseInt(event.target.value, 10) / 100 }))} />
                          <span className="editor-value">{Math.round(speaker.lockX * 100)}%</span>
                        </label>
                      )}
                      {!speakerBars ? (
                        <label className="editor-field">
                          <span className="text-label">Zoom</span>
                          <input type="range" className="range" min="1" max="3" step="0.05" value={speaker.zoom || 1} onChange={event => setSpeaker(prev => sanitizeSpeakerChoice({ ...prev, zoom: parseFloat(event.target.value) }))} />
                          <span className="editor-value">{Math.round((speaker.zoom || 1) * 100)}%{(speaker.zoom || 1) > 1 || speaker.panY ? <button type="button" className="btn btn-sm btn-glass" style={{ marginLeft: 8 }} onClick={() => setSpeaker(prev => sanitizeSpeakerChoice({ ...prev, zoom: 1, panY: 0 }))}>Reset</button> : null}</span>
                          <span className="subtle" style={{ fontSize: 12 }}>Drag the picture to move it (left / right holds the position, up / down works once zoomed in) and pinch to zoom.</span>
                        </label>
                      ) : null}
                    </>
                  ) : isRedditLayout ? (
                    <div className="editor-field">
                      <span className="text-label">Video shape (Reddit)</span>
                      <div className="row-wrap">
                        {BLUR_SHAPES.map(item => (
                          <button key={item.id} type="button" className={`btn btn-sm ${blurShape === item.id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => { setBlurShape(item.id); setCropInsets({ l: 0, t: 0, r: 0, b: 0 }) }}>
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="editor-field">
                      <span className="text-label">Video crop ratio</span>
                      <div className="row-wrap">
                        {ratioOptions.map(item => (
                          <button key={item.label} type="button" className={`btn btn-sm ${ratio === item.label ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => changeRatio(item.label)}>
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="subtle" style={{ fontSize: 12 }}>
                    {isDuoLayout
                      ? 'Podcast split: two people, one panel each (stacked, or side by side on a wide screen). The boxes start around the two faces; move them if the wrong person is in a panel.'
                      : isSpeakerLayout
                      ? 'Speaker layout: a tall version of the video that follows the speaker\'s face. It fills the screen, so there is no background or crop frame.'
                      : isTwitchLayout
                      ? 'Twitch layout: pick a layout above (stack, side by side, circle or rounded box). Move the facecam box with the sliders until the face fills its panel, and choose which part of the gameplay stays in view.'
                      : isRedditLayout
                      ? 'Blur layout: the video is full width in the shape you pick (Auto keeps it between 4:5 and 4:3). Make it narrower with Video scale if Instagram zooms your Reels, drag the video anywhere (the text stays where it is), and use the corner handles to crop.'
                      : 'Ratio controls resize the video frame. Background colors are in the Background tab.'}
                  </div>
                </div>

                {/* Column B: Manual transformation scales sliders */}
                <div className="editor-panel-column" style={isFillLayout ? { display: 'none' } : undefined}>
                  <label className="editor-field">
                    <span className="text-label">{isRedditLayout ? 'Video scale (width)' : 'Video scale'}</span>
                    <input
                      type="range" className="range" min={isRedditLayout ? BLUR_MIN_SCALE : 0.5} max={isRedditLayout ? BLUR_MAX_SCALE : 2.6} step="0.01"
                      value={isRedditLayout ? blurWidthScale(vtx.scale) : vtx.scale}
                      onChange={event => setVtx(prev => ({ ...prev, scale: parseFloat(event.target.value) }))}
                    />
                    <span className="editor-value">{Math.round((isRedditLayout ? blurWidthScale(vtx.scale) : vtx.scale) * 100)}%</span>
                  </label>

                  {followCanApply ? (
                    <label className="row" style={{ gap: 8, alignItems: 'flex-start', margin: '4px 0 10px' }}>
                      <input type="checkbox" checked={!followOff} onChange={event => setFollowOff(!event.target.checked)} style={{ marginTop: 3 }} />
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span className="text-label">Follow people</span>
                        <span className="subtle" style={{ fontSize: 12 }}>
                          {followOff ? 'Off: the picture is cut from the centre.'
                            : followTrack.status === 'loading' ? 'Looking at the clip to find the people…'
                              : followOn ? 'The picture moves with the speaker\'s face, so nobody is cut out.'
                                : followTrack.status === 'noface' ? 'No face found in this clip, so the picture is cut from the centre.'
                                  : followTrack.status === 'failed' ? 'The face tracker is not available right now, so the picture is cut from the centre.' : ''}
                        </span>
                      </span>
                    </label>
                  ) : null}

                  {!isRedditLayout ? (
                    <label className="editor-field">
                      <span className="text-label">Video horizontal offset</span>
                      <input type="range" className="range" min="-180" max="180" value={vtx.ox} onChange={event => setVtx(prev => ({ ...prev, ox: parseInt(event.target.value, 10) }))} />
                    </label>
                  ) : (
                    <>
                      <label className="editor-field" data-testid="blur-move-x">
                        <span className="text-label">Video left / right (video only)</span>
                        <input type="range" className="range" min="-200" max="200" value={blurShiftPx} onChange={event => setVtx(prev => ({ ...prev, vx: parseInt(event.target.value, 10) }))} />
                      </label>
                      <label className="editor-field" data-testid="blur-move-y">
                        <span className="text-label">Video up / down (video only)</span>
                        <input type="range" className="range" min="-300" max="300" value={blurShiftPy} onChange={event => setVtx(prev => ({ ...prev, vy: parseInt(event.target.value, 10) }))} />
                      </label>
                      <button type="button" className="btn btn-glass btn-sm" onClick={() => setVtx(prev => ({ ...prev, vx: 0, vy: 0 }))}>Centre the video</button>
                    </>
                  )}

                  <label className="editor-field">
                    <span className="text-label">{isRedditLayout ? 'Move text + video up / down' : 'Video vertical offset'}</span>
                    <input type="range" className="range" min="-220" max="220" value={vtx.oy} onChange={event => setVtx(prev => ({ ...prev, oy: parseInt(event.target.value, 10) }))} />
                  </label>

                  <button type="button" className="btn btn-glass btn-sm" onClick={() => setVtx({ ox: 0, oy: 0, scale: 1 })}>
                    Reset video transform
                  </button>

                  {(insetL > 0 || insetT > 0 || insetR > 0 || insetB > 0) && (
                    <button
                      type="button"
                      className="btn btn-glass btn-sm"
                      onClick={() => setCropInsets({ l: 0, t: 0, r: 0, b: 0 })}
                    >
                      Reset crop
                    </button>
                  )}
                </div>

              </div>
            ) : null}

            {/* TAB 4: CANVAS STAGING BACKGROUND OPTIONS */}
            {tab === 'background' ? (
              <div className="editor-form">

                <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <input type="checkbox" checked={enhance} onChange={event => setEnhance(event.target.checked)} style={{ marginTop: 3 }} />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span className="text-label">Enhance video quality (slower download)</span>
                    <span className="subtle" style={{ fontSize: 12 }}>Light clean-up, sharpening and colour on the download. The sharpening shows in the downloaded video. Makes the download take noticeably longer.</span>
                  </span>
                </label>
                <div className="editor-field">
                  <span className="text-label">Edit variation</span>
                  <div className="row-wrap">
                    {VARIATION_LEVELS.map(level => (
                      <button key={level.id} type="button" className={`btn btn-sm ${variation === level.id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setVariationChoice(level.id)}>
                        {level.label}
                      </button>
                    ))}
                  </div>
                  <span className="subtle" style={{ fontSize: 12 }}>
                    {(VARIATION_LEVELS.find(level => level.id === variation) || VARIATION_LEVELS[1]).hint} Applied on the download. Default set in Profile.
                  </span>
                </div>

                {/* Background style buttons (none for Twitch: the two panels fill the screen) */}
                <div style={isFillLayout ? { display: 'none' } : undefined}>
                <div className="editor-field">
                  <span className="text-label">Background mode</span>
                  <div className="row-wrap">
                    {BG_OPTIONS.map(item => (
                      <button key={item.id} type="button" className={`btn btn-sm ${bgType === item.id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => setBgType(item.id)}>
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Preset background swatches grid selector */}
                <div className="editor-field">
                  <span className="text-label">Background colors</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                    {BACKGROUND_COLORS.map(color => {
                      const active = bgType === 'custom' && bgCustomColor.toLowerCase() === color.value
                      return (
                        <button
                          key={color.value}
                          type="button"
                          title={color.label}
                          onClick={() => { setBgType('custom'); setBgCustomColor(color.value) }}
                          style={{
                            width: 28,
                            height: 28,
                            borderRadius: '50%',
                            background: color.value,
                            // visible on both themes: a hairline on every swatch (a white one would vanish on the light panel) and an accent ring on the chosen one
                            border: active ? '2.5px solid var(--accent)' : '1px solid var(--border)',
                            boxShadow: active ? '0 0 0 2px var(--accent-glow), inset 0 0 0 2px var(--bg-card)' : 'inset 0 0 0 1px rgb(var(--fg-rgb) / 0.08)',
                            cursor: 'pointer',
                            padding: 0,
                            flexShrink: 0,
                            transition: 'transform 0.15s, box-shadow 0.15s',
                          }}
                        />
                      )
                    })}
                  </div>
                </div>

                {/* Custom Color color-input */}
                {bgType === 'custom' ? (
                  <label className="editor-field">
                    <span className="text-label">Custom background color</span>
                    <ColorSwatchRow value={bgCustomColor} onChange={setBgCustomColor} />
                  </label>
                ) : null}

                {/* Gaussian Blur Strength slider */}
                {bgType === 'blur' ? (
                  <>
                    <label className="editor-field">
                      <span className="text-label">Blur strength</span>
                      <input type="range" className="range" min="0" max="100" value={blurStrength} onChange={event => setBlurStrength(parseInt(event.target.value, 10))} />
                      <span className="editor-value">{blurStrength}%</span>
                    </label>
                  </>
                ) : null}
                </div>
                <div className="subtle" style={{ fontSize: 12 }}>
                  {isDuoLayout
                    ? 'Format: Podcast split. Two people, one panel each, filling the screen, so there is no background. Text on screen, a bottom text and subtitles work; there is no logo.'
                    : isSpeakerLayout
                    ? 'Format: Speaker. The video fills the screen and follows the speaker\'s face, so there is no background. Text on screen, a bottom text and subtitles work; there is no logo.'
                    : isTwitchLayout
                    ? 'Format: Twitch. Facecam and gameplay, filling the screen, so there is no background. Text on screen, a bottom text and subtitles work; there is no logo in this format.'
                    : isRedditLayout
                    ? `Format: ${formatById(format).name}. The video is full width with a slow zoom and the text above it, on any background. The bottom text goes under the video. There's no logo in this format.${bgType === 'white' ? ' On a white background, Plain text is black and Box is a black box with white text.' : bgType === 'blur' ? ' On a blurred background, Box is a solid white box with black text.' : ''}`
                    : `Format: ${formatById(format).name}. Logo, text on screen and the video, with an optional bottom text.`}
                </div>

              </div>
            ) : null}

            {/* TAB 5: IG CAPTION */}
            {tab === 'igcaption' ? (
              <div className="editor-form">
                <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="text-label">Instagram Caption</span>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm"
                    style={{ gap: 4 }}
                    onClick={() => {
                      if (!captionText) return
                      navigator.clipboard.writeText(captionText).then(() => {
                        setCaptionCopied(true)
                        setTimeout(() => setCaptionCopied(false), 2000)
                      })
                    }}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 15 }}>
                      {captionCopied ? 'check' : 'content_copy'}
                    </span>
                    {captionCopied ? 'Copied!' : 'Copy'}
                  </button>
                </div>
                <div className="row-wrap" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-glass btn-sm" style={{ gap: 4 }} onClick={shuffleCaption} disabled={captionShuffling}>
                    <span className="material-symbols-outlined" style={{ fontSize: 15 }}>{captionShuffling ? 'progress_activity' : 'auto_awesome'}</span>
                    {captionShuffling ? 'Writing…' : 'Shuffle caption'}
                  </button>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', alignSelf: 'center' }}>{clip?.campaign_prompts?.caption ? 'Writes a new caption with your saved caption prompt.' : 'New words each time, with the video credit after the first paragraph.'}</span>
                </div>
                {captionShuffleError ? <span style={{ fontSize: 12, color: 'var(--danger, #ff6b6b)' }}>{captionShuffleError}</span> : null}
                {typeof clip?.campaign_prompts?.caption === 'boolean' && clip.campaign_prompts.caption ? (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Written with your saved caption prompt.</span>
                ) : null}
                <textarea
                  className="glass-input editor-caption"
                  value={captionText || 'Caption will appear here after processing.'}
                  onChange={e => setCaptionText(e.target.value)}
                  rows={10}
                  style={{ resize: 'vertical', minHeight: 180, lineHeight: 1.6, fontSize: 13 }}
                />
              </div>
            ) : null}

            {tab === 'autoedit' ? (
              <div className="editor-form">
                <label className="row" style={{ gap: 8 }}>
                  <input type="checkbox" checked={autoEditOn} onChange={event => setAutoEditOn(event.target.checked)} />
                  <span className="text-label">Auto-Edit on the download</span>
                </label>
                <span className="subtle" style={{ fontSize: 12 }}>
                  Sound effects on the right words, background music under the voice, punch-in zooms. They are added when you download; the preview here does not play them.
                </span>
                <div className="row-wrap">
                  {AUTOEDIT_PRESETS.map(item => (
                    <button key={item.id} type="button" disabled={autoEditBusy} className={`btn btn-sm ${autoEditChoice.preset === item.id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => { const next = { ...autoEditChoice, preset: item.id }; setAutoEditChoice(next); regenerateAutoEdit(next) }}>{item.label}</button>
                  ))}
                </div>
                <span className="subtle" style={{ fontSize: 12 }}>{(AUTOEDIT_PRESETS.find(item => item.id === autoEditChoice.preset) || AUTOEDIT_PRESETS[0]).hint}</span>
                <label className="editor-field">
                  <span className="text-label">Intensity</span>
                  <input type="range" className="range" min="0" max="100" value={autoEditChoice.intensity} onChange={event => setAutoEditChoice({ ...autoEditChoice, intensity: parseInt(event.target.value, 10) })} />
                  <span className="editor-value">{autoEditChoice.intensity}%</span>
                </label>
                <label className="row" style={{ gap: 8 }}>
                  <input type="checkbox" checked={autoEditChoice.music} onChange={event => setAutoEditChoice({ ...autoEditChoice, music: event.target.checked })} />
                  <span className="text-label">Background music</span>
                </label>
                <label className="editor-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" checked={Boolean(autoEditChoice.visuals)} onChange={event => setAutoEditChoice({ ...autoEditChoice, visuals: event.target.checked })} />
                  <span className="text-label">Punch-in zooms and shakes (they change the framing, so the download will not match the preview exactly)</span>
                </label>
                {autoEdit?.music ? (
                  <label className="editor-field">
                    <span className="text-label">Music volume (lower = quieter under the voice)</span>
                    <input type="range" className="range" min="-24" max="-8" value={autoEdit.music.gain_db}
                      onChange={event => { const db = parseFloat(event.target.value); setAutoEditChoice(previous => ({ ...previous, musicDb: db })); setAutoEdit(previous => ({ ...previous, music: { ...previous.music, gain_db: db } })) }} />
                    <span className="editor-value">{autoEdit.music.gain_db} dB</span>
                  </label>
                ) : null}
                <button type="button" className="btn btn-glass btn-sm" disabled={autoEditBusy} onClick={() => regenerateAutoEdit()}>
                  {autoEditBusy ? 'Working…' : (autoEdit ? 'Regenerate auto-edit' : 'Make an auto-edit')}
                </button>
                {autoEditError ? <div className="subtle" style={{ fontSize: 12, color: 'var(--danger)' }}>{autoEditError}</div> : null}
                {!autoEdit && autoEditOn ? <div className="subtle" style={{ fontSize: 12 }}>No edit made for this clip yet. One is made for you when you download it; press the button to see (and change) it first.</div> : null}
                {autoEdit ? (
                  <div className="editor-field" style={{ gap: 4 }}>
                    <span className="text-label">What was added ({autoEdit.source === 'gemini' ? 'AI plan' : 'rule-based plan'})</span>
                    {autoEdit.music ? <div className="subtle" style={{ fontSize: 12 }}>Music: {autoEdit.music.track_id.replace(/_/g, ' ')}</div> : <div className="subtle" style={{ fontSize: 12 }}>No music</div>}
                    {[['sfx', 'Sound', item => item.id.replace(/_\d+$/, '').replace(/_/g, ' ')], ['zooms', 'Zoom', item => `to ${Math.round(item.to * 100)}%`], ['shakes', 'Shake', () => 'on the hit'], ['flashes', 'Flash', () => 'white']].flatMap(([key, label, name]) => (autoEdit[key] || []).map((item, index) => (
                      <div key={`${key}-${index}`} className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn-glass btn-sm" title="Go to this moment" onClick={() => seekTo(item.t)} style={{ flex: '0 0 auto', fontVariantNumeric: 'tabular-nums', paddingLeft: 8, paddingRight: 8 }}>{formatSfxTime(item.t)}</button>
                        <span style={{ flex: '1 1 auto', minWidth: 0, fontSize: 13 }}>{label}: {name(item)}</span>
                        <button type="button" className="btn btn-danger btn-sm" aria-label={`Delete ${label}`} onClick={() => removeAutoEditItem(key, index)} style={{ flex: '0 0 auto', paddingLeft: 8, paddingRight: 8 }}>
                          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span>
                        </button>
                      </div>
                    )))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {tab === 'sounds' ? (
              <div className="editor-form">
                <label className="row" style={{ gap: 8 }}>
                  <input type="checkbox" checked={sfxEnabled} onChange={event => setSfxEnabled(event.target.checked)} />
                  <span className="text-label">Sound effects</span>
                </label>
                <span className="subtle" style={{ fontSize: 12 }}>
                  Placed by AI on the clip's key moments, soft under the voice. Press play to hear them with the video. A riser builds up to its time; "Here" moves a sound to where the video is now.
                </span>

                {sfx.length ? sfx.map((effect, index) => (
                  <div key={`${index}-${effect.t}-${effect.sound}`} className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'nowrap', opacity: sfxEnabled ? 1 : 0.5 }}>
                    <button type="button" className="btn btn-glass btn-sm" title="Go to this moment" onClick={() => seekTo(soundTiming(effect).start)} style={{ flex: '0 0 auto', fontVariantNumeric: 'tabular-nums', paddingLeft: 8, paddingRight: 8 }}>
                      {formatSfxTime(effect.t)}
                    </button>
                    <select
                      className="glass-input"
                      aria-label="Sound"
                      value={effect.sound}
                      onChange={event => updateSfx(index, { sound: event.target.value })}
                      style={{ flex: '1 1 auto', minWidth: 0, paddingLeft: 10, paddingRight: 4 }}
                    >
                      {SOUND_EFFECTS.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-glass btn-sm" title={`Hear the ${soundLabel(effect.sound)}`} aria-label="Hear it" onClick={() => sfxPlayerRef.current?.play(effect.sound)} style={{ flex: '0 0 auto', paddingLeft: 8, paddingRight: 8 }}>
                      <span className="material-symbols-outlined" style={{ fontSize: 16 }}>volume_up</span>
                    </button>
                    <button type="button" className="btn btn-glass btn-sm" title="Move this sound to where the video is now" onClick={() => updateSfx(index, { t: playheadTime() })} style={{ flex: '0 0 auto', paddingLeft: 8, paddingRight: 8 }}>
                      Here
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" aria-label="Delete sound" onClick={() => removeSfx(index)} style={{ flex: '0 0 auto', paddingLeft: 8, paddingRight: 8 }}>
                      <span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span>
                    </button>
                  </div>
                )) : (
                  <div className="subtle" style={{ fontSize: 12 }}>No sounds on this clip yet.</div>
                )}

                <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="glass-input"
                    aria-label="Sound to add"
                    value={newSfxSound}
                    onChange={event => setNewSfxSound(event.target.value)}
                    style={{ flex: '1 1 96px', minWidth: 96 }}
                  >
                    {SOUND_EFFECTS.map(item => (
                      <option key={item.id} value={item.id}>{item.label}</option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-glass btn-sm" onClick={addSfxHere} disabled={sfx.length >= 8}>
                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>add</span>
                    Add at {formatSfxTime(currentTime)}
                  </button>
                </div>
              </div>
            ) : null}

            {tab === 'progress' ? (
              <div className="editor-form">
                <label className="row" style={{ gap: 8 }}>
                  <input type="checkbox" checked={progressBar} onChange={event => setProgressBar(event.target.checked)} />
                  <span className="text-label">Progress bar</span>
                </label>
                <span className="subtle" style={{ fontSize: 12 }}>
                  A thin bar on the bottom edge of the video that fills up as the clip plays, so viewers see it's short.
                </span>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', opacity: progressBar ? 1 : 0.5 }}>
                  {HIGHLIGHT_COLORS.map(color => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`Progress bar colour ${color}`}
                      onClick={() => { setProgressBar(true); setProgressBarColor(color) }}
                      style={{ flex: '0 0 auto', width: 30, height: 30, minWidth: 30, minHeight: 30, padding: 0, borderRadius: 999, background: color, border: progressBarColor.toLowerCase() === color.toLowerCase() ? '3px solid var(--accent, #ff7a1a)' : '1px solid var(--line)', cursor: 'pointer' }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Progress bar colour, any colour"
                    value={progressBarColor.toLowerCase()}
                    onChange={event => { setProgressBar(true); setProgressBarColor(event.target.value.toUpperCase()) }}
                    style={{ flex: '0 0 auto', width: 34, height: 30, minHeight: 30, padding: 0, border: HIGHLIGHT_COLORS.includes(progressBarColor.toUpperCase()) ? '1px solid var(--line)' : '3px solid var(--accent, #ff7a1a)', borderRadius: 6, background: 'transparent', cursor: 'pointer' }}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
                  <span className="text-label">Moving emoji</span>
                  <span className="subtle" style={{ fontSize: 12 }}>Rides the tip of the bar as the clip plays. Picked to match the clip's mood.</span>
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center', opacity: progressBar ? 1 : 0.5 }}>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm"
                    aria-label="No moving emoji"
                    onClick={() => setProgressEmoji('')}
                    style={{ height: 36, border: !progressEmoji ? '2px solid var(--accent, #ff7a1a)' : undefined }}
                  >
                    None
                  </button>
                  {TIP_EMOJIS.map(emoji => (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={`Moving emoji ${emoji}`}
                      onClick={() => { setProgressBar(true); setProgressEmoji(emoji) }}
                      style={{ flex: '0 0 auto', width: 38, height: 38, padding: 0, fontSize: 20, lineHeight: 1, fontFamily: TIP_EMOJI_FONT, borderRadius: 10, background: 'transparent', cursor: 'pointer', border: progressEmoji === emoji ? '2px solid var(--accent, #ff7a1a)' : '1px solid var(--line)' }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* TAB 6: BRANDING LOGO UPLOADER */}
            {tab === 'logo' ? (
              <div className="editor-form">

                {/* Logo file selection click */}
                <button type="button" className="btn btn-glass" onClick={() => logoInputRef.current?.click()}>
                  <span className="material-symbols-outlined" style={{ fontSize: 17 }}>upload</span>
                  {logo ? 'Replace logo' : 'Upload logo'}
                </button>

                {/* Hidden input accepts image file formats */}
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={event => {
                    const file = event.target.files?.[0]
                    // Lets the same file be picked again (the input would otherwise not fire).
                    event.target.value = ''
                    if (!file) return
                    if (file.size > MAX_DEFAULT_LOGO_BYTES) {
                      window.alert('Logo is too large (max 2 MB)')
                      return
                    }
                    // Stored as a durable data: URL (not a blob: URL, which dies when
                    // the page unloads). Applies to this clip; hold to make it default.
                    uploadLogoForClip(file)
                  }}
                />

                {logoSavedMsg ? (
                  <div className="subtle" style={{ fontSize: 12, color: logoSavedMsg === 'Saving…' ? undefined : logoSavedMsg.startsWith('Saved') ? 'var(--success, #4ade80)' : 'var(--danger, #ff5a5a)' }}>
                    {logoSavedMsg}
                  </div>
                ) : null}

                {/* Active logo layout details */}
                {logo ? (
                  <>
                    <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                      {logo === savedDefaultLogo ? (
                        <span className="subtle" style={{ fontSize: 12, fontWeight: 700, color: 'var(--success, #4ade80)' }}>
                          ✓ This is your default logo — used on every new clip.
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-glass btn-sm"
                            onMouseDown={startLogoLongPress}
                            onMouseUp={cancelLogoLongPress}
                            onMouseLeave={cancelLogoLongPress}
                            onTouchStart={startLogoLongPress}
                            onTouchEnd={cancelLogoLongPress}
                            onTouchMove={cancelLogoLongPress}
                            onContextMenu={event => event.preventDefault()}
                          >
                            Hold to save as default
                          </button>
                          <span className="subtle" style={{ fontSize: 12 }}>Logo on this clip only.</span>
                        </>
                      )}
                    </div>
                    <div className="row" style={{ gap: 10 }}>
                      <img src={logo} alt="Uploaded logo" style={{ width: 56, height: 56, objectFit: 'contain', border: '1px solid var(--line)', borderRadius: 6, background: '#fff' }} />
                      <span className="subtle" style={{ fontSize: 12 }}>
                        Keep logos simple for readability in short-form feeds.
                      </span>
                    </div>

                    {/* Logo Size slider */}
                    <label className="editor-field">
                      <span className="text-label">Logo size</span>
                      <input type="range" className="range" min="0.3" max="4" step="0.05" value={logoScale} onChange={event => { setLogoScale(parseFloat(event.target.value)); setLogoScaleSet(true) }} />
                      <span className="editor-value">{Math.round(logoScale * 100)}%</span>
                    </label>

                    {/* Logo coordinate x slider */}
                    <label className="editor-field">
                      <span className="text-label">Logo horizontal position</span>
                      <input type="range" className="range" min="0" max={STAGE_W - logoWidth} value={logoLeft} onChange={event => setLogoX(parseInt(event.target.value, 10))} />
                    </label>

                    {/* Logo coordinate y slider */}
                    <label className="editor-field">
                      <span className="text-label">Logo vertical position</span>
                      <input type="range" className="range" min="0" max={STAGE_H - logoHeight} value={logoTop} onChange={event => setLogoY(parseInt(event.target.value, 10))} />
                    </label>

                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        logoIsDefaultMarkerRef.current = false
                        setLogoSavedMsg('')
                        setLogo(null)
                        setLogoX(null)
                        setLogoY(null)
                        setLogoScale(DEFAULT_LOGO_SCALE)
                        setLogoScaleSet(false)
                      }}
                    >
                      Remove from this clip
                    </button>
                  </>
                ) : (
                  <div className="subtle" style={{ fontSize: 12 }}>
                    No logo uploaded.
                  </div>
                )}
              </div>
            ) : null}

            {/* TAB 7: BRAND/NAME WATERMARK */}
            {tab === 'brandmark' ? (
              <div className="editor-form">
                <span className="subtle" style={{ fontSize: 12 }}>
                  Shown small, centered near the bottom of the video — e.g. your name or handle.
                  This is a separate overlay from any watermark already baked in when the clip was created.
                </span>

                <label className="editor-field">
                  <span className="text-label">Watermark text</span>
                  <input
                    type="text"
                    className="glass-input"
                    maxLength={60}
                    value={brandWatermarkText}
                    onChange={event => setBrandWatermarkText(event.target.value)}
                    placeholder="e.g. @yourhandle"
                  />
                </label>

                <label className="editor-field">
                  <span className="text-label">Color</span>
                  <ColorSwatchRow value={brandWatermarkColor} onChange={setBrandWatermarkColor} colors={WATERMARK_COLORS} />
                </label>

                <label className="editor-field">
                  <span className="text-label">Size</span>
                  <input
                    type="range"
                    className="range"
                    min="14"
                    max="40"
                    value={brandWatermarkFontSize}
                    onChange={event => setBrandWatermarkFontSize(parseInt(event.target.value, 10))}
                  />
                  <span className="editor-value">{brandWatermarkFontSize}px</span>
                </label>

                <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm"
                    onClick={() => {
                      const saved = loadDefaultWatermark()
                      setBrandWatermarkText(saved.text)
                      setBrandWatermarkColor(saved.color)
                      setBrandWatermarkFontSize(Math.round(20 * saved.scale))
                    }}
                  >
                    Use my saved default
                  </button>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm"
                    onMouseDown={startWatermarkLongPress}
                    onMouseUp={cancelWatermarkLongPress}
                    onMouseLeave={cancelWatermarkLongPress}
                    onTouchStart={startWatermarkLongPress}
                    onTouchEnd={cancelWatermarkLongPress}
                    onTouchMove={cancelWatermarkLongPress}
                    onContextMenu={event => event.preventDefault()}
                  >
                    Hold to save as default
                  </button>
                </div>
                {watermarkSavedMsg ? (
                  <span className="subtle" style={{ fontSize: 12, color: 'var(--success, #3ecf8e)' }}>
                    {watermarkSavedMsg}
                  </span>
                ) : null}

                {brandWatermarkText ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setBrandWatermarkText('')}
                  >
                    Clear watermark
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* TAB: CAPTION 2 (second text overlay — positioned below video) */}
            {tab === 'caption2' ? (
              <div className="editor-form">
                <span className="subtle" style={{ fontSize: 12 }}>
                  Optional second text overlay. Meme: under the video. Reddit: right under the video. Twitch: near the bottom of the screen.
                  Styling like the text on screen: alignment, colour, size, Box.
                </span>

                <label className="editor-field">
                  <span className="text-label">Caption text</span>
                  <textarea
                    className="glass-input"
                    rows={2}
                    style={{ minHeight: 52, resize: 'none' }}
                    maxLength={200}
                    value={caption2Text}
                    onChange={event => setCaption2Text(event.target.value)}
                    placeholder="Optional second text..."
                  />
                </label>

                {/* A Clipper clip has no bottom text until the clipper adds one; the AI can write options to tap (R148). */}
                {clip?.analysis_source === 'clipper' && !aiBottomList.length ? (
                  <div className="editor-field stack">
                    <button type="button" className="btn btn-glass btn-sm" onClick={() => writeTextOptions(true)} disabled={writingOptions} style={{ width: '100%' }}>
                      {writingOptions ? 'Writing…' : 'Write bottom text options with AI'}
                    </button>
                    {optionsError ? <span className="subtle" style={{ fontSize: 12, color: 'var(--danger)' }}>{optionsError}</span> : null}
                  </div>
                ) : null}

                {/* The AI's bottom lines for this clip, to tap. */}
                {aiBottomList.length ? (
                  <div className="editor-field stack">
                    <span className="text-label">AI bottom text options</span>
                    <div style={{ maxHeight: 200, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 4 }}>
                      {aiBottomList.map(text => (
                        <button key={text} type="button" className="btn btn-glass btn-sm" style={{ textAlign: 'left', whiteSpace: 'normal', padding: '8px 12px' }} onClick={() => setCaption2Text(text)}>
                          {text}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {caption2Text.trim() ? (
                  <>
                    <label className="editor-field">
                      <span className="text-label">Alignment</span>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        {['left', 'center', 'right'].map(align => (
                          <button
                            key={align}
                            type="button"
                            className={`btn btn-sm ${caption2AlignEff === align ? 'btn-accent' : 'btn-glass'}`}
                            onClick={() => { setCaption2Align(align); setCaption2AlignSet(true) }}
                            style={{ textTransform: 'capitalize', flex: 1 }}
                          >
                            {align}
                          </button>
                        ))}
                      </div>
                    </label>

                    <label className="editor-field">
                      <span className="text-label">Color</span>
                      <ColorSwatchRow value={caption2Color} onChange={setCaption2Color} colors={CAPTION2_COLORS} />
                    </label>

                    <label className="editor-field">
                      <span className="text-label">Size</span>
                      <input
                        type="range"
                        className="range"
                        min="14"
                        max="40"
                        value={caption2FontSize}
                        onChange={event => { setCaption2FontSize(parseInt(event.target.value, 10)); setCaption2FontSizeSet(true) }}
                      />
                      <span className="editor-value">{caption2FontSize}px</span>
                    </label>

                    <label className="editor-field">
                      <span className="text-label">Style</span>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        {['plain', 'box', 'floating'].map(style => (
                          <button
                            key={style}
                            type="button"
                            className={`btn btn-sm ${caption2StyleEff === style ? 'btn-accent' : 'btn-glass'}`}
                            onClick={() => { setCaption2Style(style); setCaption2StyleSet(true) }}
                            style={{ textTransform: 'capitalize', flex: 1 }}
                          >
                            {style}
                          </button>
                        ))}
                      </div>
                    </label>

                    <label className="editor-field">
                      <span className="text-label">Vertical Offset</span>
                      <input
                        type="range"
                        className="range"
                        min="-80"
                        max="80"
                        value={caption2OffsetY}
                        onChange={event => setCaption2OffsetY(parseInt(event.target.value, 10))}
                      />
                      <span className="editor-value">{caption2OffsetY}px</span>
                    </label>

                    <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-glass btn-sm"
                        onClick={() => {
                          const saved = loadDefaultCaption2()
                          setCaption2Align(saved.align)
                          setCaption2AlignSet(saved.alignSet)
                          setCaption2Color(saved.color)
                          setCaption2FontSize(saved.fontSize)
                          setCaption2FontSizeSet(saved.fontSizeSet)
                          setCaption2Style(saved.style)
                          setCaption2StyleSet(true)
                        }}
                      >
                        Use my saved look
                      </button>
                      <button
                        type="button"
                        className="btn btn-glass btn-sm"
                        onMouseDown={startCaption2LongPress}
                        onMouseUp={cancelCaption2LongPress}
                        onMouseLeave={cancelCaption2LongPress}
                        onTouchStart={startCaption2LongPress}
                        onTouchEnd={cancelCaption2LongPress}
                        onTouchMove={cancelCaption2LongPress}
                        onContextMenu={event => event.preventDefault()}
                      >
                        Hold to save this look as default
                      </button>
                    </div>
                    {caption2SavedMsg ? (
                      <span className="subtle" style={{ fontSize: 12, color: 'var(--success, #3ecf8e)' }}>
                        {caption2SavedMsg}
                      </span>
                    ) : null}

                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => setCaption2Text('')}
                    >
                      Clear caption 2
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}

          </section>


        </aside>

        {/* Tap-away backdrop shown behind the open tool sheet (mobile). */}
        {panelOpen ? <div className="editor-sheet-backdrop" onClick={() => setPanelOpen(false)} /> : null}

        {/* MOBILE BOTTOM TOOLBAR — tap a tool to slide up its panel (reference style). */}
        <nav className="editor-toolbar">
          {visibleTabs.map(item => (
            <button
              key={item.id}
              type="button"
              className={`editor-toolbar-btn${panelOpen && tab === item.id ? ' active' : ''}`}
              onClick={() => openTool(item.id)}
            >
              <span className="material-symbols-outlined">{item.icon}</span>
              <span className="editor-toolbar-label">{item.label}</span>
            </button>
          ))}
        </nav>
      </div>

    </div>
  )
}
