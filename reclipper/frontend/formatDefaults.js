// Default settings for each format (Round 168), the pure part (no browser, so the tests can run it).
// Twin of backend/format_defaults.js (the server validates the same way and fills a new clip's starting payload with it); helpers.test.mjs pins them together.
// Saved per format as { text:{font,size,style,align,color}, subtitles:{template,mode,overrides}, bg:{type,color}, canvas, layout, zoom }, every field optional.

export const FORMAT_CARDS = [
  { id: 'meme', name: 'Meme', bg: true, canvas: false, layout: false, zoom: null },
  { id: 'reddit', name: 'Blur', bg: true, canvas: true, layout: false, zoom: null },
  { id: 'twitch', name: 'Twitch', bg: false, canvas: true, layout: true, zoom: null },
  { id: 'speaker', name: 'Speaker follow', bg: false, canvas: true, layout: false, zoom: { min: 1, max: 3, step: 0.05 } },
  { id: 'split2', name: 'Podcast split', bg: false, canvas: true, layout: false, zoom: { min: 1.5, max: 5, step: 0.1 } },
]
export const FORMAT_IDS = FORMAT_CARDS.map(card => card.id)
export const TEXT_FONTS = ['sfpro', 'quicksand', 'sansation']
export const TEXT_STYLES = ['floating', 'plain', 'box']
export const TEXT_ALIGNS = ['left', 'center', 'right']
export const BG_TYPES = ['blur', 'black', 'white', 'custom']
export const CANVAS_CHOICES = ['9:16', '1:1', '4:5', '3:4', '16:9']
export const TWITCH_LAYOUTS = ['stack', 'side', 'circle', 'rounded']
const HEX = /^#[0-9a-f]{6}$/i
const ZOOM = { speaker: [1, 3], split2: [1.5, 5] }

const pick = (value, list) => (list.includes(value) ? value : undefined)
const number = (value, lo, hi, digits = 0) => {
  const n = Number(value)
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) return undefined
  const f = 10 ** digits
  return Math.round(Math.min(hi, Math.max(lo, n)) * f) / f
}

export function sanitizeEntry(formatId, raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  const text = {}
  const t = input.text && typeof input.text === 'object' ? input.text : {}
  if (pick(t.font, TEXT_FONTS)) text.font = t.font
  if (number(t.size, 10, 30) !== undefined) text.size = number(t.size, 10, 30)
  if (pick(t.style, TEXT_STYLES)) text.style = t.style
  if (pick(t.align, TEXT_ALIGNS)) text.align = t.align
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
  if (b && (formatId === 'meme' || formatId === 'reddit') && pick(b.type, BG_TYPES)) out.bg = { type: b.type, ...(HEX.test(String(b.color || '')) ? { color: String(b.color).toLowerCase() } : {}) }
  if (formatId !== 'meme' && pick(input.canvas, CANVAS_CHOICES)) out.canvas = input.canvas
  if (formatId === 'twitch' && pick(input.layout, TWITCH_LAYOUTS)) out.layout = input.layout
  if (ZOOM[formatId]) { const z = number(input.zoom, ZOOM[formatId][0], ZOOM[formatId][1], 2); if (z !== undefined) out.zoom = z }
  return out
}

export function sanitizeFormatDefaults(raw) {
  let parsed = raw
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw) } catch { parsed = {} } }
  const all = parsed && typeof parsed === 'object' ? parsed : {}
  return Object.fromEntries(FORMAT_IDS.map(id => [id, sanitizeEntry(id, all[id])]))
}

// What a format starts with when nothing is saved for it: Meme's own look, the Reddit-style look the fill formats share, Twitch's own.
// `legacy` = the older global defaults ({ textSize, reddit: {bgType,bgColor,textStyle,textAlign,textSize}, bg: {type,color}, canvas, kit }).
export function builtInFor(formatId, legacy = {}) {
  const reddit = legacy.reddit || {}
  if (formatId === 'meme') {
    return { text: { font: 'sfpro', size: legacy.textSize || 16, style: 'plain', align: 'left', color: '#ffffff' }, subtitles: legacy.kit || null, bg: { type: legacy.bg?.type || 'black', color: legacy.bg?.color || '#111827' } }
  }
  const base = { text: { font: 'sfpro', size: reddit.textSize || 16, style: reddit.textStyle || 'floating', align: reddit.textAlign || 'center', color: '#ffffff' }, subtitles: legacy.kit || null, canvas: legacy.canvas || '9:16' }
  if (formatId === 'reddit') return { ...base, bg: { type: reddit.bgType || 'blur', color: reddit.bgColor || '#111827' } }
  if (formatId === 'twitch') return { ...base, text: { ...base.text, size: 22, style: 'box', align: 'center' }, layout: 'auto' }
  if (formatId === 'speaker') return { ...base, zoom: 1 }
  return { ...base, zoom: 3 }
}

// The values a format really starts with now: the saved ones over the older / built-in ones. This is what a card shows and what the Create page preselects.
export function effectiveFor(saved, formatId, legacy = {}) {
  const base = builtInFor(formatId, legacy)
  const own = sanitizeFormatDefaults(saved)[formatId] || {}
  return {
    ...base,
    ...own,
    text: { ...base.text, ...(own.text || {}) },
    subtitles: own.subtitles || base.subtitles,
    bg: base.bg ? { ...base.bg, ...(own.bg || {}) } : undefined,
    saved: own,
  }
}

// One change to one format: { text: {size: 20} } merges into the text, anything else replaces its field. Returns the whole sanitised setting.
export function patchFormat(saved, formatId, patch) {
  const all = sanitizeFormatDefaults(saved)
  const now = all[formatId] || {}
  const next = { ...now, ...patch }
  if (patch.text) next.text = { ...(now.text || {}), ...patch.text }
  if (patch.bg) next.bg = { ...(now.bg || {}), ...patch.bg }
  return sanitizeFormatDefaults({ ...all, [formatId]: next })
}

export const resetFormat = (saved, formatId) => sanitizeFormatDefaults({ ...sanitizeFormatDefaults(saved), [formatId]: {} })
