// Captions for new clips (Round 116, reshaped in Round 166).
//
// The CODE decides everything that must hold and the AI only writes the words:
//
//   - buildBlueprint(): the ONE caption shape the owner chose (opening line, context, depth, nostalgia / takeaway, closing punch line, then one
//     emoji). Since Round 166 it no longer varies from clip to clip, and there are no hashtags.
//   - buildCaptionPrompt(): the owner's caption prompt for that shape, plus words not to use (the common words of the last captions on all
//     accounts), the analysis of the video, and the safety rules.
//   - finalizeCaption(): whatever the AI wrote is cleaned in code (hashtags, @mentions, repeated sentences, capitals, explicit words starred,
//     politics, 400 words), then caption_credit.js adds the VIDEO CREDIT block after the first paragraph, the rights line and the emoji.
//   - history: the common words of past captions are kept (caption_history.json, words only), used to tell the AI what not to reuse and to
//     reject a caption too close to a recent one, so the WORDING still differs even though the shape does not.
//
// Nothing here can promise an account is never flagged, and it can't change what the video is.

const crypto = require('crypto')
const { maskExplicitWords } = require('./clean_words')
const { assembleCaption, emojiOf, isEmojiOnly } = require('./caption_credit')

const MAX_WORDS = 400
// The body is cut to this so the whole caption, credit and rights lines included, stays under MAX_WORDS.
const BODY_WORD_CAP = 390
const HISTORY_LIMIT = 300
const GLOBAL_WINDOW = 60
const ACCOUNT_WINDOW = 10
const SIMILARITY_WINDOW = 50
const SIMILARITY_LIMIT = 0.2

