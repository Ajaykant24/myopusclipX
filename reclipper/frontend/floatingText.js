// The "Floating" text style (Round 115): big, heavy white text with a thick black outline, centred,
// sitting straight on the background with no box. Key words (highlightWords.js) take the Profile key-word colour and
// start with a capital; colour emoji get no outline. Used by the editor's stage, the editor's
// export and the card download (Projects.jsx), so all three draw exactly the same text.
//
// Everything is laid out in EXPORT pixels (the 1080 x 1920 download), so the line breaks never
// depend on how big the preview happens to be; drawing takes a scale (canvas px per export px).

import { useEffect, useState } from 'react'
import { HIGHLIGHT_RED, capitalizeKeyWords, highlightSet, wordKey } from './highlightWords'
import { DEFAULT_OVERLAY_FONT, overlayFontSpec } from './overlayFonts'

export const FLOATING_FONT_FAMILY = '"InterDisplayBlack"'
export const FLOATING_FONT_STACK = `${FLOATING_FONT_FAMILY}, "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`
export const FLOATING_FONT_WEIGHT = 900
// Export px.
export const FLOATING_SIZE = 64
export const FLOATING_MIN_SIZE = 48
export const FLOATING_LINE_HEIGHT = 1.25
export const FLOATING_MAX_LINES = 3
// The Size slider (stage px, 16 by default) scales the text: 16 = FLOATING_SIZE, 20 = 25% bigger.
export const FLOATING_SIZE_BASE = 16
export const FLOATING_SIZE_MIN_FACTOR = 0.6
export const FLOATING_SIZE_MAX_FACTOR = 1.8
export function floatingSizeFactor(fontSize) {
  const value = Number(fontSize)
  const factor = (Number.isFinite(value) && value > 0 ? value : FLOATING_SIZE_BASE) / FLOATING_SIZE_BASE
  return Math.min(FLOATING_SIZE_MAX_FACTOR, Math.max(FLOATING_SIZE_MIN_FACTOR, factor))
}
export const FLOATING_STROKE = 7 // outside the letters
export const FLOATING_FILL = '#FFFFFF'
export const FLOATING_OUTLINE = '#000000'

function fontSpec(sizePx) {
  return `${FLOATING_FONT_WEIGHT} ${sizePx}px ${FLOATING_FONT_STACK}`
}

const EMOJI = /\p{Extended_Pictographic}/u
const EMOJI_RUN = /((?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️|⃣)+)/u

// Emoji are drawn a little bigger than the letters next to them: Inter Display Black's heavy capitals
// make an emoji at the same font size look tiny. Measured and drawn at this size everywhere, so the line
// breaks and the drawing agree.
export const EMOJI_SCALE = 1.25

// The Reddit text's three styles (Round 119). Floating is the big outlined text above; Plain and Box
// use the clip's chosen overlay font a little smaller. Sizes are export px at the Size slider's 16.
const STYLE_SIZES = {
  floating: { base: FLOATING_SIZE, min: FLOATING_MIN_SIZE },
  plain: { base: 52, min: 40 },
  box: { base: 52, min: 40 },
}
// The Box (R141): every line gets its OWN rounded box that hugs that line's width (emoji included), centred (or left/right by the
// alignment), the boxes stacked and touching, so a short last line has a narrower box than the line above it.
// Padding in x font size; a row is BOX_LINE_HEIGHT tall so an emoji (EMOJI_SCALE) never touches the edge.
const BOX_PAD_X = 0.55
const BOX_LINE_HEIGHT = 1.4
const BOX_RADIUS = 0.34
export const BOX_DEFAULT_FILL = 'rgba(10, 15, 25, 0.84)'

// options: { style: 'floating' | 'plain' | 'box', fontKey } (the font is the clip's overlay font for Plain / Box).
function fontSpecFor(sizePx, options) {
  if (!options || options.style === 'floating' || !options.style) return fontSpec(sizePx)
  return overlayFontSpec(options.fontKey || DEFAULT_OVERLAY_FONT, sizePx)
}

let measureContext = null
function measureCtx() {
  if (measureContext || typeof document === 'undefined') return measureContext
  measureContext = document.createElement('canvas').getContext('2d')
  return measureContext
}

// A line as runs: { text, emoji, key } (emoji runs get no outline; key-word runs take the highlight colour).
function lineRuns(line, set) {
  const runs = []
  for (const part of String(line).split(/(\s+)/)) {
    if (!part) continue
    const key = !/^\s+$/.test(part) && set.size > 0 && set.has(wordKey(part))
    for (const piece of part.split(EMOJI_RUN)) {
      if (!piece) continue
      runs.push({ text: piece, emoji: EMOJI.test(piece), key })
    }
  }
  return runs
}

// The width of a line at `size` (export px), emoji at EMOJI_SCALE. The one measure both the wrap and the
// drawing use.
function lineWidth(ctx, line, size, options) {
  let total = 0
  for (const run of lineRuns(line, EMPTY_SET)) {
    ctx.font = fontSpecFor(run.emoji ? size * EMOJI_SCALE : size, options)
    total += ctx.measureText(run.text).width
  }
  return total
}
const EMPTY_SET = new Set()

