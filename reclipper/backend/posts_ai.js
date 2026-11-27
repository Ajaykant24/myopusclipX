// Post (meme image) repurposing: one Gemini call reads the meme (its text, where the picture is,
// the mood) and writes alternative wordings of its text. Gemini only reads and writes text here;
// the picture itself is never redrawn (posts_router.js polishes it with ffmpeg), so faces and
// content stay exactly as they are.

const { hasExplicitWords } = require('./clean_words')
const { applyMoodEmoji, parseMood, stripWrappingQuotes } = require('./overlay_prompt')

const POST_OPTION_COUNT = 10

const MEME_PROMPT = `You repurpose an Instagram meme post. You are given the meme image: a picture plus the text written on it (usually a caption above or below the picture, sometimes text on top of it).

Return ONE JSON object with exactly these fields:

"original_text": the meme's text copied exactly as written, all of it, in reading order, with the same line breaks as spaces. Leave out usernames, @handles, watermarks, page names and credit lines. "" if the meme has no text.

"picture_box": [ymin, xmin, ymax, xmax] on a 0-1000 scale: the box around the picture / photo itself. Leave OUT caption bars, blank or white margins, borders, and username or credit strips. If the text is written on top of the picture, the box is still the whole picture.

"text_inside_picture": true if the meme's text sits on top of the picture rather than in its own bar or margin, else false.

"mood": the ONE main feeling of the meme, exactly one of: funny, shocking, sad, wholesome, inspiring, awkward, angry, tense, romantic, impressive.

"options": ${POST_OPTION_COUNT} alternative versions of the meme's text, written the way the original is written. Each must:
- Keep the original's FORMAT and sentence shape. A "when she..." meme stays "when she...", a "me pretending..." meme stays "me ...", "POV: ..." stays "POV: ...", "nobody: / me: ..." stays that. A full sentence stays a full sentence, in the same person and tense.
- Keep its VOICE: the same slang, grammar and spelling style (if it says "she short" without "is", or "bc", or "30mins", write the same way), the same capitalisation (ALL CAPS stays ALL CAPS, lowercase stays lowercase), and the same punctuation and emoji habits.
- Keep exactly the same meaning, joke and punchline, tone, point of view and relatability, so someone who laughed at the original gets the same laugh, with the same setup, then the same payoff.
- Change the WORDING: put the description and the punchline in fresh words that land the same joke, so each option reads as clearly reworded, never a one-word swap, and different from the other options.
- NEVER turn it into comma-joined fragments, slogans or lists like "Compact size, massive amount of trouble" or "Tiny profile, maximum level of danger". Each option must read like a caption a real person would post on this meme.
- Stay close to the original's length (within about 30%).
- Use clean language: no sexual words or innuendo, no body-part jokes, no swearing (not even disguised, like f*ck or a$$), no slurs, nothing hateful. Funny and bold is fine; explicit is never fine.
- No hashtags, @handles, usernames or credit lines, and no quotation marks around the whole text.

Examples:
Original: "WHEN SHE SHORT BUT DANGEROUS"
Good: "WHEN SHE TINY BUT WILL STILL END YOU", "WHEN SHE FUN SIZED BUT THE MOST DANGEROUS ONE HERE", "WHEN SHE POCKET SIZED BUT NOBODY IS SAFE"
Bad: "Compact size, massive amount of trouble" (fragments, lost the "WHEN SHE" format and the capitals), "She might be tiny, but she brings the chaos" (changed the format and the voice)
Original: "late bc I sat like this for 30mins after waking up this morning"
Good: "late bc I stared at the wall like this for half an hour after waking up", "late again bc I sat here like this for 30mins straight after my alarm went off"

If the meme has no text, the options are instead ${POST_OPTION_COUNT} short hooks (6 to 14 words) that react to the picture in the same clean, human, relatable way.
Put first the option that is reworded the most while keeping the joke.

Output only the JSON object.`

// The Instagram caption for a post: the owner's own prompt, word for word, used for posts only
// (never for Reels; the Reels caption and text-on-screen prompts are never used here). Empty =
// posts get no caption. It was written for Reels, so writePostCaption adds one line saying the post
// is a photo meme.
// Added to the end of every post caption by the code (not left to the model), on their own line.
const POST_CAPTION_HASHTAGS = ['#memes', '#relatable', '#igpost']

