// The progress bar's riding emoji, shared by the editor and the Projects card so both send the
// same download request.
//
// ffmpeg can't draw colour emoji, so the browser draws the chosen emoji into a small PNG (with the
// device's own emoji font, the same way it appears everywhere else in the app) and the server
// moves that image along the bar (backend/main.js).

import { PROGRESS_BAR_ENABLED } from './lib/client'

// The emojis offered in the editor's Progress bar tab.
export const TIP_EMOJIS = ['🔥', '😂', '😭', '😱', '🤯', '👀', '🥹', '🥰', '💪', '😍', '💀', '✨', '🏃', '🚀']
// Emoji size in stage px (720 tall). Must match PROGRESS_TIP_STAGE_PX in backend/main.js.
export const TIP_EMOJI_SIZE = 20
const EXPORT_SCALE = 1920 / 720
const PNG_SIZE = Math.round(TIP_EMOJI_SIZE * EXPORT_SCALE) * 2 // drawn at 2x, scaled down by the server
// Colour emoji fonts first, so an emoji never falls back to a black-and-white text glyph.
export const TIP_EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Segoe UI Symbol", sans-serif'

const pngCache = new Map()

// The emoji as a transparent square PNG data URL, or null if this browser can't draw it.
export function renderTipEmojiPng(emoji) {
  if (!emoji) return null
  if (pngCache.has(emoji)) return pngCache.get(emoji)
  let url = null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = PNG_SIZE
    canvas.height = PNG_SIZE
    const ctx = canvas.getContext('2d')
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `${Math.round(PNG_SIZE * 0.82)}px ${TIP_EMOJI_FONT}`
    ctx.fillText(emoji, PNG_SIZE / 2, PNG_SIZE / 2 + PNG_SIZE * 0.04)
    url = canvas.toDataURL('image/png')
  } catch {
    url = null
  }
  pngCache.set(emoji, url)
  return url
}

// What a download sends as progress_bar for a clip's saved edits, or null when the bar is off
// (for this clip, or the whole feature: PROGRESS_BAR_ENABLED).
export function progressBarForExport(edits) {
  if (!PROGRESS_BAR_ENABLED || !edits?.progressBar) return null
  const emojiImage = renderTipEmojiPng(edits.progressEmoji || '')
  return { color: edits.progressBarColor ?? '#FFD400', ...(emojiImage ? { emoji_image: emojiImage } : {}) }
}