// Greedy word wrap at maxWidth (export px) with the font at `size`.
function wrapWords(words, maxWidth, size, options) {
  const ctx = measureCtx()
  if (!ctx) return [words.join(' ')]
  const lines = []
  let line = ''
  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (!line || lineWidth(ctx, test, size, options) <= maxWidth) {
      line = test
    } else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}

// The text's lines and size (export px): the style's base size x sizeFactor (floatingSizeFactor),
// shrinking 1 px at a time to its minimum x sizeFactor while it needs more than 3 lines; the lines are then
// balanced (the narrowest width that keeps the same number of lines, so the last line isn't left short).
// Key words already have their capital here. `options` = { style, fontKey } (default Floating).
export function layoutFloatingText(text, keyWords, maxWidth, sizeFactor = 1, options = {}) {
  const style = STYLE_SIZES[options.style] ? options.style : 'floating'
  const opts = { style, fontKey: options.fontKey }
  const baseSize = Math.round(STYLE_SIZES[style].base * sizeFactor)
  const minSize = Math.round(STYLE_SIZES[style].min * sizeFactor)
  const set = keyWords instanceof Set ? keyWords : highlightSet(keyWords)
  const shown = capitalizeKeyWords(String(text || '').replace(/\s+/g, ' ').trim(), set)
  const words = shown.split(' ').filter(Boolean)
  if (!words.length) return { lines: [], size: baseSize, lineHeight: baseSize * FLOATING_LINE_HEIGHT, height: 0, set, style, fontKey: opts.fontKey, widths: [] }
  // Box padding takes width on both sides of a line.
  const wrapWidth = style === 'box' ? maxWidth - 2 * BOX_PAD_X * baseSize : maxWidth
  let size = baseSize
  let lines = wrapWords(words, wrapWidth, size, opts)
  // Floating shrinks to fit 3 lines and balances its lines (the owner's Round 115 look). Box and Plain keep the size the
  // Size slider says (size is never about wrapping) and simply fill the first line up to the width, then wrap.
  const flowing = style === 'floating'
  while (flowing && lines.length > FLOATING_MAX_LINES && size > minSize) {
    size -= 1
    lines = wrapWords(words, wrapWidth, size, opts)
  }
  if (flowing && lines.length > 1) {
    let low = wrapWidth * 0.4
    let high = wrapWidth
    for (let step = 0; step < 14; step += 1) {
      const mid = (low + high) / 2
      if (wrapWords(words, mid, size, opts).length <= lines.length) high = mid
      else low = mid
    }
    lines = wrapWords(words, high, size, opts)
  }
  const lineHeight = size * (style === 'box' ? BOX_LINE_HEIGHT : FLOATING_LINE_HEIGHT)
  const ctx = measureCtx()
  const widths = lines.map(line => (ctx ? lineWidth(ctx, line, size, opts) : 0))
  const height = lines.length * lineHeight
  return { lines, size, lineHeight, height, set, style, fontKey: opts.fontKey, widths }
}

// The outline of stacked rows (each { left, w }, all lineHeight tall, the first at topY) as a single path with rounded corners: convex
// corners on the outside, concave ones where a row steps in or out. Exported for the pixel checks.
export function boxOutlinePath(ctx, rows, topY, lineHeight, radius) {
  const n = rows.length
  if (!n) return
  const L = rows.map(row => row.left)
  const R = rows.map(row => row.left + row.w)
  const top = index => topY + index * lineHeight
  const pts = [[L[0], top(0)], [R[0], top(0)]]
  for (let i = 1; i < n; i += 1) if (Math.abs(R[i] - R[i - 1]) > 1) pts.push([R[i - 1], top(i)], [R[i], top(i)])
  pts.push([R[n - 1], top(n)], [L[n - 1], top(n)])
  for (let i = n - 1; i >= 1; i -= 1) if (Math.abs(L[i] - L[i - 1]) > 1) pts.push([L[i], top(i)], [L[i - 1], top(i)])
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const count = pts.length
  const first = pts[0]
  const last = pts[count - 1]
  ctx.beginPath()
  ctx.moveTo((first[0] + last[0]) / 2, (first[1] + last[1]) / 2)
  for (let k = 0; k < count; k += 1) {
    const prev = pts[(k + count - 1) % count]
    const cur = pts[k]
    const next = pts[(k + 1) % count]
    const r = Math.max(0, Math.min(radius, dist(prev, cur) / 2, dist(cur, next) / 2))
    ctx.arcTo(cur[0], cur[1], next[0], next[1], r)
  }
  ctx.closePath()
}

// The width (export px) of the visible text: the widest line, plus the Box's side padding. The draggable area of the text on screen.
export function floatingVisibleWidth(layout) {
  if (!layout?.lines?.length) return 0
  const widest = Math.max(...(layout.widths?.length ? layout.widths : [0]))
  return widest + (layout.style === 'box' ? 2 * BOX_PAD_X * layout.size : 0)
}

