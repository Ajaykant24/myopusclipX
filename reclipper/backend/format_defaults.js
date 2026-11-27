// Default settings for each format (Round 168).
//
// Profile saves, per format, how a NEW clip of that format starts: the text on screen (font, size, style, alignment, colour), the subtitle style,
// the background, and layout choices (output size, Twitch layout, Speaker / Podcast zoom). One account setting, `rc_format_defaults`, holds them:
//   { meme: {...}, reddit: {...}, twitch: {...}, speaker: {...}, split2: {...} }      reddit = the "Blur" format
//   entry = { text: {font,size,style,align,color}, subtitles: {template,mode,overrides}, bg: {type,color}, canvas, layout, zoom }, every field optional.
// Order of precedence, highest first: what was chosen for this upload > the format's default (here) > the older global keys > the built-ins.
// Nothing here touches a clip that already exists. Everything is validated, so a hand-edited setting can never put a bad value into a clip.

const FORMAT_IDS = ['meme', 'reddit', 'twitch', 'speaker', 'split2']
const FONTS = ['sfpro', 'quicksand', 'sansation']
const STYLES = ['floating', 'plain', 'box']
const ALIGNS = ['left', 'center', 'right']
const BGS = ['blur', 'black', 'white', 'custom']
const CANVAS_IDS = ['9:16', '1:1', '4:5', '3:4', '16:9']
const LAYOUTS = ['stack', 'side', 'circle', 'rounded']
const HEX = /^#[0-9a-f]{6}$/i
const ZOOM = { speaker: [1, 3], split2: [1.5, 5] }

const pick = (value, list) => (list.includes(value) ? value : undefined)
const number = (value, lo, hi, digits = 0) => {
  const n = Number(value)
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) return undefined
  const clamped = Math.min(hi, Math.max(lo, n))
  const f = 10 ** digits
  return Math.round(clamped * f) / f
}

function sanitizeEntry(formatId, raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  const text = {}
  const t = input.text && typeof input.text === 'object' ? input.text : {}
  if (pick(t.font, FONTS)) text.font = t.font
  if (number(t.size, 10, 30) !== undefined) text.size = number(t.size, 10, 30)
  if (pick(t.style, STYLES)) text.style = t.style
  if (pick(t.align, ALIGNS)) text.align = t.align
  if (HEX.test(String(t.color || ''))) text.color = String(t.color).toLowerCase()
  if (Object.keys(text).length) out.text = text
  const s = input.subtitles && typeof input.subtitles === 'object' ? input.subtitles : null
  if (s && typeof s.template === 'string' && /^[\w-]{1,40}$/.test(s.template)) {
    out.subtitles = {
      template: s.template,
      ...(typeof s.mode === 'string' && /^[\w-]{1,12}$/.test(s.mode) ? { mode: s.mode } : {}),
      ...(s.overrides && typeof s.overrides === 'object' && !Array.isArray(s.overrides) && JSON.stringify(s.overrides).length < 2000 ? { overrides: s.overrides } : {}),
    }
  }
  const b = input.bg && typeof input.bg === 'object' ? input.bg : null
  if (b && (formatId === 'meme' || formatId === 'reddit') && pick(b.type, BGS)) {
    out.bg = { type: b.type, ...(HEX.test(String(b.color || '')) ? { color: String(b.color).toLowerCase() } : {}) }
  }
  if (formatId !== 'meme' && pick(input.canvas, CANVAS_IDS)) out.canvas = input.canvas      // Meme is always a full 9:16 picture
  if (formatId === 'twitch' && pick(input.layout, LAYOUTS)) out.layout = input.layout
  if (ZOOM[formatId]) { const z = number(input.zoom, ZOOM[formatId][0], ZOOM[formatId][1], 2); if (z !== undefined) out.zoom = z }
  return out
}

// The whole saved setting -> { meme, reddit, twitch, speaker, split2 }, each sanitised ({} when nothing is saved).
function sanitizeFormatDefaults(raw) {
  let parsed = raw
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw) } catch { parsed = {} } }
  const all = parsed && typeof parsed === 'object' ? parsed : {}
  return Object.fromEntries(FORMAT_IDS.map(id => [id, sanitizeEntry(id, all[id])]))
}

const parseFormatDefaults = user => sanitizeFormatDefaults(user?.settings?.rc_format_defaults)

// The format id the editor uses for a clip ('auto' was removed and means Speaker; Reclipper's own name for Blur is 'reddit').
const normaliseFormat = id => (id === 'auto' ? 'speaker' : id === 'blur' ? 'reddit' : FORMAT_IDS.includes(id) ? id : 'meme')

function formatDefaultsFor(user, formatId) {
  const id = normaliseFormat(formatId)
  return { id, ...parseFormatDefaults(user)[id] }
}

// Fills the starting editor payload of a new clip with the format's defaults, for every field the upload's own choice (`chosen`: a set of
// field names the caller already decided) did not decide. Returns the same payload.
//   chosen names: 'font', 'size', 'style', 'align', 'color', 'bg', 'canvas', 'subtitles', 'layout', 'zoom'
function applyFormatDefaults(payload, user, formatId, chosen = new Set()) {
  const d = formatDefaultsFor(user, formatId)
  const has = name => chosen.has(name)
  const t = d.text || {}
  if (t.font && !has('font')) payload.fontKey = t.font
  if (t.size && !has('size')) { payload.fontSize = t.size; payload.fontSizeSet = true }
  if (t.style && !has('style')) { payload.textStyle = t.style; payload.textStyleSet = true }
  if (t.align && !has('align')) { payload.textAlign = t.align; payload.textAlignSet = true }
  if (t.color && !has('color')) { payload.textColor = t.color; payload.textColorSet = true }
  if (d.subtitles && !has('subtitles')) payload.captionKit = { ...d.subtitles }
  if (d.bg && !has('bg')) { payload.bgType = d.bg.type; if (d.bg.color) payload.bgCustomColor = d.bg.color }
  if (d.canvas && !has('canvas')) payload.canvas = d.canvas
  if (d.zoom && !has('zoom')) {
    if (d.id === 'speaker') payload.speaker = { ...(payload.speaker || {}), zoom: d.zoom }
    if (d.id === 'split2') payload.split2 = { ...(payload.split2 || {}), zoom: d.zoom }
  }
  if (d.layout && !has('layout') && d.id === 'twitch') payload.twitch = { ...(payload.twitch || {}), ...(d.layout !== 'stack' ? { variant: d.layout } : {}) }
  return payload
}

module.exports = { FORMAT_IDS, FONTS, sanitizeFormatDefaults, parseFormatDefaults, formatDefaultsFor, applyFormatDefaults, normaliseFormat }