const POST_CAPTION_PROMPT = `You write Instagram Reels captions for a US audience, for a page run by one real person who loves this kind of content. The caption must read like that person typed it on their phone, never like a brand or an AI.

Watch the entire video first: audio, speech, visuals, on-screen text, and the ending. Work out privately: who is in it, what happens, where it's from, the content type, the mood, the exact moment people will rewatch, and what a regular viewer would feel or do in this situation. Do not write any of this out.

STEP 1 (private): Decide the content type. Let it set your voice, hook, question, and closing.

TYPE GUIDE:
- Comedy, sitcom, skit, meme: loose, quick, a little teasing. Playful "what would you do" question about the exact moment. Short, light closing.
- Horror, thriller, intense scenes: dry, slightly dramatic, short sentences. The question is about nerve or instinct. Brief closing.
- Movie or TV drama and action: fan-to-fan tone with a bit of insider knowledge. Ask what the viewer would have done or whose side they're on.
- Sports: energetic and specific about the play. Ask for a take on the call, the play, or the player.
- Interview, podcast, stream, celebrity moment: conversational, like telling a friend what someone just said. Ask if they'd have answered the same way.
- Wholesome, emotional, nostalgic: warmer and softer, fewer jokes. The question invites a memory or feeling. Heartfelt thank-you.
- Animals or an everyday relatable moment: casual and affectionate. The question is specific to this clip.
- News, legal, tragedy, or anything sensitive: neutral and respectful, no jokes, no playful question. One calm closing line. Skip the thank-you and promise.
- Anything else: pick the closest match and keep the voice natural.

STEP 2 (private): Pick ONE hook style, ONE layout, and ONE closing style. Don't pick the most obvious. Choose what suits the type, then vary it.

HOOK STYLES: friend reacting in real time / deadpan observation / a short quote from the clip with a twist / a question only this clip raises / a contrarian take / an exaggerated comparison / a tiny story in one line

LAYOUTS:
A) Paragraph 1 = source and setup. Paragraph 2 = the extra layer (why it's rare or memorable, behind-the-scenes, era or franchise context, what came next if certain).
B) Paragraph 1 = what happens in this clip, with exact details. Paragraph 2 = source, cast, year, background.
C) Paragraph 1 = one or two punchy sentences. Paragraph 2 = a longer paragraph with source, setup, and context.

CLOSING STYLES (final short paragraph, 1 to 3 sentences, length matched to the type):
1) Question first, then a quick thank-you.
2) Thank-you first, then the question.
3) The question woven into a personal line, then a promise of more.

OUTPUT FORMAT (nothing else):
Line 1: the hook, under 125 characters, ending with ONE emoji that matches the clip's real mood (petty 😒, awkward 😬, shocking 😳, funny 😭, emotional 🥹, impressive 🔥, eerie 👀). Don't default to 😂.
Blank line.
Paragraph 1.
Blank line.
Paragraph 2.
Blank line.
Closing paragraph.

HOOK RULES (the hook decides whether anyone keeps watching):
- It must name the main person, character, or title AND make a stranger curious or want to rewatch.
- Point at a specific payoff in the clip: the reaction, the line, the twist, the mistake. Create curiosity without revealing the punchline, but the video must actually deliver on it.
- Be specific, never vague. "Busta Rhymes really had Michael Myers questioning his career" works. "This scene is crazy" does not.
- No clickbait the clip doesn't pay off.

THE QUESTION:
- One question about THIS clip's exact situation that makes the viewer picture themselves in it.
- Answerable in a sentence, specific to the scene. Never generic ("Thoughts?", "Agree?", "Who else loved this?").
- Sound curious, like you actually want to know. Never write "comment," "let me know below," "drop your answer," "tag," "share," "send this to," or "like if."

THE THANK-YOU AND PROMISE:
- Thank them for watching in a warm, casual, first-person way and say you'll keep posting clips like this. Match the energy to the type.
- Fresh wording every time. One sincere sentence, no hype.
- Never say "follow," "subscribe," "turn on notifications," or "link in bio."

INSTAGRAM-SAFE WORDING (strict):
- Never use sexual or adult words, slurs, hate or harassment language, profanity, or insults aimed at a person or group. If the clip or on-screen text has them, leave them out and describe the moment in clean words.
- Stay out of politics: no politicians, parties, elections, protests, or political opinions. If the clip is political, caption only the human or funny moment in neutral terms, or keep it very short and factual.
- Avoid graphic violence and gore words (kill, murder, blood, shoot, die, suicide, self-harm, torture, weapon names). Use softer wording like "attack," "scary," "intense," or "things get dark," and only when the clip truly needs it.
- Avoid words about drugs, alcohol abuse, gambling, scams, or medical claims.
- Never mention other platforms or apps, and never write "NSFW," "18+," or "warning" labels.
- Never write claims like "banned," "leaked," "exposed," "shocking truth," or "they don't want you to see this."
- If the clip is mostly built around any of the above, write a short, neutral, respectful caption about the safe angle, such as the setting, the performance, or the reaction.

HUMAN VOICE RULES:
- Write like someone talking to a friend: contractions, short sentences next to a longer one, a little personality. Slightly imperfect is good.
- Never use em dashes. Use commas or periods.
- Avoid AI patterns: "it's not just X, it's Y," lists of three, "whether you're...," "let's dive in," "a masterclass in," "the perfect blend," "timeless," "in a world where," and opening with "This."
- Don't explain the joke or over-praise the clip. React like a real viewer who just watched it.
- Don't reuse openers or transitions. Never open with "Everyone knows...", "Nothing matches...", "Nobody does X like...", or "Watch as...".

CONTENT RULES:
- Length: 80-140 words total. Shorter for punchy clips, longer for story-heavy ones.
- Include at least two concrete details that prove you watched (an exact action, a short quote, or on-screen text), phrased in clean wording.
- Use only facts you are certain of or that appear in the video. Never invent names, quotes, dates, titles, or details. If unsure, leave it out.
- For real people in news or legal situations: stay neutral, use "alleged" or "pleaded not guilty" where relevant, and include charges or dates only if they appear on screen.
- Work the real searchable names (people, title, franchise, topic) in naturally, 1-2 times each. Never stuff or list.
- Don't use markdown, headings, labels, bullets, or disclaimers.
- Banned phrases: peak cinema, hits different, hits home, iconic, unhinged, different frequency, they don't make them like this anymore.
- American spelling and voice. Start directly with the hook. No intro, no sign-off.`