// Draws a layout (layoutFloatingText) with its top at topY and `scale` canvas px per export px.
//  - centerX: the middle of the text block (export px); options.blockW (export px, default the widest
//    line) and options.align ('left' | 'center' | 'right') place the lines inside it. Floating is always centred.
//  - options.fill / outline: Floating's letter and outline colours (white / black unless changed).
//  - options.textColor: Plain's and Box's letter colour; options.boxFill: Box's colour.
//  - options.shadow: a soft dark shadow under Plain text (readable on a bright blurred background).
// All outlines are drawn first, then all fills, so no outline ever covers a neighbouring letter.
export function drawFloatingText(ctx, layout, centerX, topY, scale = 1, highlightColor = HIGHLIGHT_RED, options = {}) {
  if (!layout?.lines?.length) return
  const style = layout.style || 'floating'
  const size = layout.size * scale
  const lineHeight = layout.lineHeight * scale
  const fontOpts = { style, fontKey: layout.fontKey }
  const widest = Math.max(...(layout.widths?.length ? layout.widths : [0]))
  const blockW = (options.blockW ?? widest + (style === 'box' ? 2 * BOX_PAD_X * layout.size : 0)) * scale
  const align = style === 'floating' ? 'center' : (options.align || 'center')
  const padX = BOX_PAD_X * size
  const blockLeft = centerX - blockW / 2
  // Each Box row: that line's width plus padding, placed in the block by the alignment.
  const rowBox = index => {
    const w = Math.min(blockW, (layout.widths?.[index] ?? widest) * scale + 2 * padX)
    const left = align === 'left' ? blockLeft : align === 'right' ? blockLeft + blockW - w : centerX - w / 2
    return { left, w }
  }
  const fill = style === 'floating' ? (options.fill || FLOATING_FILL) : (options.textColor || FLOATING_FILL)
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.shadowColor = 'transparent'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  const measure = text => { return ctx.measureText(text).width }
  const placed = layout.lines.map((line, index) => {
    const y = topY + index * lineHeight + lineHeight / 2
    let total = 0
    const runs = lineRuns(line, layout.set).map(run => {
      ctx.font = fontSpecFor(run.emoji ? size * EMOJI_SCALE : size, fontOpts)
      const width = measure(run.text)
      total += width
      return { ...run, width }
    })
    const left = centerX - blockW / 2
    const row = style === 'box' ? rowBox(index) : null
    let x = style === 'box'
      ? (align === 'left' ? row.left + padX : align === 'right' ? row.left + row.w - padX - total : row.left + row.w / 2 - total / 2)
      : (align === 'left' ? left : align === 'right' ? left + blockW - total : centerX - total / 2)
    const placedRuns = runs.map(run => {
      const at = x
      x += run.width
      return { ...run, x: at }
    })
    return { y, runs: placedRuns, total, startX: placedRuns[0]?.x ?? centerX, lineTop: topY + index * lineHeight }
  })
  if (style === 'box') {
    // The rows form ONE connected shape (R142): outer corners rounded, and where a short row meets a longer one the inner corner
    // is rounded the other way, so there is no notch between the boxes. One path, filled once (an opaque colour is never doubled).
    ctx.fillStyle = options.boxFill || BOX_DEFAULT_FILL
    boxOutlinePath(ctx, layout.lines.map((_, index) => rowBox(index)), topY, lineHeight, BOX_RADIUS * size)
    ctx.fill()
  }
  if (style === 'floating') {
    ctx.lineWidth = FLOATING_STROKE * 2 * scale // centred on the outline, so 7 px shows outside
    ctx.strokeStyle = options.outline || FLOATING_OUTLINE
    for (const { y, runs } of placed) {
      for (const run of runs) {
        if (run.emoji || /^\s+$/.test(run.text)) continue
        ctx.font = fontSpecFor(size, fontOpts)
        ctx.strokeText(run.text, run.x, y)
      }
    }
  }
  if (style === 'plain' && options.shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
    ctx.shadowBlur = 8 * scale
    ctx.shadowOffsetY = 2 * scale
  }
  for (const { y, runs } of placed) {
    for (const run of runs) {
      if (/^\s+$/.test(run.text)) continue
      ctx.font = fontSpecFor(run.emoji ? size * EMOJI_SCALE : size, fontOpts)
      ctx.fillStyle = run.key && !run.emoji ? highlightColor : fill
      ctx.fillText(run.text, run.x, y)
    }
  }
  ctx.restore()
}

// True once the floating font has loaded (canvas text doesn't wait for web fonts by itself).
export function useFloatingFontReady() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let cancelled = false
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.load(fontSpec(FLOATING_SIZE)).then(() => { if (!cancelled) setReady(true) }, () => { if (!cancelled) setReady(true) })
    } else {
      setReady(true)
    }
    return () => { cancelled = true }
  }, [])
  return ready
}
