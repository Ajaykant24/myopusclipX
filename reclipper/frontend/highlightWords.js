// Red key words in the text on screen (the top line). The AI picks 1–2 words per line on the
// server (backend/highlight.js pickOverlayHighlights); the clip keeps them as lowercase words in
// editor_payload.highlightWords, and the clipper taps words on or off in the editor. The editor's
// preview, its export and the card download (Projects.jsx) all colour words with these helpers,
// so they match.

export const HIGHLIGHT_RED = '#FF3B30'

// The colours the key words can have (Profile → "Key words"), red by default.
export const KEY_WORD_COLORS = [
  { id: 'red', label: 'Red', hex: HIGHLIGHT_RED },
  { id: 'blue', label: 'Blue', hex: '#2F80FF' },
  { id: 'yellow', label: 'Yellow', hex: '#FFD60A' },
  { id: 'violet', label: 'Violet', hex: '#A855F7' },
  { id: 'green', label: 'Green', hex: '#34C759' },
  { id: 'orange', label: 'Orange', hex: '#FF9500' },
]

// True for one of the KEY_WORD_COLORS ids.
export const isKeyWordColorId = id => KEY_WORD_COLORS.some(color => color.id === id)

// A colour id (or anything else) as a hex colour; unknown gives red.
export function keyWordHex(id) {
  return (KEY_WORD_COLORS.find(color => color.id === id) || KEY_WORD_COLORS[0]).hex
}

// A word as it is matched: lowercase, letters and digits only ("Johnson's," -> "johnsons").
// Must match backend/highlight.js overlayWordKey.
export function wordKey(word) {
  return String(word || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
}

// The saved words as a Set of keys (anything that isn't a list gives an empty set).
export function highlightSet(words) {
  return new Set((Array.isArray(words) ? words : []).map(wordKey).filter(Boolean))
}

// Small words that are never red. Must match backend/highlight.js FILLER (plus a few more).
const FILLER = new Set(['i', 'a', 'an', 'the', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'is', 'it', 'its', 'so', 'like', 'just', 'you', 'we', 'he', 'she', 'they', 'me', 'my', 'was', 'be', 'are', 'that', 'this', 'for', 'with', 'um', 'uh',
  'his', 'her', 'their', 'him', 'them', 'when', 'what', 'who', 'how', 'why', 'from', 'by', 'as', 'up', 'out', 'all', 'has', 'had', 'have', 'did', 'do', 'does', 'not', 'no', 'were', 'will', 'can', 'your', 'our', 'im', 'its', 'thats', 'dont', 'about', 'into', 'then', 'than', 'too', 'very', 'got', 'get', 'one', 'time'])
// The key words a line gets on its own, instantly, without the AI: only nouns, and the only nouns
// that can be told apart without the AI are names (a capitalised word that doesn't start the line,
// joined by the next capitalised word: "Boris Johnson"). No name means no key word. At most 2.
export function autoRedWords(text) {
  const tokens = String(text || '').split(/\s+/).filter(Boolean)
  const keys = tokens.map(wordKey)
  const usable = index => keys[index] && keys[index].length > 1 && !FILLER.has(keys[index]) && !/^\d+$/.test(keys[index])
  // A name only counts when the line isn't written in capitals throughout.
  const isName = index => index > 0 && usable(index) && /^\p{Lu}/u.test(tokens[index]) && tokens.slice(0, index + 1).some(token => /\p{Ll}/u.test(token))
  for (let index = 0; index < tokens.length; index += 1) {
    if (isName(index)) return isName(index + 1) ? [keys[index], keys[index + 1]] : [keys[index]]
  }
  return []
}

// The words that get the key-word colour for a top text: none while switched off; the clipper's
// own choice when they picked words in the editor (customWords, even an empty choice); else the
// AI's saved nouns that are still in the text; else the instant pick above. The editor's preview
// and export and the card download all use this, so they always show the same words.
export function effectiveRedWords(text, savedWords, enabled = true, customWords = null) {
  if (!enabled) return []
  const inText = new Set(String(text || '').split(/\s+/).map(wordKey).filter(Boolean))
  if (Array.isArray(customWords)) return customWords.map(wordKey).filter(key => key && inText.has(key))
  const saved = (Array.isArray(savedWords) ? savedWords : []).map(wordKey).filter(key => key && inText.has(key))
  return saved.length ? saved : autoRedWords(text)
}

// True when none of the saved words is in the text (edited text, or a clip without AI words), so
// the editor asks the AI to pick again.
export function needsRedWordPick(text, savedWords) {
  const inText = new Set(String(text || '').split(/\s+/).map(wordKey).filter(Boolean))
  return inText.size > 0 && !(Array.isArray(savedWords) ? savedWords : []).some(word => inText.has(wordKey(word)))
}

// The text as it is shown: each key word starts with a capital letter ("the jellies" -> "the
// Jellies"), so it stands out more. Done before the text is wrapped, so the line breaks account for
// the wider capital. The clipper's typed text is never changed.
export function capitalizeKeyWords(text, set) {
  if (!set || !set.size) return String(text || '')
  return String(text || '').split(/(\s+)/).map(part => (
    /^\s+$/.test(part) || !set.has(wordKey(part)) ? part : part.replace(/\p{L}/u, letter => letter.toUpperCase())
  )).join('')
}

// A line split into its words and the spaces between them, each marked red or not.
export function lineSegments(line, set) {
  return String(line || '').split(/(\s+)/).filter(part => part !== '').map(part => ({
    text: part,
    red: !/^\s+$/.test(part) && set.size > 0 && set.has(wordKey(part)),
  }))
}

// Draws one line of the top text at (x, y) with ctx's font, baseline and alignment, in `color`
// with its key words in `highlightColor` (red unless Profile chose another). Without a red word it is exactly ctx.fillText, so a clip
// without red words draws the same as before.
// Coloured letters are darker than white ones, so after a video is compressed (4:2:0 colour, and
// Instagram's re-encode) they look thinner and softer than the white words next to them. A very thin
// outline in the key word's own colour (this share of the font size) gives them back the same
// weight and crispness. Used by the canvas (strokeText) and the editor preview (-webkit-text-stroke).
export const KEY_WORD_STROKE = 0.025
export function keyWordStroke(fontSizePx) {
  const size = Number(fontSizePx)
  return Number.isFinite(size) && size > 0 ? Math.round(size * KEY_WORD_STROKE * 100) / 100 : 0
}

export function drawHighlightedLine(ctx, line, x, y, align, color, set, highlightColor = HIGHLIGHT_RED, fontSizePx = 0) {
  const segments = lineSegments(line, set)
  if (!segments.some(segment => segment.red)) {
    ctx.fillStyle = color
    ctx.fillText(line, x, y)
    return
  }
  const total = ctx.measureText(line).width
  let left = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x
  const previousAlign = ctx.textAlign
  ctx.textAlign = 'left'
  for (const segment of segments) {
    if (!/^\s+$/.test(segment.text)) {
      ctx.fillStyle = segment.red ? highlightColor : color
      ctx.fillText(segment.text, left, y)
      const stroke = segment.red ? keyWordStroke(fontSizePx) : 0
      if (stroke) {
        ctx.save()
        ctx.shadowColor = 'transparent'
        ctx.strokeStyle = highlightColor
        ctx.lineWidth = stroke
        ctx.lineJoin = 'round'
        ctx.strokeText(segment.text, left, y)
        ctx.restore()
      }
    }
    left += ctx.measureText(segment.text).width
  }
  ctx.textAlign = previousAlign
  ctx.fillStyle = color
}
