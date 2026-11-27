// The video credit of a caption (Round 166).
//
// The account reposts videos other people made and cannot tag or collaborate with them, so every CAPTION carries a visible credit right after its
// first paragraph, a short line saying the post is for entertainment, and an invitation to DM to change the credit or have the video removed.
// The text on screen never has any of this.
//
// The AI only FINDS the owner (from what the video and its source show: watermarks, logos, handles, title cards, lower thirds, end cards, speech,
// and for a link the source channel / title). The words of the credit are written here, in code, so every caption has the same clear block and
// the AI can never invent wording or a promise. Nobody is named from how they look.

// The line the owner chose, word for word, at the end of every caption (before the emoji).
const RIGHTS_LINE = 'All rights belong to their respective owners. Posted for entertainment & educational purposes only. No copyright infringement intended.'

const DM_KNOWN = 'If you are the owner and want this credit changed or the video taken down, DM me and I will sort it right away.'
const DM_UNKNOWN = 'Owner, DM me for credit or removal and I will sort it right away.'

// What an answer of "I don't know" looks like.
const NOT_AN_OWNER = /^(unknown|unclear|unsure|none|n\/?a|nobody|no one|not (sure|clear|shown|visible|found|stated|known|available)|cannot|can'?t|couldn'?t|unable|undetermined|the (original |video )?(creator|owner|video|uploader)|original (creator|owner)|-+|\?+)(\b|$)/i

const MAX_OWNER_CHARS = 90

