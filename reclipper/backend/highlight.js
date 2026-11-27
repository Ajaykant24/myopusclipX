// Key words for the TEXT ON SCREEN (the top line): the AI picks the 1 or 2 nouns of each line that the page
// draws in colour (frontend/highlightWords.js). (The subtitle key-word colouring was removed when the Caption Kit
// became the only subtitle renderer: its templates highlight the spoken word themselves.)

// Small words that never deserve the highlight, whatever the model says.
const FILLER = new Set(['i', 'a', 'an', 'the', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'is', 'it', 'its', "it's", 'so', 'like', 'just', 'you', 'we', 'he', 'she', 'they', 'me', 'my', 'was', 'be', 'are', 'that', 'this', 'for', 'with', 'um', 'uh'])

// ── Red key words in the text on screen (the top line) ──
// The AI picks the 1 or 2 nouns that carry each top line (or none); the page draws them in colour
// (frontend/highlightWords.js). Stored as lowercase words (letters and digits only), matched
// against the line's words, so the clipper can still edit the text and tap words on or off.
const MAX_OVERLAY_HIGHLIGHTS = 2

// A word as it is matched on the page: lowercase, letters and digits only. Must match
// frontend/highlightWords.js wordKey.
function overlayWordKey(word) {
  return String(word || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
}

function overlayHighlightPrompt(tops) {
  const list = tops.map((top, index) => `${index + 1}. ${top}`).join('\n')
  return `These are text-on-screen lines for short videos, numbered. In each line, 1 or 2 key words will be shown in red so the line hits harder.

For each line, pick the NOUN or two that carry it: a person's name, a place, a brand, or a thing (for example "insult", "jellies", "car", "mom", "Jackie Chan"). ONLY nouns. Never a verb, adjective, adverb, number, pronoun (he, she, they, me, him, her, it), filler (the, a, and, to, is, so, like, just, when, that, this), or emoji, and never more than 2 words for one line. If a line has no noun worth highlighting, give it an empty list. Copy each word exactly as it is written in the line.

Return a JSON array with exactly ${tops.length} entries, in the same order: for each line an array of its 0, 1 or 2 nouns, for example [["insult"],["Jackie","Chan"],[]].

Lines:
${list}`
}

// For each top line, its 1–2 red words as keys (overlayWordKey); [] for a line without any.
// Words not in the line, filler and anything past 2 are dropped. Never throws: no AI or any
// failure gives [] for every line.
async function pickOverlayHighlights(tops, callJson) {
  const lines = (tops || []).map(top => String(top || ''))
  const none = lines.map(() => [])
  if (!lines.length || typeof callJson !== 'function') return none
  try {
    const raw = await callJson(overlayHighlightPrompt(lines))
    const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) throw new Error('reply is not a list')
    return lines.map((line, index) => {
      const inLine = new Set(line.split(/\s+/).map(overlayWordKey).filter(Boolean))
      const picks = Array.isArray(parsed[index]) ? parsed[index] : (typeof parsed[index] === 'string' ? [parsed[index]] : [])
      const kept = []
      for (const pick of picks) {
        // A two-word pick ("greatest insult") counts as its words.
        for (const key of String(pick || '').split(/\s+/).map(overlayWordKey)) {
          if (!key || FILLER.has(key) || !inLine.has(key) || kept.includes(key)) continue
          if (kept.length < MAX_OVERLAY_HIGHLIGHTS) kept.push(key)
        }
      }
      return kept
    })
  } catch (error) {
    console.warn('[highlight] Red key words for the text on screen failed:', error.message)
    return none
  }
}

module.exports = { pickOverlayHighlights, overlayWordKey }