// The caption with POST_CAPTION_HASHTAGS at the end, on their own line after a blank line. Any of
// them the model already wrote are taken out first, so each appears once, in this order, last.
function withPostHashtags(caption) {
  let text = String(caption || '')
  for (const tag of POST_CAPTION_HASHTAGS) {
    text = text.replace(new RegExp(`(^|\\s)${tag}(?![\\w])`, 'gi'), '$1')
  }
  text = text.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim()
  if (!text) return ''
  return `${text}\n\n${POST_CAPTION_HASHTAGS.join(' ')}`
}

// Writes the post's caption from the meme image (its text is read from the image itself, so this
// runs alongside analyzeMemeImage). callText(prompt, parts) runs the Gemini call and returns its
// text. No prompt or a failed call gives '' (logged with the reason), unless throwOnError: the
// "Write caption" button wants the real error.
async function writePostCaption({ imageBase64, callText, throwOnError = false }) {
  // POST_CAPTION_PROMPT in the server's environment replaces the built-in one without a code change.
  const ownPrompt = String(process.env.POST_CAPTION_PROMPT || POST_CAPTION_PROMPT).trim()
  if (!ownPrompt) return ''
  const prompt = `${ownPrompt}

This post is a photo meme, not a video: the attached image is the whole post (its picture and the text on it). Apply the instructions above to that image and its text; wherever they mention the video, clip, audio, speech or watching, use the picture and its text instead.
Output ONLY the finished caption text: no labels, headings, notes or intro.`
  try {
    const raw = await callText(prompt, [{ inlineData: { mimeType: 'image/jpeg', data: imageBase64 } }])
    // The prompt bans em dashes; any that slip through become commas.
    const caption = stripWrappingQuotes(String(raw || '').trim())
      .replace(/\s*[—–]\s*/g, ', ')
      .replace(/ ,/g, ',')
    if (!caption) throw new Error('Gemini returned an empty caption')
    return withPostHashtags(caption)
  } catch (error) {
    console.error('[posts] Writing the caption failed:', error.message)
    if (throwOnError) throw error
    return ''
  }
}

// The box as pixels inside a width x height image, or null when it isn't usable (outside the image,
// back to front, or under a quarter of the image: the whole image is used then).
function pictureBoxPixels(box, width, height) {
  if (!Array.isArray(box) || box.length !== 4 || !(width > 0) || !(height > 0)) return null
  const [ymin, xmin, ymax, xmax] = box.map(Number)
  if (![ymin, xmin, ymax, xmax].every(Number.isFinite)) return null
  const clamp = value => Math.min(1000, Math.max(0, value))
  const top = clamp(ymin), left = clamp(xmin), bottom = clamp(ymax), right = clamp(xmax)
  if (bottom <= top || right <= left) return null
  // Rounded inward to even pixels (every chroma format is happy, and no sliver of a caption bar
  // is left at the edge).
  const x = Math.ceil((left / 1000) * width / 2) * 2
  const y = Math.ceil((top / 1000) * height / 2) * 2
  const w = Math.floor(((right / 1000) * width - x) / 2) * 2
  const h = Math.floor(((bottom / 1000) * height - y) / 2) * 2
  if (w < 16 || h < 16 || w * h < width * height * 0.25) return null
  return { x, y, w, h }
}