// An Instagram handle safe to print: "@name" (letters, digits, dots, underscores, up to 30), taken from "@name", "name" or an instagram.com link.
// Anything else (a sentence, "unknown", "none") is no handle.
function cleanHandle(value) {
  let text = String(value ?? '').trim()
  const link = /instagram\.com\/([A-Za-z0-9._]{2,30})/i.exec(text)
  if (link) text = link[1]
  text = text.replace(/^[\s"'“”‘’*_`<(\[]+|[\s"'“”‘’*_`>)\],;:!?]+$/g, '').replace(/^@/, '').replace(/\.+$/, '')
  if (!/^[A-Za-z0-9._]{2,30}$/.test(text) || /\.\./.test(text) || /^(unknown|none|n\/?a|unclear|unsure|nothing|null|no|not)$/i.test(text)) return ''
  return `@${text}`
}

// An owner name safe to print in a bracket: one line, no brackets / hashtags / links, not an "I don't know".
function cleanOwner(value) {
  const text = String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[【】\[\]<>{}|]/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/^[\s"'“”‘’*_`:=-]+|[\s"'“”‘’*_`:=-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, MAX_OWNER_CHARS)
    .trim()
  return text && !NOT_AN_OWNER.test(text) ? text : ''
}

// { owner, basis, confidence: 'confident' | 'likely' | 'unknown' } from a `CREDIT: owner=... | basis=... | confidence=...` line (or the same
// fields on separate lines). null when there is no such line at all; an answer with no usable owner comes back as confidence 'unknown'.
function parseCredit(text) {
  const source = String(text ?? '').replace(/\r/g, '')
  const line = source.split('\n').find(item => /^\s*[*_>#\s-]*credit\s*[*_]*\s*[:=]/i.test(item))
  if (!line) return null
  const body = line.replace(/^\s*[*_>#\s-]*credit\s*[*_]*\s*[:=]\s*[*_\s]*/i, '')
  const field = name => {
    const match = new RegExp(`(?:^|\\|)\\s*${name}\\s*[*_]*\\s*[:=]\\s*([^|]*)`, 'i').exec(body)
    return match ? match[1].trim() : ''
  }
  const owner = cleanOwner(field('owner'))
  const handle = owner ? cleanHandle(field('handle')) : ''
  const basis = field('basis').replace(/[【】]/g, '').slice(0, 200)
  let confidence = field('confidence').toLowerCase()
  confidence = /^confident|^certain|^sure|^high/.test(confidence) ? 'confident' : /^likely|^probabl|^medium|^possibl/.test(confidence) ? 'likely' : 'unknown'
  return { owner, handle, basis, confidence: owner ? confidence : 'unknown' }
}

// The breakdown without its credit section, and the credit that was in it. The text on screen is written from the breakdown and must never see the credit.
function splitCredit(raw) {
  const text = String(raw ?? '')
  const credit = parseCredit(text)
  const heading = /^\s*[*_#>\s]*(?:\d{1,2}\s*[.)]\s*)?[*_]*\s*video\s+(?:owner|credit|source)\b[^\n]*$/im.exec(text)
  let kept = heading ? text.slice(0, heading.index) : text
  kept = kept.split('\n').filter(line => !/^\s*[*_>#\s-]*credit\s*[*_]*\s*[:=]/i.test(line)).join('\n').trim()
  return { text: kept, credit }
}

// True when the credit names an owner we can print.
const isKnown = credit => Boolean(credit && credit.owner && credit.confidence !== 'unknown')

// The credit paragraph: a bracket that catches the eye, then the DM line.
function creditParagraph(credit) {
  const handle = isKnown(credit) ? cleanHandle(credit.handle) : ''
  return isKnown(credit)
    ? `【 VIDEO CREDIT: ${cleanOwner(credit.owner)}${handle ? ` (Instagram ${handle})` : ''} 】 ${DM_KNOWN}`
    : `【 VIDEO CREDIT: all rights belong to the original creator 】 ${DM_UNKNOWN}`
}

// One emoji for the end of the caption: the first emoji of the text, else a default.
function emojiOf(text, fallback = '🔥') {
  const found = String(text ?? '').match(/(?:\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)/u)
  return found ? found[0] : fallback
}

const isEmojiOnly = text => {
  const stripped = String(text ?? '').replace(/[\s️‍]/g, '')
  return Boolean(stripped) && /^(?:\p{Extended_Pictographic})+$/u.test(stripped)
}

// The finished caption: paragraph 1, the credit, the rest, the rights line, one emoji. `paragraphs` are the AI's paragraphs (a trailing emoji-only
// paragraph is taken as the emoji). Idempotent: a credit block or rights line already there is not added twice.
function assembleCaption({ paragraphs, credit, emoji = '', defaultEmoji = '🔥' }) {
  const list = (Array.isArray(paragraphs) ? paragraphs : String(paragraphs ?? '').split(/\n\s*\n/)).map(item => stripHashtags(item)).filter(Boolean)
  // The credit is always the SECOND paragraph: when the first block has several lines (an AI that separates its paragraphs with a single
  // line break), only its first line is paragraph 1 and the rest follow the credit.
  if (list.length && /\n/.test(list[0]) && !/【\s*video credit/i.test(list[0])) list.splice(0, 1, ...list[0].split(/\n+/).map(part => part.trim()).filter(Boolean))
  let mark = String(emoji || '').trim()
  while (list.length && isEmojiOnly(list[list.length - 1])) {
    const popped = list.pop().trim()
    mark = mark || emojiOf(popped, '')
  }
  const hasCredit = list.some(item => /【\s*video credit/i.test(item))
  const hasRights = list.some(item => /all rights belong to their respective owners/i.test(item))
  const out = list
  if (!hasCredit && out.length) out.splice(1, 0, creditParagraph(credit))
  else if (!hasCredit) out.push(creditParagraph(credit))
  if (!hasRights) out.push(RIGHTS_LINE)
  if (mark || defaultEmoji) out.push(mark || defaultEmoji)
  return out.join('\n\n')
}

// Removes #hashtags from a text (and a line left with nothing but tags): hashtags are not used.
function stripHashtags(text) {
  return String(text ?? '')
    .split('\n')
    .map(line => line.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '$1').replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// The credit-only question, for a clip whose analysis did not name the owner (or had no analysis) and for the stronger-model second look.
function buildCreditPrompt(extra = '') {
  return `You are checking who made or owns ONE video, so the person reposting it can credit them.

Watch and listen to the whole video. Look for evidence of the producer or owner: watermarks, logos, burned-in handles or channel names, lower thirds, show or channel titles, title cards, end cards, studio or network marks, a name spoken in the video ("welcome to ..."), and the source information below if there is any. If it is a scene from a film, series or other show, you may name the show or film and its year, but only when a title card, dialogue, on-screen text or the source information makes it certain, or you recognise the scene with real certainty.

Never work out who someone is from how they look. Never guess. A wrong credit is worse than none.
${extra ? `\n${extra}\n` : ''}
Reply with exactly one line and nothing else:
CREDIT: owner=<the creator, channel, studio, show or film (with year) as written or said, or unknown> | handle=<their Instagram @handle only if it is written in the video or in the source information below, else unknown> | basis=<what showed it, in a few words> | confidence=<confident, likely or unknown>`
}

module.exports = {
  RIGHTS_LINE, DM_KNOWN, DM_UNKNOWN,
  cleanOwner, cleanHandle, parseCredit, splitCredit, isKnown, creditParagraph, emojiOf, isEmojiOnly, assembleCaption, stripHashtags, buildCreditPrompt,
}