// Random numbers from crypto, so two clips made at the same moment never share a blueprint.
const rng = n => (n <= 1 ? 0 : crypto.randomInt(n))
const pick = (list, random = rng) => list[random(list.length)]
function shuffle(list, random = rng) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = random(i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// ── The shape ────────────────────────────────────────────────────────────────

// What each paragraph of the body is (the owner's caption shape). The code adds the credit block after the first paragraph, then the rights
// line and the emoji after the last one.
const SLOTS = {
  OPENING: 'ONE punchy, scroll-stopping statement that names the vibe or the people involved, like a bold observation and not a description. (Example of the feel: "X trying to stay composed while Y operates on a different psychological frequency is peak cinema.")',
  CONTEXT: 'What actually happens in this specific scene: the setup, who is in it (by name only where the analysis gives a name, otherwise by role), the source film or show and its year only where the analysis states them, and the moment that lands.',
  DEPTH: 'ONE layer that makes it richer: a behind-the-scenes fact (ONLY if the analysis or the source information states it), or why it works, or what makes this moment iconic.',
  TAKEAWAY: 'Tie it to a bigger collective feeling: an era, a mood, a "they do not make them like this anymore" ache.',
  PUNCH: 'A short closing punch line on its own (for example: "They simply do not make them like this anymore.").',
}
const SHAPE = ['OPENING', 'CONTEXT', 'DEPTH', 'TAKEAWAY', 'PUNCH']
const LENGTH = { id: 'medium', min: 150, max: 260 }

// The one caption shape. (The name and the argument are kept from the random version so callers and tests keep working: `random` is ignored.)
function buildBlueprint() {
  return {
    id: 'fixed-r166',
    slots: [...SHAPE],
    bodyCount: SHAPE.length,
    paragraphCount: SHAPE.length,
    casing: { id: 'sentence' },
    length: LENGTH,
  }
}

// ── Words to avoid, and how close a caption is to a recent one ─────────────────────────────────

const STOP_WORDS = new Set((
  'about above after again against almost already also always among another around because before being below between both '
  + 'could didn\'t doesn\'t doing during each either enough even ever every from further have having here himself herself '
  + 'itself just know like little made make many might more most much must myself never next none only other ought over '
  + 'really right same should since some something still such than that their them then there these they thing things '
  + 'think this those though through under until upon very want were what when where which while whole will with within '
  + 'without would your yours video clip caption moment watch watching'
).split(/\s+/))

// The words that make a caption sound like itself: lowercase, 5+ letters, no hashtags, no small words.
function significantWords(text) {
  const body = String(text || '').replace(/#\w+/g, ' ').replace(/@\w+/g, ' ').toLowerCase()
  const words = body.match(/[a-z]{5,}/g) || []
  return [...new Set(words.filter(word => !STOP_WORDS.has(word)))]
}

function jaccard(a, b) {
  const setB = new Set(b)
  let shared = 0
  for (const word of a) if (setB.has(word)) shared += 1
  const union = a.length + b.length - shared
  return union ? shared / union : 0
}

function historyFile() {
  const { DATA_DIR } = require('./main')
  return require('path').join(DATA_DIR, 'caption_history.json')
}

function loadHistory() {
  try {
    const { readJson } = require('./main')
    const list = readJson(historyFile(), [])
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// Keeps the caption's common words (never the text) for avoidWords / tooSimilar; newest first.
function recordCaption(userId, text) {
  try {
    const { writeJson } = require('./main')
    const history = loadHistory()
    history.unshift({ t: Date.now(), uid: userId || '', words: significantWords(text) })
    if (history.length > HISTORY_LIMIT) history.length = HISTORY_LIMIT
    writeJson(historyFile(), history)
  } catch (error) {
    console.warn('[caption] Could not save the caption history:', error.message)
  }
}

// Words not to use: everything this account's last 10 captions used, plus the words that keep coming
// back across ALL accounts (3+ times in the last 60). The video's own words (exempt) stay allowed.
function avoidWords(userId, exempt = [], history = loadHistory()) {
  const skip = new Set(exempt)
  const mine = new Set()
  let seen = 0
  for (const entry of history) {
    if (entry.uid === userId && seen < ACCOUNT_WINDOW) {
      seen += 1
      entry.words.forEach(word => mine.add(word))
    }
  }
  const counts = new Map()
  history.slice(0, GLOBAL_WINDOW).forEach(entry => entry.words.forEach(word => counts.set(word, (counts.get(word) || 0) + 1)))
  const common = [...counts.entries()].filter(([, count]) => count >= 3).sort((a, b) => b[1] - a[1]).map(([word]) => word)
  return [...new Set([...mine, ...common])].filter(word => !skip.has(word)).slice(0, 90)
}

// How close this caption is to the nearest of the last 50 (0 to 1, by shared common words, not counting
// the video's own words).
function similarityToRecent(text, exempt = [], history = loadHistory()) {
  const skip = new Set(exempt)
  const words = significantWords(text).filter(word => !skip.has(word))
  let max = 0
  for (const entry of history.slice(0, SIMILARITY_WINDOW)) {
    max = Math.max(max, jaccard(words, (entry.words || []).filter(word => !skip.has(word))))
  }
  return max
}

// ── The prompt ─────────────────────────────────────────────────────────────────────

function buildCaptionPrompt({ blueprint, breakdown, said = '', avoid = [], customRequirements = '', retryNote = '' }) {
  const slotLines = blueprint.slots.map((slot, index) => `${index + 1}. ${slot === 'OPENING' ? 'OPENING LINE' : slot === 'CONTEXT' ? 'CONTEXT PARAGRAPH' : slot === 'DEPTH' ? 'DEPTH PARAGRAPH' : slot === 'TAKEAWAY' ? 'NOSTALGIA / TAKEAWAY PARAGRAPH' : 'CLOSING PUNCH LINE'}: ${SLOTS[slot]}`).join('\n')
  const custom = String(customRequirements || '').trim()
  return `You are an elite viral caption writer for Instagram Reels with deep expertise in how Instagram recommends and searches videos. Your captions drive reach, watch time, saves and search discovery.

Below is the full analysis of ONE video, made by someone who watched it completely: the audio, the spoken words, the visuals, the on-screen text, the music, the pacing and the payoff. Write from it. Never invent details, motives, places or names.

ANALYSIS OF THE VIDEO:
${String(breakdown || '').trim() || '(no analysis: use the video itself)'}${said ? `\n${said}` : ''}

Before writing, work all of this out SILENTLY (never print it): the characters, the scene and its source; the exact viral moment, the beat that makes people stop and rewatch; the emotional frequency (funny, unhinged, nostalgic, intense and so on); the real keywords someone would search to find this.

Then output ONLY the finished caption: exactly ${blueprint.bodyCount} paragraphs separated by one blank line, in this order:
${slotLines}
Then, on its own last line, ONE emoji that matches the mood (for example 💀 for unhinged or funny).
${`Write about ${blueprint.length.min} to ${blueprint.length.max} words in total. Never more than ${MAX_WORDS}.`}

The video credit, the rights line and the DM line are added for you after your text: do not write them.

STYLE
- Conversational, confident and first-person-adjacent. Write for a US audience: American spelling, tone and references.
- Be SPECIFIC to this exact video. Describe the actual moment. Never generic filler.
- Weave the searchable keywords (the people where named, the film or show title, the genre, the era) naturally into the prose, because Instagram indexes caption text.
- Paragraphs separated by line breaks. No bullet points. Every paragraph starts with a different word.
- Few capital letters: never write a whole word in capitals, no Title Case.

FACTS
- Name the film or show and its year only if the analysis states them (a title card, the dialogue, on-screen text or the source information). Name a character or a person only if the analysis gives a name that is spoken, shown on screen, in the source information or given by the clipper. Otherwise describe them by role ("the lawyer", "this guy"). Never work out who someone is from how they look.
- Give a behind-the-scenes fact only if the analysis or the source information states it. If you are not sure, write about why the moment works instead. A wrong fact is worse than none.
${avoid.length ? `\nDO NOT USE ANY OF THESE WORDS (recent captions already used them; pick other words): ${avoid.join(', ')}\n` : ''}
HARD RULES (they always apply)
- NO headings, NO labels, NO section titles (no "Context", "Caption", "Paragraph 1", "###"). The output reads as one natural caption.
- NO hashtags and no @mentions.
- NO credit, "credit to", "DM", "no copyright intended", warning, disclaimer or rights line: they are added for you.
- NO engagement bait ("comment below", "tag a friend", "follow for more", "like and share").
- NO clickbait the video does not pay off.
- Safe and professional. Nothing political (no parties, politicians, elections, voting or opinions about them: if the video is political, describe what happens in plain, neutral words). Nothing harmful to people, nothing offensive, nothing about anyone's body or looks.
- Never combine two scenes or two people, and never make one the cause of another. Nothing repeated, no filler.
- NO intro or sign-off from you. Start directly with the opening line and end with the emoji. Output nothing else.
${custom ? `\nTHE ACCOUNT'S OWN REQUIREMENTS (about topic, tone and content only; the shape and rules above always win):\n${custom}\n` : ''}${retryNote ? `\nIMPORTANT: ${retryNote}\n` : ''}`
}

// ── Reading and cleaning the AI's reply ────────────────────────────────────────────────────────

// { paragraphs, emoji } from the reply: blank-line separated paragraphs, labels removed, a last emoji-only line taken as the emoji. null when
// there are not enough paragraphs to use.
function parseCaptionReply(raw) {
  const text = String(raw || '').replace(/\r/g, '').trim()
  if (!text) return null
  const body = []
  let emoji = ''
  // a reply that separates its paragraphs with single line breaks is read line by line
  const blocks = text.split(/\n\s*\n/)
  const parts = blocks.length < 3 && text.split(/\n+/).filter(Boolean).length >= 3 ? text.split(/\n+/) : blocks
  for (const block of parts) {
    const lines = block.split('\n').filter(line => !/^\s*\**\s*tags?\s*\**\s*:/i.test(line))
    const rest = lines.join('\n').trim()
    if (!rest) continue
    if (isEmojiOnly(rest)) { emoji = emoji || emojiOf(rest, ''); continue }
    body.push(rest)
  }
  // an emoji on the last line of the last paragraph ("... punch line.\n💀") is the emoji too
  const last = body[body.length - 1] || ''
  const lastLines = last.split('\n')
  if (lastLines.length > 1 && isEmojiOnly(lastLines[lastLines.length - 1])) {
    emoji = emoji || emojiOf(lastLines[lastLines.length - 1], '')
    body[body.length - 1] = lastLines.slice(0, -1).join('\n').trim()
  }
  const paragraphs = body
    .map(block => block
      .replace(/^\s*\**\s*(paragraph\s*\d+|opening( line)?|context( paragraph)?|depth( paragraph)?|(nostalgia\s*\/?\s*)?takeaway( paragraph)?|nostalgia( paragraph)?|(closing )?punch( line)?|caption)\s*\**\s*(\([^)]*\))?\s*[:.\-–]\s*/i, '')
      .replace(/[*_`]+/g, '')
      .trim())
    .filter(Boolean)
  return paragraphs.length >= 3 ? { paragraphs, emoji } : null
}

// Sentences (and whole lines) that are credits, warnings, disclaimers or the usual filler.
const FILLER_PATTERNS = [
  /\bcredits?\b[^.!?\n]*\b(to|goes|go|belongs?|owner|creator|original)\b/i,
  /^\s*(credits?|cr|source|via|video by|clip from|music)\s*[:\-–]/i,
  /\b(dm|message)\b[^.!?\n]*\b(removal|credits?|take ?down|delete)\b/i,
  /\bno (copyright|infringement)\b/i,
  /\bcopyright\b/i,
  /\ball rights\b/i,
  /\bdisclaimer\b/i,
  /^\s*(warning|note|disclaimer)\s*[:\-–]/i,
  /\bnot (my|our) (video|content|clip)\b/i,
  /\b(i|we) (do not|don'?t|dont) own\b/i,
  /\bfollow (us |me )?(for|@)/i,
  /\blike (and|&) (share|follow|comment)\b/i,
  /\bturn on (post )?notifications\b/i,
  /\btag (a|your|someone|that|the|this|him|her|them|ur) (friend|bestie|mate|person|one)\b/i,
  /\b(f4f|l4l|follow4follow|like4like|follow for follow)\b/i,
  // Phrases Instagram treats as spam.
  /\b(free money|get rich quick|guaranteed (income|results|returns|profit)|100% free|earn \$?\d+ (a|per) (day|week|hour)|click the link|limited time offer|act now)\b/i,
]

const POLITICAL = /\b(elections?|vote for|voting|ballots?|democrats?|republicans?|liberals?|conservatives?|trump|biden|harris|obama|maga|gop|congress|senate|senators?|parliament|prime minister|president|presidential|politic\w*|left-?wing|right-?wing|campaign rally|immigration|abortion|gun control|government|governor)\b/i

function splitSentences(paragraph) {
  return paragraph.split(/(?<=[.!?…])\s+/).filter(Boolean)
}

const ALLOWED_CAPS = new Set(['AI', 'TV', 'DIY', 'DJ', 'PC', 'OK', 'USA', 'UK', 'UFC', 'NBA', 'NFL', 'MMA', 'SUV', 'GPS', 'CEO', 'I'])

// Capitals: no word written all in capitals, no Title Case line; lowercase casing for the casual format.
function fixCapitals(paragraph, casing) {
  const lines = paragraph.split('\n').map(line => {
    let fixed = line.replace(/\b[A-Z][A-Z'’]+\b/g, word => (ALLOWED_CAPS.has(word) ? word : word.toLowerCase()))
    const words = fixed.split(/\s+/).filter(word => /[A-Za-z]/.test(word))
    const capitalised = words.filter(word => /^[A-Z]/.test(word)).length
    if (words.length >= 4 && capitalised / words.length > 0.6) {
      fixed = fixed.replace(/\b[A-Za-z][A-Za-z'’]*\b/g, (word, offset) => (offset === 0 || word === 'I' ? word : word.toLowerCase()))
    }
    return fixed
  })
  let result = lines.join('\n')
  if (casing === 'sentence') {
    // A capital at the start of each line and sentence (not on list lines), and for "I".
    result = result.split('\n').map(line => (/^\s*[-•]/.test(line)
      ? line
      : line.replace(/(^|[.!?…]\s+)([a-z])/g, (match, lead, letter) => lead + letter.toUpperCase()))).join('\n')
    result = result.replace(/\bi\b(?=[\s,.!?'’])/g, 'I')
  }
  if (casing === 'lowercase') {
    result = result.replace(/\b[A-Za-z][A-Za-z'’]*\b/g, word => (/^I('|’|$)/.test(word) || ALLOWED_CAPS.has(word) ? word : word.toLowerCase()))
  }
  return result
}

function wordCount(text) {
  return (String(text || '').match(/[A-Za-z0-9][A-Za-z0-9'’]*/g) || []).length
}

// True if the paragraphs contain a political word.
function hasPolitical(paragraphs) {
  return paragraphs.some(paragraph => POLITICAL.test(paragraph))
}

// Cleans the paragraphs; returns them (never fewer than needed is checked by the caller).
function cleanParagraphs(paragraphs, blueprint) {
  const seen = new Set()
  const cleaned = []
  for (const original of paragraphs) {
    const isList = original.split('\n').filter(line => /^\s*[-•]/.test(line)).length >= 2
    const keptLines = []
    for (const line of original.split('\n')) {
      const stripped = line.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/@[\w.]+/g, '').replace(/[ \t]{2,}/g, ' ').trim()
      if (!stripped) continue
      if (isList && /^\s*[-•]/.test(stripped)) {
        if (!FILLER_PATTERNS.some(pattern => pattern.test(stripped)) && !POLITICAL.test(stripped)) keptLines.push(stripped.replace(/^\s*•/, '-'))
        continue
      }
      const sentences = splitSentences(stripped).filter(sentence => (
        !FILLER_PATTERNS.some(pattern => pattern.test(sentence)) && !POLITICAL.test(sentence)
      )).filter(sentence => {
        const key = sentence.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        if (!key || seen.has(key)) return false
        seen.add(key)
        return true
      })
      if (sentences.length) keptLines.push(sentences.join(' '))
    }
    if (!keptLines.length) continue
    cleaned.push(maskExplicitWords(fixCapitals(keptLines.join('\n'), blueprint.casing.id)))
  }
  return cleaned
}

// Cuts to BODY_WORD_CAP from the end: whole paragraphs first (keeping at least minParagraphs), then
// sentences from the last paragraph backwards, and as a last resort the words of the last paragraph.
function capWords(paragraphs, minParagraphs) {
  const list = [...paragraphs]
  const total = () => wordCount(list.join(' '))
  while (total() > BODY_WORD_CAP && list.length > minParagraphs) list.pop()
  for (let i = list.length - 1; i >= 0 && total() > BODY_WORD_CAP; i -= 1) {
    const sentences = splitSentences(list[i])
    while (total() > BODY_WORD_CAP && sentences.length > 1) {
      sentences.pop()
      list[i] = sentences.join(' ')
    }
  }
  if (total() > BODY_WORD_CAP) {
    const over = total() - BODY_WORD_CAP
    const words = list[list.length - 1].split(/\s+/)
    list[list.length - 1] = words.slice(0, Math.max(3, words.length - over)).join(' ')
  }
  return list
}

// The finished caption: cleaned body, then the credit after the first paragraph, the rights line and the emoji (caption_credit.js). null when too
// little is left to be a caption.
function finalizeCaption({ paragraphs, emoji = '', credit = null, blueprint = buildBlueprint() }) {
  let body = cleanParagraphs(paragraphs, blueprint)
  // A caption needs its opening, its context and a little more; fewer than 4 paragraphs is not one.
  if (body.length < 4) return null
  body = capWords(body, 4)
  return {
    text: assembleCaption({ paragraphs: body, credit, emoji }),
    body: body.join('\n\n'),
    words: wordCount(body.join(' ')),
    paragraphs: body.length,
  }
}

// ── The whole step ─────────────────────────────────────────────────────────────────

// A plain caption from the analysis's summary when the AI can't be used, in the same shape (the opening and the takeaway are drawn from banks).
const FALLBACK_HOOKS = [
  'Some clips just explain a whole mood in a few seconds',
  'You know the feeling when it all goes sideways at once',
  'This is the kind of thing you replay without meaning to',
  'There is always one moment that makes the whole thing worth it',
  'Everybody has been in a spot like this at least once',
  'Funny how one small thing can change the whole mood',
]
const FALLBACK_TAKES = [
  'Moments like this are why people keep rewatching the good stuff',
  'It is a mood that a lot of people will recognise straight away',
  'The kind of scene that stays with you longer than it should',
]
const FALLBACK_PUNCH = ['That is the whole story, and it works.', 'Simple, and it lands every time.', 'Some moments do not need more than this.']
function fallbackCaption(summary, userId, credit = null, random = rng) {
  const blueprint = buildBlueprint()
  const clean = String(summary || '').replace(/\s+/g, ' ').trim()
  const lines = [
    pick(FALLBACK_HOOKS, random),
    clean || 'Watch what happens next and see if it sounds familiar.',
    'The way it plays out is what makes this one worth another look.',
    pick(FALLBACK_TAKES, random),
    pick(FALLBACK_PUNCH, random),
  ]
  const done = finalizeCaption({ paragraphs: lines, emoji: '🔥', credit, blueprint })
  return done ? { ...done, blueprintId: `fallback-${blueprint.id}` } : null
}

// callModel(prompt) -> the model's text (the AI step, given by repurpose_v2_ai.js). `credit` = { owner, basis, confidence } found for this video (or
// null). Returns { text, meta } or null. Up to 2 tries: a try is redone when the reply can't be read, still has politics in it, or is too close to a
// recent caption.
async function generateCaption({ breakdown, said = '', customRequirements = '', userId = '', callModel, summary = '', credit = null }) {
  const history = loadHistory()
  const exempt = significantWords(breakdown)
  const avoid = avoidWords(userId, exempt, history)
  let best = null
  let retryNote = ''
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const blueprint = buildBlueprint()
    let raw = ''
    try {
      raw = await callModel(buildCaptionPrompt({ blueprint, breakdown, said, avoid, customRequirements, retryNote }))
    } catch (error) {
      console.warn(`[caption] Attempt ${attempt} failed: ${error.message}`)
      continue
    }
    const parsed = parseCaptionReply(raw)
    if (!parsed) {
      console.warn(`[caption] Attempt ${attempt}: the reply had too few paragraphs: ${String(raw).slice(0, 200)}`)
      retryNote = `Write exactly ${blueprint.bodyCount} paragraphs separated by blank lines, then one emoji on its own line.`
      continue
    }
    const politicalFirst = hasPolitical(parsed.paragraphs)
    const result = finalizeCaption({ paragraphs: parsed.paragraphs, emoji: parsed.emoji, credit, blueprint })
    if (!result) {
      retryNote = 'Too little was usable. Write the full set of paragraphs, with no credit, rights, DM or filler lines.'
      continue
    }
    const similarity = similarityToRecent(result.body, exempt, history)
    const candidate = { ...result, blueprintId: blueprint.id, attempt, similarity }
    if (!best || similarity < best.similarity) best = candidate
    if (politicalFirst && attempt === 1) {
      retryNote = 'Do not use any political words (government, parliament, president, election, party names). Describe what happens in plain neutral words.'
      continue
    }
    if (similarity >= SIMILARITY_LIMIT && attempt === 1) {
      retryNote = 'The last version was too close to captions already posted. Use completely different words and a different way of saying it.'
      continue
    }
    break
  }
  const final = best || fallbackCaption(summary, userId, credit)
  if (!final) return null
  recordCaption(userId, final.body)
  console.log(`[caption] ${final.blueprintId} | ${final.words} words, ${final.paragraphs} paragraphs | credit: ${credit?.owner ? `${credit.owner} (${credit.confidence})` : 'unknown'}${best ? '' : ' (fallback)'}`)
  return {
    text: final.text,
    meta: { blueprint: final.blueprintId, words: final.words, paragraphs: final.paragraphs, credit_owner: credit?.owner || '', credit_confidence: credit?.confidence || 'unknown' },
  }
}

module.exports = {
  MAX_WORDS,
  SLOTS,
  buildBlueprint,
  buildCaptionPrompt,
  parseCaptionReply,
  finalizeCaption,
  generateCaption,
  fallbackCaption,
  significantWords,
  avoidWords,
  similarityToRecent,
  recordCaption,
  hasPolitical,
  wordCount,
}