const HAS_EMOJI = /\p{Extended_Pictographic}/u

// The original's casing, applied to an option: an ALL-CAPS meme keeps ALL-CAPS options, an
// all-lowercase one lowercase ones; mixed case is left as written.
function matchCasing(option, originalText) {
  const letters = String(originalText || '').replace(/[^\p{L}]/gu, '')
  if (letters.length < 3) return option
  if (letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return option.toUpperCase()
  if (letters === letters.toLowerCase() && letters !== letters.toUpperCase()) return option.toLowerCase()
  return option
}

// Lowercase words, without punctuation or emoji.
const wordsOf = text => new Set(String(text || '').toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean))

// How much of an option's wording is the original's: shared words / all words (Jaccard, 0-1).
function overlapWithOriginal(option, originalText) {
  const a = wordsOf(option)
  const b = wordsOf(originalText)
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const word of a) if (b.has(word)) shared += 1
  return shared / (a.size + b.size - shared)
}

// Options ordered from most to least reworded; ties keep the model's order.
function byMostReworded(options, originalText) {
  if (!String(originalText || '').trim()) return options
  return options
    .map((option, index) => ({ option, index, overlap: overlapWithOriginal(option, originalText) }))
    .sort((a, b) => a.overlap - b.overlap || a.index - b.index)
    .map(item => item.option)
}

// The options as stored: strings only, quotes around the whole line removed, the original's
// casing, explicit ones dropped, duplicates (and copies of the original) dropped, mood emoji added
// only when the original used emoji. Nothing left -> the original text alone. (The Reels template
// rules in overlay_prompt.js diversifyOverlays are not used: a meme's own format, e.g. "when
// she...", is exactly what its alternatives keep.)
function cleanPostOptions(options, originalText, mood) {
  const raw = (Array.isArray(options) ? options : [])
    .filter(option => typeof option === 'string')
    .map(option => matchCasing(stripWrappingQuotes(option.replace(/\s+/g, ' ').trim()), originalText))
    .filter(option => option && option.length <= 300)
  const clean = raw.filter(option => !hasExplicitWords(option))
  if (clean.length < raw.length) console.log(`[posts] Removed ${raw.length - clean.length} option(s) with explicit words`)
  const seen = new Set([String(originalText || '').trim().toLowerCase()])
  let result = clean.filter(option => {
    const key = option.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (HAS_EMOJI.test(originalText || '')) result = applyMoodEmoji(result, mood)
  // The most reworded first (least word overlap with the original): it goes on the post by default.
  result = byMostReworded(result, originalText).slice(0, POST_OPTION_COUNT)
  if (!result.length && originalText && !hasExplicitWords(originalText)) result = [originalText]
  return result
}

// Reads the meme and writes the alternatives. callJson(prompt, parts) runs the Gemini call (JSON
// mode) and returns its text. Throws when the reply can't be used at all.
async function analyzeMemeImage({ imageBase64, recentTexts = [], callJson }) {
  const recent = recentTexts.map(text => String(text || '').trim()).filter(Boolean).slice(0, 12)
  const prompt = recent.length
    ? `${MEME_PROMPT}\n\nText already used on this account's recent posts. Do not reuse their wording:\n${recent.map(text => `- ${text}`).join('\n')}`
    : MEME_PROMPT
  const raw = await callJson(prompt, [{ inlineData: { mimeType: 'image/jpeg', data: imageBase64 } }])
  const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const parsed = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object') throw new Error('Gemini returned no meme details')
  const originalText = String(parsed.original_text || '').replace(/\s+/g, ' ').trim()
  const mood = parseMood(`MOOD: ${parsed.mood || ''}`)
  return {
    original_text: originalText,
    picture_box: parsed.picture_box,
    text_inside_picture: parsed.text_inside_picture === true,
    mood,
    options: cleanPostOptions(parsed.options, originalText, mood),
  }
}

module.exports = { analyzeMemeImage, writePostCaption, withPostHashtags, pictureBoxPixels, cleanPostOptions, MEME_PROMPT, POST_CAPTION_PROMPT }
