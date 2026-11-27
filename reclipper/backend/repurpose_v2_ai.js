const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const https = require('https')
const { splitCredit, parseCredit, isKnown: creditKnown, isEmojiOnly: isEmojiOnlyText, buildCreditPrompt, stripHashtags, cleanHandle, assembleCaption: assembleCreditCaption } = require('./caption_credit')
const { REACTION_OVERLAY_PROMPT, BOTTOM_LINES_PROMPT, VIDEO_ANALYSIS_PROMPT, identityBlock, withIdentity, buildTopLinePrompt, parseBreakdownMood, parseBreakdownSummary, parseTaggedLines, buildBottomReactionPrompt, parseBottomReaction, diversifyOverlays, parseContext, parseMood, removeFullStops, stripWrappingQuotes, withCampaignRequirements, addMoodEmojiToSome } = require('./overlay_prompt')
const { hasExplicitWords } = require('./clean_words')
const { SOUND_EFFECTS_ENABLED, FALLBACK_SOUND_EFFECTS, planSoundEffects } = require('./sfx')
const { pickOverlayHighlights } = require('./highlight')
const { generateCaption: generateRandomisedCaption } = require('./caption_system')

const BASE_DIR = __dirname

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw || raw.startsWith('#') || !raw.includes('=')) continue
    const separator = raw.indexOf('=')
    const key = raw.slice(0, separator).trim()
    const value = raw.slice(separator + 1).trim().replace(/^['"]|['"]$/g, '')
    if (process.env[key] == null) process.env[key] = value
  }
}

loadEnvFile(path.join(BASE_DIR, '.env'))

function getLocalEndpoint() {
  const endpoint = process.env.LOCAL_MODEL_ENDPOINT || 'http://localhost:11434'
  return endpoint
}

function getModel() {
  const model = process.env.LOCAL_MODEL_NAME || 'mistral'
  return model
}

function hasLocalModel() {
  const endpoint = getLocalEndpoint()
  const model = getModel()
  const has = Boolean(endpoint && model)
  if (!has) console.warn('[repurpose_v2_ai] Local model not configured - endpoint:', endpoint, 'model:', model)
  return has
}

// OVERLAY_PROMPT and CAPTION_PROMPT are now provided by the user.
// They will be read from environment variables: QWEN_OVERLAY_PROMPT and QWEN_CAPTION_PROMPT
// If not set, defaults will be used below.

const DEFAULT_OVERLAY_PROMPT = `Generate 20 viral overlay texts for this video transcript.

Transcript: "{transcript}"

Requirements:
- 20 distinct, highly relatable overlay texts
- Each under 15 words
- Mix reaction, validation, dark humor, and observational styles
- End each line with an emoji (🔥 💀 😭 👀 🤯 💸)
- Output only numbered lines 1-20, no other text`

const DEFAULT_CAPTION_PROMPT = `Write a viral Instagram caption for this video.

Transcript: "{transcript}"

Requirements:
- 150-300 words
- Hook line that creates curiosity
- Specific, vivid context and details
- End with exactly one emoji (🔥 😭 💀 🫡 👏 🤯)
- No hashtags, no calls-to-action, no @ mentions
- Write like you're telling a friend who's never seen it before
- Return ONLY the caption text and emoji, no labels`

function getOverlayPrompt() {
  return process.env.GEMINI_OVERLAY_PROMPT || process.env.QWEN_OVERLAY_PROMPT || DEFAULT_OVERLAY_PROMPT
}

// Gemini's text-on-screen instructions: overlay_prompt.js (react to the moment, no stock
// openers). GEMINI_OVERLAY_PROMPT in deploy.env, the old template prompt, is no longer read;
// GEMINI_OVERLAY_PROMPT_OVERRIDE can replace this one without a code change.
function getGeminiOverlayPrompt() {
  return process.env.GEMINI_OVERLAY_PROMPT_OVERRIDE || REACTION_OVERLAY_PROMPT
}

function getCaptionPrompt() {
  return process.env.GEMINI_CAPTION_PROMPT || process.env.QWEN_CAPTION_PROMPT || DEFAULT_CAPTION_PROMPT
}

// A user's own caption prompt (Profile → Custom prompts) REPLACES the standard caption prompt
// while it's saved. Adding it on top didn't work: the live caption prompt's "HARD RULES — DO NOT
// BREAK … Output nothing else" kept winning, so clips came out in the standard style. Only a short
// output contract is added: the caption is stored as-is. No custom text → the standard prompt,
// byte for byte. (A saved text-on-screen prompt goes on top of the standard one instead:
// overlay_prompt.js withCampaignRequirements.)
const CUSTOM_PROMPT_OUTPUT_CONTRACT = {
  caption: 'Output ONLY the finished caption text — no labels, headings, notes or intro.',
}

function promptFor(task, standardPrompt, custom) {
  const text = String(custom || '').trim()
  if (!text) return standardPrompt
  return `${text}\n\n${CUSTOM_PROMPT_OUTPUT_CONTRACT[task]}`
}

function hasGeminiAPI() {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    console.warn('[repurpose_v2_ai] Gemini API key not configured')
    return false
  }
  return true
}

const DEFAULT_OVERLAYS = [
  'wait for it 👀', 'this changed everything', 'the ending got me', "we've all been here",
  'pov: you realized', 'not me doing this', 'me at 3am', 'is this normal?',
  'the way i screamed', "i can't stop watching", 'who else does this?', 'the accuracy',
  'this is your sign', 'i feel attacked', 'the simulation is glitching', 'explain this',
  "i'm screaming", 'core memory', 'the intrusive thoughts won', 'i need answers',
]

const DEFAULT_CAPTION = (
  'Some moments just stop you mid-scroll. This one did it for us. '
  + "There's something raw and real happening here that most people walk right past — "
  + "but once you see it, you can't unsee it. Pay attention to the details. "
  + "Save this for the next time someone tells you it's not that serious."
)

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function callLocalModel(prompt) {
  const endpoint = getLocalEndpoint()
  const model = getModel()
  if (!endpoint || !model) throw new Error('LOCAL_MODEL_ENDPOINT or LOCAL_MODEL_NAME not set')

  console.log(`[repurpose_v2_ai.callLocalModel] Calling ${model} at ${endpoint}...`)

  const payload = {
    model,
    prompt,
    stream: false,
    temperature: 0.7,
    num_predict: 1000,
  }

  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload)
    const url = new URL(`${endpoint}/api/generate`)
    console.log(`[repurpose_v2_ai.callLocalModel] URL: ${url.href}`)

    const options = {
      hostname: url.hostname,
      port: url.port || 11434,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data, 'utf8'),
      },
      timeout: 300000, // 5 min timeout for local model
    }

    const protocol = url.protocol === 'https:' ? https : require('http')
    const req = protocol.request(options, (res) => {
      let body = ''
      res.on('data', chunk => { body += chunk })
      res.on('end', () => {
        try {
          const result = JSON.parse(body)
          const text = result.response || ''
          resolve(text)
        } catch (err) {
          reject(new Error(`Failed to parse local model response: ${err.message}`))
        }
      })
    })

    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('Local model request timed out after 5min'))
    })

    req.write(data)
    req.end()
  })
}

async function callLocalModelWithRetry(prompt, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await callLocalModel(prompt)
    } catch (err) {
      const msg = String(err.message || '')
      const isConnError = msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND') || msg.includes('timed out')
      if (isConnError && attempt < retries) {
        const wait = attempt * 5000 // 5s, 10s, 15s
        console.warn(`[repurpose_v2_ai] Local model unavailable, retrying in ${(wait/1000).toFixed(1)}s (attempt ${attempt}/${retries})`)
        await sleep(wait)
        continue
      }
      throw err
    }
  }
}

function getGeminiModel() {
  const model = process.env.GEMINI_MODEL
  if (!model) console.warn('[repurpose_v2_ai] GEMINI_MODEL not set — defaulting to gemini-3.1-flash-lite (cheapest verified working tier)')
  return model || 'gemini-3.1-flash-lite'
}

// ── Frame extraction: a handful of still frames + the Whisper transcript, for the caption (and
//    for the text on screen when the whole-clip copy below can't be made). Images bill at a
//    roughly fixed per-image token cost regardless of video duration. ──

const GEMINI_FRAME_COUNT = 6

// Best-effort: extracts evenly-spaced JPEG frames and returns them as Gemini
// inlineData parts. Returns [] (never throws) on any failure so callers fall
// back to a transcript-only call instead of breaking generation.
async function prepareGeminiFrames(videoPath) {
  let framesDir = null
  try {
    const { extractKeyframes } = require('./repurpose_pipeline')
    framesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini_frames_'))
    const result = await extractKeyframes(videoPath, framesDir, GEMINI_FRAME_COUNT)
    if (!result.success || !result.frames.length) {
      console.warn('[repurpose_v2_ai] Frame extraction produced no frames')
      return []
    }
    const parts = result.frames.map(framePath => ({
      inlineData: { mimeType: 'image/jpeg', data: fs.readFileSync(framePath).toString('base64') },
    }))
    console.log(`[repurpose_v2_ai] Extracted ${parts.length} frames for Gemini`)
    return parts
  } catch (error) {
    console.warn('[repurpose_v2_ai] Frame extraction failed, falling back to transcript-only:', error.message)
    return []
  } finally {
    if (framesDir) { try { fs.rmSync(framesDir, { recursive: true, force: true }) } catch { /* best-effort cleanup */ } }
  }
}

// ── The whole clip for text on screen: a small copy with its sound, sent inline. Six stills
//    and the transcript as text left the model blind to everything between the stills and deaf
//    to tone of voice, laughter, screams, music and sound effects, so the text on screen followed
//    the picture and missed what the clip was actually about. One frame a second is all Gemini
//    samples from a video anyway; at low media resolution that's about 100 tokens a second with
//    the audio (well under a tenth of a cent for a minute of video on flash-lite). ──
const GEMINI_VIDEO_MAX_SECONDS = 300
// Inline request data is capped at 20 MB; base64 adds a third.
const GEMINI_VIDEO_MAX_BYTES = 12 * 1024 * 1024

// Best-effort, like the frames: returns [] (never throws) when the copy can't be made or is too big,
// and the text on screen is then written from the frames as before. Takes no CPU slot: one decode of
// the clip on 2 threads, run alongside Whisper.
async function prepareGeminiVideo(videoPath) {
  let workDir = null
  const startedAt = Date.now()
  try {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini_video_'))
    const outPath = path.join(workDir, 'clip.mp4')
    await new Promise((resolve, reject) => {
      require('child_process').execFile('ffmpeg', [
        '-v', 'error', '-y', '-threads', '2',
        '-t', String(GEMINI_VIDEO_MAX_SECONDS), '-i', videoPath,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', "fps=1,scale='min(480,iw)':-2",
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-ac', '1', '-b:a', '48k',
        '-threads', '2', '-movflags', '+faststart', outPath,
      ], { timeout: 120000 }, error => (error ? reject(error) : resolve()))
    })
    const bytes = fs.statSync(outPath).size
    if (bytes > GEMINI_VIDEO_MAX_BYTES) {
      console.warn(`[repurpose_v2_ai] Video for Gemini is ${(bytes / 1e6).toFixed(1)} MB, too big to send; using frames`)
      return []
    }
    console.log(`[repurpose_v2_ai] Video for Gemini ready in ${Date.now() - startedAt}ms (${(bytes / 1e6).toFixed(1)} MB)`)
    return [{ inlineData: { mimeType: 'video/mp4', data: fs.readFileSync(outPath).toString('base64') } }]
  } catch (error) {
    console.warn('[repurpose_v2_ai] Video for Gemini failed, using frames instead:', String(error.message || error).slice(0, 300))
    return []
  } finally {
    if (workDir) { try { fs.rmSync(workDir, { recursive: true, force: true }) } catch { /* best-effort cleanup */ } }
  }
}

const isVideoPart = part => String(part?.inlineData?.mimeType || '').startsWith('video/')

async function callGeminiAPI(prompt, visualParts = [], cachedContentName = null, generationConfig = null, modelOverride = '', tools = null) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('GEMINI_API_KEY not set')

  const model = String(modelOverride || '').trim() || getGeminiModel()
  const media = visualParts.some(isVideoPart) ? ' with the video' : visualParts.length ? ` with ${visualParts.length} frames` : ''
  console.log(`[repurpose_v2_ai.callGeminiAPI] Calling Gemini (${model})${media}${cachedContentName ? ' using cached prompt' : ''}...`)

  const requestPath = `/v1beta/models/${model}:generateContent?key=${apiKey}`
  // Caller fully controls the accompanying text — the short cached-prompt anchor
  // text or the full inline instructions, whichever applies.
  const parts = [...visualParts, { text: prompt }]
  const payload = { contents: [{ role: 'user', parts }] }
  if (cachedContentName) payload.cachedContent = cachedContentName
  if (tools) payload.tools = tools
  // Low media resolution cuts per-image token cost — fine for scene/mood/action
  // recognition on short-form clips; only applies when frames are attached.
  if (visualParts.length) payload.generationConfig = { mediaResolution: 'MEDIA_RESOLUTION_LOW' }
  if (generationConfig) payload.generationConfig = { ...(payload.generationConfig || {}), ...generationConfig }
  const timeoutMs = visualParts.length ? 90000 : 60000

  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload)
    const options = {
      hostname: 'generativelanguage.googleapis.com',
      path: requestPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data, 'utf8'),
      },
      timeout: timeoutMs,
    }

    const req = https.request(options, (res) => {
      let body = ''
      res.on('data', chunk => { body += chunk })
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) {
            reject(new Error(`Gemini API returned status ${res.statusCode}: ${body}`))
            return
          }
          const result = JSON.parse(body)
          // All the reply's text parts, skipping thinking parts: newer models can put a thought
          // part first, and reading only parts[0] then came back empty.
          const text = (result?.candidates?.[0]?.content?.parts || [])
            .filter(part => typeof part?.text === 'string' && !part.thought)
            .map(part => part.text)
            .join('')
          const usage = result?.usageMetadata
          if (usage) {
            console.log(`[repurpose_v2_ai.callGeminiAPI] Token usage — prompt: ${usage.promptTokenCount}, output: ${usage.candidatesTokenCount}, total: ${usage.totalTokenCount}`)
          }
          if (!text) {
            // Say why (a safety stop, the output limit, a blocked prompt) so the log shows it.
            const why = result?.candidates?.[0]?.finishReason || result?.promptFeedback?.blockReason || 'no reason given'
            reject(new Error(`Gemini API returned empty response (${why})`))
            return
          }
          resolve(text)
        } catch (err) {
          reject(new Error(`Failed to parse Gemini response: ${err.message}`))
        }
      })
    })

    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error(`Gemini API request timed out after ${Math.round(timeoutMs / 1000)}s`))
    })

    req.write(data)
    req.end()
  })
}

async function callGeminiAPIWithRetry(prompt, visualParts = [], retries = 3, cachedContentName = null, generationConfig = null, modelOverride = '', tools = null) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await callGeminiAPI(prompt, visualParts, cachedContentName, generationConfig, modelOverride, tools)
    } catch (err) {
      const msg = String(err.message || '')
      const isRetryable = msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND') || msg.includes('timed out') || msg.includes('503') || msg.includes('429')
      if (isRetryable && attempt < retries) {
        const wait = attempt * 5000 // 5s, 10s, 15s
        console.warn(`[repurpose_v2_ai] Gemini API unavailable, retrying in ${(wait/1000).toFixed(1)}s (attempt ${attempt}/${retries}): ${msg}`)
        await sleep(wait)
        continue
      }
      throw err
    }
  }
}

// Opt-in, click-triggered only from the Create page — never part of the
// automatic generation pipeline. Transcribes exact burned-in on-screen text,
// including emoji, from 1-2 client-captured frames. One call with both frames
// attached (cheaper than two separate calls) — the prompt asks Gemini to pick
// whichever frame shows the overlay most clearly itself.
async function detectOverlayTextGemini(imageParts) {
  if (!hasGeminiAPI()) throw new Error('Gemini API not configured')
  if (!imageParts.length) throw new Error('No frames provided')

  const prompt = `You are transcribing the burned-in on-screen text overlay from a short-form video frame.

Look at the attached image(s) and transcribe ONLY the large, prominent caption/hook text that was burned directly onto the video by its original creator — not app UI chrome, not small usernames/watermarks.
Transcribe it EXACTLY as shown, including every emoji character, and preserve line breaks if the overlay spans multiple lines.
If more than one image is attached, they are different moments of the SAME video — use whichever one shows the overlay text most clearly/completely.
If there is no burned-in overlay text visible in any image, respond with exactly: NONE

Output ONLY the transcribed text (or NONE). No quotes, no explanation, no labels, no markdown.`

  // retries=2 (not the default 3): this blocks a user's click, and the retry
  // backoff (5s/10s/15s) adds up fast otherwise.
  const raw = await callGeminiAPIWithRetry(prompt, imageParts, 2)
  const text = String(raw || '').trim()
  if (!text || /^none$/i.test(text)) return ''
  return text.replace(/^["“](.*)["”]$/s, '$1').trim() // strip an occasional wrapping quote pair
}

// Opt-in "shuffle" reword of whatever text the user currently has in the
// original-overlay box — text-only, no video/frames involved. Each call should
// plausibly read differently even for identical input, so a short random nonce
// in the prompt discourages the model from just echoing back a prior phrasing.
async function rewordOverlayText(text) {
  if (!hasGeminiAPI()) throw new Error('Gemini API not configured')
  const trimmed = String(text || '').trim()
  if (!trimmed) throw new Error('No text to reword')

  const nonce = Math.random().toString(36).slice(2, 8)
  const prompt = `Reword the following short on-screen video overlay caption. Produce ONE alternate phrasing that:
- Keeps the same core meaning/message
- Uses noticeably different wording/sentence structure than the original (not just reordering the same words)
- Preserves the tone — keep any emoji that are present (swap for an equally-fitting one only if truly necessary), and don't add emoji if there were none
- Stays roughly the same length (within a few words)
- Is a fresh alternate take, variation ${nonce} — do not just repeat a previous phrasing

Original text: "${trimmed}"

Output ONLY the reworded text. No quotes, no explanation, no labels.`

  // Never hand back explicit words: one more try, then the original text.
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callGeminiAPIWithRetry(prompt, [], 2)
    const reworded = String(raw || '').trim().replace(/^["“](.*)["”]$/s, '$1').trim()
    if (!reworded) throw new Error('Gemini returned an empty rewording')
    if (!hasExplicitWords(reworded)) return reworded
    console.log('[repurpose_v2_ai] Rewording had explicit words, discarded')
  }
  return trimmed
}

async function generateOverlays(transcript) {
  const prompt = getOverlayPrompt().replace('{transcript}', transcript)
  let rawText
  try {
    rawText = await callLocalModelWithRetry(prompt)
  } catch (err) {
    console.error('[repurpose_v2_ai] Local model overlay call failed:', err.message)
    return [...DEFAULT_OVERLAYS]
  }
  console.log('[repurpose_v2_ai] Overlay raw response:', String(rawText || '').slice(0, 400))
  const overlays = String(rawText || '')
    .split('\n')
    .filter(line => /^\d+\.\s+\S/.test(line.trim()))
    .map(line => line.trim().replace(/^\d+\.\s*/, '').trim())
    .map(line => line.replace(/\*+/g, '').trim())
    .filter(line => line.length > 0 && line.length < 120)
  if (overlays.length >= 5) return overlays.slice(0, 20)
  console.warn('[repurpose_v2_ai] Could not parse overlays, only got', overlays.length, '| full raw:', String(rawText || '').slice(0, 500))
  return [...DEFAULT_OVERLAYS]
}

async function generateCaption(transcript) {
  const prompt = getCaptionPrompt().replace('{transcript}', transcript)
  try {
    const caption = String(await callLocalModelWithRetry(prompt) || '').trim()
    return caption || DEFAULT_CAPTION
  } catch (err) {
    console.error('[repurpose_v2_ai] Local model caption call failed:', err.message)
    return DEFAULT_CAPTION
  }
}

// The options from the model's reply: numbered lines ("1. …", "**1.** …", "1) …", "Option 1: …"),
// or bullet lines if it used bullets instead. Markdown goes, and the analysis lines (MOOD,
// CONTEXT, WHO, DOING, SAYING, MOMENT, REACTION) are never options.
// Each option is a pair, "top || bottom" (overlay_prompt.js): the top line above the video and
// the bottom line under it. An option without "||" (an older or custom prompt) has no bottom.
const ANALYSIS_LINE = /^(mood|context|who|doing|saying|moment|reaction)\s*[:\-–]/i
function parseOverlayPairsFromText(rawText) {
  const lines = String(rawText || '')
    .split('\n')
    .map(line => line.replace(/[*_`>#]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const toPair = option => {
    if (!option || ANALYSIS_LINE.test(option)) return null
    const [top, ...rest] = option.split(/\s*\|\|\s*|\s+bottom\s*:\s*/i)
    const cleanTop = top.replace(/^top\s*:\s*/i, '').trim()
    const bottom = rest.join(' ').replace(/^bottom\s*:\s*/i, '').trim()
    return cleanTop && cleanTop.length < 120 ? { top: cleanTop, bottom: bottom.length < 120 ? bottom : '' } : null
  }
  const numbered = lines.map(line => toPair(/^(?:option\s*)?\d{1,2}\s*[.):\-–]\s*(\S.*)$/i.exec(line)?.[1].trim())).filter(Boolean)
  if (numbered.length >= 5) return numbered
  const bulleted = lines.map(line => toPair(/^[-•–]\s+(\S.*)$/.exec(line)?.[1].trim())).filter(Boolean)
  return bulleted.length > numbered.length ? bulleted : numbered
}

// Bottom lines for top lines that have none (BOTTOM_LINES_PROMPT): one call with the clip, the
// numbered top lines as its context. Returns one bottom per top ('' where none came back). Never
// throws: a failure is logged and gives all ''.
async function writeMissingBottoms(tops, { transcript, media, hasRealTranscript, breakdown = '' }) {
  if (!tops.length) return []
  try {
    const list = tops.map((top, index) => `${index + 1}. ${top}`).join('\n')
    // With the owner's breakdown it is text only (the clip isn't sent again).
    const context = `${breakdown ? `BREAKDOWN OF THE VIDEO:\n${breakdown}\n\n` : ''}The top lines that need a bottom line:\n${list}`
    const raw = await callGeminiTask('overlay-bottoms', BOTTOM_LINES_PROMPT, transcript, breakdown ? [] : media, hasRealTranscript, context)
    const written = parseNumberedLines(raw)
    return tops.map((_, index) => {
      const bottom = written.get(index + 1)
      return bottom && !hasExplicitWords(bottom) ? removeFullStops(stripWrappingQuotes(bottom)) : ''
    })
  } catch (err) {
    console.warn('[repurpose_v2_ai] [overlay] Writing the missing bottom lines failed:', err.message)
    return tops.map(() => '')
  }
}

// The clip's bottom line, from the owner's bottom-line prompt (overlay_prompt.js
// BOTTOM_REACTION_PROMPT): one text-only call with the breakdown of the video (plus what is said)
// and the chosen top line. Returns { best, options } (explicit lines dropped, no full stops);
// empty on any failure. Never throws.
async function writeReactionBottom(breakdown, topLine, transcript) {
  const said = hasRealTranscriptText(transcript) && !/exact spoken words/i.test(String(breakdown || '')) ? `\nWHAT IS SAID (speech-to-text, may have mistakes): "${String(transcript).slice(0, 1500)}"` : ''
  try {
    const raw = await callGeminiAPIWithRetry(buildBottomReactionPrompt(`${breakdown}${said}`, topLine), [], 2, null, { temperature: 0.9 })
    console.log('[repurpose_v2_ai] [bottom] Bottom-line prompt reply:', String(raw || '').slice(0, 1500))
    const { options } = parseBottomReaction(raw)
    const clean = options.filter(option => !hasExplicitWords(option)).map(option => removeFullStops(option)).filter(Boolean)
    // The prompt's ranking is kept; lines breaking its hard rules move to the end so the clip's
    // bottom text is never one of them: over 10 words (emoji don't count), an opener it bans
    // (Watching, Seeing, POV, This is, Bro), or telling the viewer to send, tag, show, share or watch.
    const breaks = line => line.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length > 10
      || /^(watching|seeing|pov|this is|bro)\b/i.test(line.replace(/^["'“”‘’]+/, ''))
      || /\b(send this|show this to|share this|watch this|tag (a|your|someone|that|the|this|him|her|them|ur))\b/i.test(line)
    const ranked = [...clean.filter(line => !breaks(line)), ...clean.filter(breaks)]
    return { best: ranked[0] || '', options: ranked }
  } catch (err) {
    console.warn('[repurpose_v2_ai] [bottom] Bottom-line prompt failed:', err.message)
    return { best: '', options: [] }
  }
}

// The red key words for one top text (the editor asks again when the clipper edits the text):
// one text-only Gemini JSON call (highlight.js). [] without Gemini or on any failure; never throws.
async function pickRedWords(text) {
  const line = String(text || '').trim()
  if (!line || !hasGeminiAPI()) return []
  const callJson = prompt => callGeminiAPIWithRetry(prompt, [], 2, null, { responseMimeType: 'application/json', temperature: 0.2 })
  const [words] = await pickOverlayHighlights([line], callJson)
  return words || []
}

// A new caption for a finished clip ("Shuffle caption"): a new random format from the clip's saved
// breakdown (or, for an older clip without one, from what its old caption and text on screen say),
// text only. Returns { text, meta } or null; never throws.
async function shuffleClipCaption({ clip, customCaptionPrompt = '', userId = '' }) {
  if (!hasGeminiAPI()) return null
  // The owner found when the clip was made (R166): a new caption keeps the same video credit.
  const credit = clip?.credit && typeof clip.credit === 'object' ? clip.credit : null
  const saved = String(clip?.analysis_breakdown || '').trim()
  // (the old caption's credit, rights and DM lines and its hashtags are not context for the new one)
  const oldCaption = stripHashtags(String(clip?.clip_caption || '')).split(/\n\s*\n/)
    .filter(part => !/【\s*video credit|all rights belong to their respective owners/i.test(part) && !isEmojiOnlyText(part)).join(' ')
    .replace(/\s+/g, ' ').trim().slice(0, 1500)
  const breakdown = saved || [
    'ONE-LINE SUMMARY',
    oldCaption || String(clip?.hook || ''),
    '',
    'EXISTING TEXT ON SCREEN',
    String(clip?.overlay_texts?.[0] || clip?.hook || 'NONE'),
  ].join('\n')
  // A saved Profile caption prompt is the prompt itself (as before Round 116), text only here because
  // the clip's video isn't kept: the clip's breakdown and old caption are the context.
  if (String(customCaptionPrompt || '').trim()) {
    try {
      const context = `What this video is about (from its analysis):\n${breakdown.slice(0, 6000)}\n\n`
        + (oldCaption ? `The caption it had before (write a fresh version with different wording, do not copy it):\n${oldCaption}\n\n` : '')
        + 'Write the caption for this video now.'
      const raw = await callGeminiAPIWithRetry(`${promptFor('caption', getCaptionPrompt(), customCaptionPrompt)}\n\n${context}`, [], 2, null, { temperature: 1 })
      const text = String(raw || '').trim()
      return text ? { text: assembleCreditCaption({ paragraphs: stripHashtags(text), credit, defaultEmoji: '' }), meta: { custom: true, credit_owner: credit?.owner || '', credit_confidence: credit?.confidence || 'unknown' } } : null
    } catch (err) {
      console.error('[repurpose_v2_ai] Shuffle caption (saved prompt) failed:', err.message)
      return null
    }
  }
  try {
    return await generateRandomisedCaption({
      breakdown,
      customRequirements: customCaptionPrompt,
      userId,
      callModel: prompt => callGeminiAPIWithRetry(prompt, [], 2, null, { temperature: 1 }),
      summary: parseBreakdownSummary(breakdown),
      credit,
    })
  } catch (err) {
    console.error('[repurpose_v2_ai] Shuffle caption failed:', err.message)
    return null
  }
}

// The official Instagram handle of a video's owner (a company, channel, studio, show), so the credit can say where to find them.
// ONE Gemini call with Google Search switched on, text only (no video), asked for an account it actually found and that is clearly the
// official one; anything unsure comes back as no handle. Answers are remembered (a miss for a day, a hit for good) so a name is looked up once.
// Off with GEMINI_HANDLE_SEARCH=0. Never throws.
const handleCache = new Map()
const HANDLE_MISS_MS = 24 * 60 * 60 * 1000
async function findInstagramHandle(owner) {
  const name = String(owner || '').replace(/\s+/g, ' ').trim().slice(0, 90)
  if (!name || !hasGeminiAPI() || process.env.GEMINI_HANDLE_SEARCH === '0') return ''
  const key = name.toLowerCase()
  const known = handleCache.get(key)
  if (known && (known.handle || Date.now() - known.at < HANDLE_MISS_MS)) return known.handle
  let handle = ''
  try {
    const prompt = `Find the official Instagram account of this company, channel, studio, show or creator: "${name}".\n\n`
      + 'Use Google Search. Answer only with an account you found in the search results that is clearly their own official account (their website links to it, it is verified, or it is described as theirs). If there are several fan or reposting accounts and no clear official one, or you are not sure, answer unknown. Never guess a handle from the name.\n\n'
      + 'Reply with exactly one line and nothing else:\nHANDLE: <@handle or unknown> | confidence=<confident or unknown>'
    const raw = await callGeminiAPIWithRetry(prompt, [], 2, null, { temperature: 0 }, '', [{ google_search: {} }])
    const line = String(raw || '').split('\n').find(item => /handle\s*[:=]/i.test(item)) || ''
    const body = line.replace(/^.*?handle\s*[:=]\s*/i, '')
    if (/confidence\s*[:=]\s*confident/i.test(body)) handle = cleanHandle(body.split('|')[0])
  } catch (err) {
    console.warn('[repurpose_v2_ai] [credit] Instagram handle look-up failed:', err.message)
  }
  handleCache.set(key, { handle, at: Date.now() })
  return handle
}

// "N. text" lines as a Map from N to text (markdown and a "BOTTOM:" label stripped).
function parseNumberedLines(rawText) {
  const lines = new Map()
  for (const raw of String(rawText || '').split('\n')) {
    const line = raw.replace(/[*_`>#]+/g, ' ').replace(/\s+/g, ' ').trim()
    const match = /^(?:option\s*)?(\d{1,2})\s*[.):\-–]\s*(\S.*)$/i.exec(line)
    if (!match) continue
    const text = match[2].replace(/^bottom(?: line)?\s*:\s*/i, '').trim()
    if (text && text.length < 120 && !lines.has(Number(match[1]))) lines.set(Number(match[1]), text)
  }
  return lines
}

// The top lines alone.
function parseOverlaysFromText(rawText) {
  return parseOverlayPairsFromText(rawText).map(pair => pair.top)
}

// A top line as a lookup key that survives the clean-up done to it later (quotes, full stops, an
// added emoji, case), so its bottom line can be found again after the options are reordered.
function overlayKey(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim()
}

// ── Gemini explicit context caching: each task's instructions are the same on
//    every call (no {transcript} placeholder in either prompt today) — caching
//    them once means only the video differs per request, and the repeated
//    instruction text is billed at Gemini's reduced cached rate instead of full
//    price on every one of 300+ calls/day. ──

// Module-level cache handles, one per task — overlay and caption instructions are
// different text now (see generateOverlaysAndCaptionGemini below), so each needs
// its own cache entry. Resets naturally on every deploy/restart.
const geminiPromptCaches = new Map() // task name -> { name, expiresAt }
const GEMINI_CACHE_TTL_SECONDS = 3600 // 1 hour; refreshed lazily when expired
// How long to stop trying after a failed creation. Failures here are not
// transient: Gemini rejects content below a minimum token count with a 400, and
// both prompts sit under it, so retrying just spends a round trip before every
// single generation to be told no again. Remembering the refusal keys off the
// task, and a deploy restarts the process, so a changed prompt gets a fresh try.
const GEMINI_CACHE_FAILURE_COOLDOWN_MS = 30 * 60 * 1000

function createGeminiCache(text) {
  const apiKey = process.env.GEMINI_API_KEY
  const model = getGeminiModel()
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      model: `models/${model}`,
      contents: [{ role: 'user', parts: [{ text }] }],
      ttl: `${GEMINI_CACHE_TTL_SECONDS}s`,
    })
    const options = {
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/cachedContents?key=${apiKey}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload, 'utf8') },
      timeout: 30000,
    }
    const req = https.request(options, (res) => {
      let body = ''
      res.on('data', chunk => { body += chunk })
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) { reject(new Error(`Cache create returned ${res.statusCode}: ${body}`)); return }
          const result = JSON.parse(body)
          if (!result.name) { reject(new Error('Cache create response missing name')); return }
          resolve(result.name)
        } catch (err) { reject(new Error(`Failed to parse cache create response: ${err.message}`)) }
      })
    })
    req.on('error', reject)
    req.on('timeout', () => { req.destroy(); reject(new Error('Cache create timed out')) })
    req.write(payload)
    req.end()
  })
}

// Best-effort: returns a valid cache name, or null if caching isn't usable right
// now (creation failed, etc.) — callers must fall back to the uncached full-text
// path on null, never throw. The slot is keyed by task AND the exact prompt
// text: with per-account custom prompts, a task-only key would hand one
// account's cached prompt to everyone (and keep a removed prompt alive) until
// the cache expired.
function geminiCacheKey(taskName, staticText) {
  return `${taskName}:${crypto.createHash('sha256').update(staticText).digest('hex').slice(0, 16)}`
}

async function getOrCreateGeminiCache(taskName, staticText) {
  const now = Date.now()
  for (const [k, v] of geminiPromptCaches) if (now >= v.expiresAt) geminiPromptCaches.delete(k)
  const key = geminiCacheKey(taskName, staticText)
  const existing = geminiPromptCaches.get(key)
  if (existing && now < existing.expiresAt) return existing.name  // name, or null while a refusal stands
  try {
    const name = await createGeminiCache(staticText)
    // 60s safety buffer before Gemini's own expiry.
    geminiPromptCaches.set(key, { name, expiresAt: now + (GEMINI_CACHE_TTL_SECONDS - 60) * 1000 })
    console.log(`[repurpose_v2_ai] Created Gemini prompt cache (${key}):`, name)
    return name
  } catch (err) {
    // Remember the refusal, or this runs again before every generation forever.
    geminiPromptCaches.set(key, { name: null, expiresAt: now + GEMINI_CACHE_FAILURE_COOLDOWN_MS })
    console.warn(`[repurpose_v2_ai] Gemini cache creation failed for ${taskName}, falling back to uncached calls for the next ${GEMINI_CACHE_FAILURE_COOLDOWN_MS / 60000} minutes:`, err.message)
    return null
  }
}

// Runs one task's Gemini call (overlay or caption), using its own cached static
// instructions when possible. Kept as its own dedicated call — see
// generateOverlaysAndCaptionGemini for why this isn't merged into one prompt.
async function callGeminiTask(taskName, promptTemplate, transcript, visualParts, hasRealTranscript, extraContext = '', generationConfig = null) {
  const filledPrompt = promptTemplate.replace('{transcript}', transcript)
  const isTranscriptFree = !promptTemplate.includes('{transcript}')
  const cachedContentName = isTranscriptFree ? await getOrCreateGeminiCache(taskName, filledPrompt) : null

  const withVideo = visualParts.some(isVideoPart)
  const transcriptLine = (isTranscriptFree && hasRealTranscript)
    ? (withVideo
      ? `Speech-to-text transcript of the video (it may have mistakes; trust what you hear): "${transcript}"\n\n`
      : `Video transcript (spoken audio): "${transcript}"\n\n`)
    : ''
  const mediaNote = withVideo
    ? 'Now watch AND listen to the attached video from the first second to the last (picture and sound) before deciding anything, then follow the instructions above.'
    : visualParts.length
      ? 'Now analyze the attached frames (sampled evenly across the video) and follow the instructions above.'
      : 'Now follow the instructions above.'
  // Per-call text (never cached), e.g. the account's recent text on screen to avoid repeating.
  const extraLine = extraContext ? `${extraContext}\n\n` : ''
  const contextText = `${transcriptLine}${extraLine}${mediaNote}`

  // Timed so the logs show which phase a slow generation actually spent its time
  // in — this call retries up to 3x against a 90s timeout, so a stalling Gemini
  // can silently dominate the whole job.
  const startedAt = Date.now()
  try {
    return await (cachedContentName
      ? callGeminiAPIWithRetry(contextText, visualParts, 3, cachedContentName, generationConfig)
      : callGeminiAPIWithRetry(`${filledPrompt}\n\n${contextText}`, visualParts, 3, null, generationConfig))
  } finally {
    console.log(`[repurpose_v2_ai] Gemini ${taskName} call took ${Date.now() - startedAt}ms`)
  }
}

// Subtitle spelling fix. The fast Whisper model (tiny.en) misspells words, and the same word
// can come out spelled differently each time. One text-only Gemini call corrects the words
// one-for-one: same count, same order, so every word keeps its own timing. Anything that
// isn't exactly that — wrong length, not strings, a failed call — keeps Whisper's words.
const MAX_SPELLFIX_WORDS = 1500

// A spelling fix must look like the word it fixes. If Gemini shifted its answer by one (every word then belongs to its neighbour) the
// words would sit on the wrong timings, so a "fix" that is not close to the original word is refused and the original kept (R153).
function lettersOf(word) { return String(word || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') }
function closeEnough(original, fixed) {
  const a = lettersOf(original)
  const b = lettersOf(fixed)
  if (!a || !b) return true
  if (a === b) return true
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) rows[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  }
  return 1 - rows[a.length][b.length] / Math.max(a.length, b.length) >= 0.4
}
async function correctCaptionWords(words, transcript = '') {
  if (!Array.isArray(words) || !words.length || words.length > MAX_SPELLFIX_WORDS || !process.env.GEMINI_API_KEY) return words
  const list = words.map((item, index) => `${index}: ${String(item.word || '').trim()}`).join('\n')
  const prompt = `These are the words of a speech-to-text transcript of a short video, one per line, numbered. The speech-to-text model is small and makes spelling mistakes.

Return a JSON array of exactly ${words.length} strings: the corrected word for each line, in the same order.
Rules:
- One output entry per input line. Never merge, split, add, drop or reorder entries.
- Fix misspellings and misheard words using the context of the whole transcript.
- Spell the same word the same way every time it appears (names, brands and places included).
- Keep slang and casual speech as spoken (gonna, wanna, y'all). Do not rewrite or improve the wording.
- No punctuation added.

Full transcript for context: "${String(transcript).slice(0, 4000)}"

Words:
${list}`
  const startedAt = Date.now()
  try {
    const raw = await callGeminiAPIWithRetry(prompt, [], 2, null, { responseMimeType: 'application/json', temperature: 0 })
    const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const fixed = JSON.parse(text)
    if (!Array.isArray(fixed) || fixed.length !== words.length || fixed.some(item => typeof item !== 'string')) {
      console.warn(`[repurpose_v2_ai] Subtitle spell-fix ignored: expected ${words.length} words, got ${Array.isArray(fixed) ? fixed.length : typeof fixed}`)
      return words
    }
    let changed = 0
    const corrected = words.map((item, index) => {
      const word = fixed[index].trim()
      if (!word || word === String(item.word || '').trim()) return item
      if (!closeEnough(item.word, word)) return item          // not a spelling fix of this word: keep what was heard
      changed += 1
      return { ...item, word }
    })
    console.log(`[repurpose_v2_ai] Subtitle spell-fix: ${changed} of ${words.length} words corrected in ${Date.now() - startedAt}ms`)
    return corrected
  } catch (error) {
    console.warn('[repurpose_v2_ai] Subtitle spell-fix failed, keeping the original words:', error.message)
    return words
  }
}

// Overlay and caption are separate, dedicated Gemini calls (not merged into one
// prompt) run concurrently — a merged call previously wrapped both tasks' full
// instructions into one "TASK 1 / TASK 2" prompt to halve Gemini calls, but that
// structure measurably diluted how closely the model followed the overlay
// prompt's own ranking/format rules (verified against the same prompt run
// standalone in Gemini directly, which followed them correctly). Running them
// concurrently keeps wall-clock latency close to the merged version even though
// it's now two billed calls instead of one.
async function generateOverlaysAndCaptionGemini(transcript, visualParts = [], { skipOverlays = false, customPrompts = {}, overlayParts = null, recentHooks = [], userId = '', identity = null } = {}) {
  // The placeholder fallback ("[No speech detected...]") is an internal signal,
  // not real speech — never quote it at the model as if it were a transcript.
  const hasRealTranscript = Boolean(transcript) && !transcript.startsWith('[No speech detected')

  const customCaption = String(customPrompts.caption || '').trim()
  const customOverlay = skipOverlays ? '' : String(customPrompts.overlay || '').trim()
  if (customCaption) console.log(`[repurpose_v2_ai] Using the account's own caption prompt (${customCaption.length} chars)`)
  if (customOverlay) console.log(`[repurpose_v2_ai] Using the account's own text-on-screen prompt (${customOverlay.length} chars)`)

  // A saved Profile caption prompt REPLACES the caption system, exactly as it did before Round 116:
  // the saved text is the prompt (promptFor adds one output-contract line), it runs on the clip's
  // video/frames and transcript, and the reply is stored as written (no random format, no code hashtags,
  // no cleaning). Without a saved prompt the random-format system below is used.
  const customCaptionCall = async media => {
    try {
      const raw = await callGeminiTask('caption', promptFor('caption', getCaptionPrompt(), customCaption), transcript, media, hasRealTranscript)
      return String(raw || '').trim() || DEFAULT_CAPTION
    } catch (err) {
      console.error('[repurpose_v2_ai] Gemini caption call failed:', err.message)
      return DEFAULT_CAPTION
    }
  }

  // The owner the analysis found ({ owner, basis, confidence }) or null, and the credit the caption ended up with (R166).
  let analysisCredit = null
  let creditFound = null
  // The video's owner for the caption's credit: what the analysis found; else (no analysis, or it gave no credit line) one plain look at the
  // video; and when it is still unknown, ONE more look with the stronger model GEMINI_CREDIT_MODEL (if one is set and differs).
  const findOwner = async media => {
    let credit = analysisCredit
    if (creditKnown(credit)) return credit
    const watch = media && media.length ? media : (overlayParts?.length ? overlayParts : visualParts)
    const ask = async (model, resolution) => {
      try {
        const raw = await callGeminiAPIWithRetry(withIdentity(buildCreditPrompt(), identity), watch, 2, null, { temperature: 0, mediaResolution: resolution }, model)
        return parseCredit(raw)
      } catch (err) {
        console.warn('[repurpose_v2_ai] [credit] call failed:', err.message)
        return null
      }
    }
    if (!credit && watch.length) credit = await ask('', 'MEDIA_RESOLUTION_MEDIUM')
    const strong = String(process.env.GEMINI_CREDIT_MODEL || '').trim()
    if (!creditKnown(credit) && strong && strong !== getGeminiModel() && watch.length) {
      console.log(`[repurpose_v2_ai] [credit] Owner not found, looking again with ${strong}`)
      const second = await ask(strong, 'MEDIA_RESOLUTION_HIGH')
      if (creditKnown(second)) credit = second
    }
    return credit || null
  }
  // + the owner's Instagram handle: the one written in the video or the source info when the look found it, else one search for the
  // company's official account (see findInstagramHandle).
  const findCredit = async media => {
    const credit = await findOwner(media)
    if (creditKnown(credit) && !credit.handle) {
      const handle = await findInstagramHandle(credit.owner)
      if (handle) return { ...credit, handle }
    }
    return credit
  }

  // The caption (caption_system.js): the owner's one shape, written from the clip's breakdown (text only) with the cleaning done in code and
  // the video credit, rights line and emoji added by caption_credit.js. Without a breakdown (exact mode, or the analysis failed) the same step
  // reads the video itself. A saved Profile caption prompt replaces the writing but still gets the credit and loses its hashtags.
  let captionMeta = null
  const makeCaption = async (analysisText, media) => {
    const credit = await findCredit(media)
    creditFound = credit
    if (customCaption) {
      captionMeta = { custom: true, credit_owner: credit?.owner || '', credit_confidence: credit?.confidence || 'unknown' }
      const written = await customCaptionCall(overlayParts?.length ? overlayParts : visualParts)
      return assembleCreditCaption({ paragraphs: stripHashtags(written), credit, defaultEmoji: '' })
    }
    const said = hasRealTranscript && !/exact spoken words/i.test(String(analysisText || ''))
      ? `WHAT IS SAID (speech-to-text, may have mistakes): "${String(transcript).slice(0, 1500)}"`
      : ''
    const callModel = prompt => (media && media.length
      ? callGeminiAPIWithRetry(prompt, media, 2, null, { temperature: 1 })
      : callGeminiAPIWithRetry(prompt, [], 2, null, { temperature: 1 }))
    try {
      const result = await generateRandomisedCaption({
        breakdown: analysisText,
        said,
        customRequirements: customCaption,
        userId,
        callModel,
        summary: parseBreakdownSummary(analysisText),
        credit,
      })
      if (result) {
        captionMeta = result.meta
        return result.text
      }
    } catch (err) {
      console.error('[repurpose_v2_ai] Caption step failed:', err.message)
    }
    return assembleCreditCaption({ paragraphs: DEFAULT_CAPTION, credit, defaultEmoji: '' })
  }

  if (skipOverlays) {
    // 'exact' mode never needs generated overlays — just the caption.
    const caption = await makeCaption('', overlayParts?.length ? overlayParts : visualParts)
    return { overlays: [], caption, mood: null, captionMeta, credit: creditFound, breakdown: '' }
  }

  // The standard prompt asks for 12 options, so fewer than 5 means a broken
  // reply. A saved prompt may ask for fewer on purpose — any line counts.
  const minOverlays = customOverlay ? 1 : 5
  // A saved text-on-screen prompt goes on top of the standard one as the campaign's requirements
  // (it used to replace it, which also dropped the whole-video analysis and the clean-language rule).
  const overlayPrompt = withIdentity(withCampaignRequirements(getGeminiOverlayPrompt(), customOverlay), identity)
  // The whole clip with its sound when it could be prepared, else the same frames as the caption.
  const overlayMedia = overlayParts?.length ? overlayParts : visualParts
  // Each generation is a fresh call with no memory of the last ones: show it this account's recent
  // text on screen so it doesn't land on the same wording or structure again.
  const recent = (recentHooks || []).map(hook => String(hook || '').trim()).filter(Boolean).slice(0, 12)
  const recentContext = recent.length
    ? `Text on screen already used on this account's recent clips. Do not reuse their wording, opening or structure:\n${recent.map(hook => `- ${hook}`).join('\n')}`
    : ''
  // The clip's mood from the overlay reply ("MOOD: funny"), also used for the progress bar's emoji.
  let mood = null
  // GEMINI_OVERLAY_THINKING (low / medium / high) has the model think before writing the text on
  // screen (only this call). Off by default: with it on, clips came back with the demo text.
  const thinkingLevel = String(process.env.GEMINI_OVERLAY_THINKING || 'off').trim().toLowerCase()
  const thinking = thinkingLevel && thinkingLevel !== 'off' ? { thinkingConfig: { thinkingLevel } } : null
  const callOverlay = (config, prompt = overlayPrompt) => callGeminiTask('overlay', prompt, transcript, overlayMedia, hasRealTranscript, recentContext, config)
  // The options from one reply, or null if it has too few to use.
  const readOverlays = (raw, min = minOverlays) => {
    const overlaySection = String(raw || '').trim()
    console.log('[repurpose_v2_ai] Gemini overlay raw response:', overlaySection.slice(0, 1500))
    const understood = parseContext(overlaySection)
    if (understood) console.log(`[repurpose_v2_ai] What Gemini understood of the clip: ${understood.slice(0, 400)}`)
    const parsed = parseOverlayPairsFromText(overlaySection)
    // Explicit options (sexual words, ass/butt words, swearing, slurs) are dropped outright; an
    // explicit bottom line alone is dropped and its top kept.
    const pairs = parsed.filter(pair => !hasExplicitWords(pair.top))
    if (pairs.length < parsed.length) console.log(`[repurpose_v2_ai] Removed ${parsed.length - pairs.length} text-on-screen option(s) with explicit words`)
    if (pairs.length < min) {
      console.warn('[repurpose_v2_ai] Could not parse Gemini overlays, only got', pairs.length, '| full section:', overlaySection.slice(0, 500))
      return null
    }
    bottomsByTop = new Map(pairs.map(pair => [
      overlayKey(pair.top),
      pair.bottom && !hasExplicitWords(pair.bottom) ? removeFullStops(stripWrappingQuotes(pair.bottom)) : '',
    ]))
    // Template lines (stock openers, repeated openers) move to the end; quotes around whole
    // lines go. No emoji is added: like the reference pages, many top lines have none.
    mood = parseMood(overlaySection)
    if (mood) console.log(`[repurpose_v2_ai] Clip mood: ${mood}`)
    // The breakdown (MOOD, CONTEXT, WHO, DOING, SAYING, MOMENT, REACTION) for the bottom-line prompt.
    breakdown = overlaySection.split('\n')
      .map(line => line.replace(/[*_`>#]+/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(line => ANALYSIS_LINE.test(line))
      .join('\n')
    return diversifyOverlays(pairs.map(pair => pair.top)).slice(0, 20)
  }
  // A saved campaign prompt can turn a clip down (e.g. "CLIP NOT ELIGIBLE, the clip must be
  // about …") instead of writing lines. Then the standard prompt writes them, and the reason is
  // kept for the clip (campaignNote).
  let campaignNote = ''
  // The bottom line paired with each top line, by overlayKey (from the reply that was used).
  let bottomsByTop = new Map()
  // True when both calls failed and the demo text on screen is used.
  let usedDemo = false
  // The analysis lines of the reply that was used, for the bottom-line prompt ('' if none).
  let breakdown = ''
  // Resolves with the breakdown as soon as the analysis is done (or '' if there isn't one), so the
  // caption starts then, alongside the top lines, instead of after them.
  let resolveBreakdown = () => {}
  const breakdownReady = new Promise(resolve => { resolveBreakdown = resolve })
  // Step 1 (the owner's analysis prompt): the whole clip, watched and heard, described in a
  // 14-part breakdown. One retry; '' when it can't be had.
  const analyseVideo = async () => {
    for (const config of thinking ? [thinking, null] : [null, null]) {
      try {
        const raw = String(await callGeminiTask('analysis', withIdentity(VIDEO_ANALYSIS_PROMPT, identity), transcript, overlayMedia, hasRealTranscript, '', config) || '').trim()
        console.log('[repurpose_v2_ai] [analysis] Breakdown:', raw.slice(0, 3000))
        if (raw.length > 200 && /summary|scene/i.test(raw)) {
          // The owner / credit line is for the caption only: the text on screen is written from the breakdown without it.
          const split = splitCredit(raw)
          analysisCredit = split.credit
          return split.text
        }
        console.warn('[repurpose_v2_ai] [analysis] The reply is not a breakdown, trying once more')
      } catch (err) {
        console.warn('[repurpose_v2_ai] [analysis] Call failed:', err.message)
      }
    }
    return ''
  }
  // Step 2 (the owner's top-line prompt): 16 top lines from the breakdown, text only, ranked best
  // first, with the account's campaign requirements and recent text on screen. A campaign prompt
  // that turns the clip down gets the plain prompt (campaignNote). null when nothing usable came back.
  const writeTopLines = async analysis => {
    const ask = async campaignText => {
      const raw = String(await callGeminiAPIWithRetry(buildTopLinePrompt(analysis, campaignText, recentContext), [], 2, null, { temperature: 0.9 }) || '').trim()
      console.log('[repurpose_v2_ai] [top] Top-line prompt reply:', raw.slice(0, 2000))
      return raw
    }
    const read = (raw, min) => {
      const parsed = parseTaggedLines(raw)
      const lines = parsed.filter(line => !hasExplicitWords(line))
      if (lines.length < parsed.length) console.log(`[repurpose_v2_ai] Removed ${parsed.length - lines.length} top line(s) with explicit words`)
      if (lines.length < min) return null
      // The prompt's own ranking is kept (best first); only lines breaking its hard rules move to
      // the end: an opener it bans (Watching, Seeing, POV, This is, Bro, Me when), a line telling
      // the viewer to do something (send this, tag, show this to, share this, watch this), or a
      // line over 12 words. Quotes
      // around a whole line and full stops go.
      const cleaned = [...new Set(lines.map(line => removeFullStops(stripWrappingQuotes(line))).filter(Boolean))]
      const banned = line => /^(watching|seeing|pov|this is|bro|me when)\b/i.test(line.replace(/^["'“”‘’]+/, ''))
        || /\b(send this|show this to|share this|watch this|tag (a|your|someone|that|the|this|him|her|them|ur))\b/i.test(line)
        // Rule 8: never more than 12 words (emoji don't count).
        || line.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length > 12
      return [...cleaned.filter(line => !banned(line)), ...cleaned.filter(banned)].slice(0, 20)
    }
    try {
      const raw = await ask(customOverlay)
      // The prompt writes fewer than 12 when it can't write good ones, so any usable line counts.
      const tops = read(raw, 1)
      if (tops) return tops
      if (customOverlay) {
        campaignNote = raw.split('\n')[0].replace(/[*_#`]+/g, '').trim().slice(0, 200)
        console.warn(`[repurpose_v2_ai] Campaign prompt declined this clip ("${campaignNote}"), writing standard text on screen`)
      } else {
        console.warn('[repurpose_v2_ai] [top] Too few top lines, trying once more')
      }
      return read(await ask(''), 1)
    } catch (err) {
      console.warn('[repurpose_v2_ai] [top] Top-line prompt failed:', err.message)
      return null
    }
  }
  // The older one-call prompt (top || bottom pairs straight from the video), used only when the
  // analysis or the top lines can't be had. The demo text on screen only when it fails twice too.
  const legacyOverlays = async () => {
    let problem
    let retryPrompt = overlayPrompt
    try {
      const raw = await callOverlay(thinking)
      const overlays = readOverlays(raw)
      if (overlays) return overlays
      problem = 'the reply had too few readable options'
      if (customOverlay) {
        campaignNote = String(raw || '').trim().split('\n')[0].replace(/[*_#`]+/g, '').trim().slice(0, 200)
        retryPrompt = withIdentity(getGeminiOverlayPrompt(), identity)
        console.warn(`[repurpose_v2_ai] Campaign prompt declined this clip ("${campaignNote}"), writing standard text on screen`)
      }
    } catch (err) {
      problem = `the call failed (${err.message})`
    }
    if (retryPrompt === overlayPrompt) console.warn(`[repurpose_v2_ai] Text on screen: ${problem}, trying once more${thinking ? ' without thinking' : ''}`)
    try {
      const overlays = readOverlays(await callOverlay(null, retryPrompt), retryPrompt === overlayPrompt ? minOverlays : 5)
      if (overlays) return overlays
      problem = 'the reply had too few readable options'
    } catch (err) {
      problem = `the call failed (${err.message})`
    }
    campaignNote = ''
    usedDemo = true
    console.error(`[repurpose_v2_ai] [overlay] FAILED twice, using the demo text on screen: ${problem}`)
    return [...DEFAULT_OVERLAYS]
  }
  const overlaysPromise = (async () => {
    const analysis = await analyseVideo()
    resolveBreakdown(analysis || '')
    if (analysis) {
      breakdown = analysis
      mood = parseBreakdownMood(analysis)
      const summary = parseBreakdownSummary(analysis)
      if (summary) console.log(`[repurpose_v2_ai] What Gemini understood of the clip: ${summary.slice(0, 400)}`)
      if (mood) console.log(`[repurpose_v2_ai] Clip mood: ${mood}`)
      const tops = await writeTopLines(analysis)
      if (tops) return tops
      console.warn('[repurpose_v2_ai] [top] No usable top lines from the breakdown, using the one-call prompt')
    } else {
      console.warn('[repurpose_v2_ai] [analysis] No breakdown, using the one-call prompt')
    }
    const overlays = await legacyOverlays()
    // Keep the owner's breakdown for the bottom line when there is one.
    if (analysis && !usedDemo) breakdown = analysis
    return overlays
  })()

  // The caption starts once the breakdown is ready; with no breakdown the step reads the video itself.
  const captionPromise = breakdownReady.then(analysisText => makeCaption(analysisText, analysisText ? [] : (overlayMedia || visualParts)))
  // Never leave the caption waiting if the text-on-screen steps fail before the analysis resolves.
  overlaysPromise.catch(() => resolveBreakdown(''))
  const [overlays, caption] = await Promise.all([overlaysPromise, captionPromise])
  return { overlays, caption, mood, campaignNote, bottomsByTop, usedDemo, breakdown: usedDemo ? '' : breakdown, captionMeta, credit: creditFound }
}

// The first two words of a line, stripped of emoji, punctuation and case — enough
// to recognise "the way ___", "not him ___", "bro really ___" as the same opener
// across different clips, without treating two genuinely different lines that
// merely share one word as duplicates.
function openerSignature(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ')
}

// Each generation is a separate API call with no memory of the last one, so the
// model has no way to know it has opened the last six clips the same way — it
// reaches for whichever format it likes and that lands at index 0 every time,
// which is the only position anything reads.
//
// This does not second-guess the ranking: whatever the model put first stays
// first as long as its opener hasn't just been used. Only when the top pick
// repeats a recent default does the highest-ranked option with a fresh opener
// move up — so the default is still the model's own best judgement, just not the
// same phrasing over and over. If every option is stale, the ranking is left
// exactly as it came back rather than forcing a worse line to the top.
function promoteFreshOpener(overlays, recentHooks) {
  if (overlays.length < 2 || !recentHooks?.length) return overlays
  const stale = new Set(recentHooks.map(openerSignature).filter(Boolean))
  if (!stale.size) return overlays
  const freshIndex = overlays.findIndex(text => !stale.has(openerSignature(text)))
  if (freshIndex <= 0) return overlays
  console.log(`[repurpose_v2_ai] Opener "${openerSignature(overlays[0])}" was used recently — promoting option ${freshIndex + 1}`)
  return [overlays[freshIndex], ...overlays.filter((_, index) => index !== freshIndex)]
}

// Merge the user's original overlay into an overlay list: in 'original'/'exact'
// mode it goes first (= becomes the default burned-in text), otherwise appended.
//
// Gemini's own order is otherwise preserved exactly. Options opening with
// "the way ___" used to be pushed to the back of the list, because that opener
// kept winning index 0 regardless of fit. The overlay prompt now ranks its own
// output strongest-to-weakest and explicitly offers "the way he just—" as a
// format, so demoting those lines would have discarded the model's ranking on
// precisely the phrasing the prompt asks for.
function mergeOriginalOverlay(overlays, overlayMode, originalOverlay) {
  if (!originalOverlay) return overlays
  const rest = overlays.filter(t => t !== originalOverlay)
  if (overlayMode === 'original' || overlayMode === 'exact') {
    return [originalOverlay, ...rest]
  }
  return [...rest, originalOverlay]
}

async function runAIPipeline(videoPath, intensity = 'medium', ratio = '9:16', tone = 'relatable', overlayMode = 'generated', originalOverlay = '') {
  if (!hasLocalModel()) {
    console.warn('[repurpose_v2_ai] Local model not configured — using defaults')
    const overlays = mergeOriginalOverlay(overlayMode === 'exact' ? [] : [...DEFAULT_OVERLAYS], overlayMode, originalOverlay)
    return { context: {}, overlays, caption: DEFAULT_CAPTION }
  }

  // Step 1: Transcribe with Whisper
  let transcript = ''
  if (videoPath && fs.existsSync(videoPath)) {
    try {
      console.log('[repurpose_v2_ai] Transcribing with Whisper...')
      const { transcribeVideo } = require('./transcriber')
      const result = await transcribeVideo(videoPath)
      if (result.success && result.transcript) {
        transcript = result.transcript
        console.log('[repurpose_v2_ai] Transcript:', transcript.slice(0, 80) + '...')
      } else {
        console.warn('[repurpose_v2_ai] Whisper failed:', result.error)
      }
    } catch (error) {
      console.warn('[repurpose_v2_ai] Whisper exception:', error.message)
    }
  }

  // Step 2: Fallback context if no transcript (never use filename — it's a technical path)
  if (!transcript) {
    transcript = '[No speech detected in this video. Generate 20 highly relatable, viral overlay texts and an Instagram caption suited for a short-form social media video clip.]'
  }

  // Step 3: Generate overlays + caption with local model.
  // In 'exact' mode the user wants only the exact on-screen text — skip AI overlay generation entirely.
  const skipOverlayGeneration = overlayMode === 'exact'
  try {
    console.log(`[repurpose_v2_ai] Sending to local model (${getModel()}) at ${getLocalEndpoint()}...`)
    const [overlaysResult, captionResult] = await Promise.allSettled([
      skipOverlayGeneration ? Promise.resolve([]) : generateOverlays(transcript),
      generateCaption(transcript),
    ])
    let overlays = skipOverlayGeneration
      ? []
      : (overlaysResult.status === 'fulfilled' ? overlaysResult.value : [...DEFAULT_OVERLAYS])
    const caption = captionResult.status === 'fulfilled' ? captionResult.value : DEFAULT_CAPTION

    // Merge original overlay: always include it, position based on mode
    overlays = mergeOriginalOverlay(overlays, overlayMode, originalOverlay)

    console.log(`[repurpose_v2_ai] Done — ${overlays.length} overlays, caption: ${caption.slice(0, 60)}...`)
    return { context: {}, overlays, caption }
  } catch (error) {
    console.error('[repurpose_v2_ai] Local model failed:', error.message)
    const overlays = mergeOriginalOverlay(overlayMode === 'exact' ? [] : [...DEFAULT_OVERLAYS], overlayMode, originalOverlay)
    return { context: {}, overlays, caption: DEFAULT_CAPTION }
  }
}

// wantBottoms (Profile's "Bottom text", on by default): every top line gets a bottom line.
// wantHighlights (Profile's "Red key words", on by default): 1–2 red words picked per top line.
async function runGeminiPipeline(videoPath, intensity = 'medium', ratio = '9:16', tone = 'relatable', overlayMode = 'generated', originalOverlay = '', recentHooks = [], onPhase = () => {}, customPrompts = {}, { wantBottoms = true, wantHighlights = true, userId = '', identity = null } = {}) {
  if (!hasGeminiAPI()) {
    console.warn('[repurpose_v2_ai] Gemini API not configured — using defaults')
    const overlays = mergeOriginalOverlay(overlayMode === 'exact' ? [] : [...DEFAULT_OVERLAYS], overlayMode, originalOverlay)
    return { context: {}, overlays, caption: DEFAULT_CAPTION }
  }

  // Steps 1 and 3 run one after the other, Whisper first. They used to run
  // concurrently, but each takes a CPU slot, and together with the video
  // chain's own crop-detection (started alongside this) that is three slot
  // requests against a pool of two — crop-detection, first on the video chain's
  // critical path, always queued behind frame extraction. Frames alone is ~3s,
  // so running it after Whisper adds only about that to this chain.
  const hasVideo = Boolean(videoPath && fs.existsSync(videoPath))

  // Per-phase durations, reported to the caller as each phase lands so they can
  // be attached to the job and shown in the UI. Reading these out of docker logs
  // has repeatedly proved impractical, and without them "generation is slow" can
  // only be guessed at — which has misdiagnosed this twice. Reported live rather
  // than only at the end because the card that shows them closes shortly after
  // the job finishes.
  const timings = {}
  const reportPhase = () => { try { onPhase({ ...timings }) } catch { /* never break generation for a progress update */ } }

  // Per-word timings from the same Whisper run, handed back so auto subtitles need no second
  // transcription of the clip (a second run per clip roughly doubled the CPU cost of generating
  // and made downloads wait on it). null = transcription failed, [] = it ran and found no speech.
  let transcriptWords = null

  // Step 1: Transcribe with Whisper
  const transcriptPromise = (async () => {
    if (!hasVideo) return ''
    const startedAt = Date.now()
    try {
      console.log('[repurpose_v2_ai] Transcribing with Whisper...')
      const { transcribeVideo } = require('./transcriber')
      const result = await transcribeVideo(videoPath, { words: true })
      if (result.success) transcriptWords = Array.isArray(result.words) ? result.words : []
      if (result.success && result.transcript) {
        timings.transcribeMs = Date.now() - startedAt
        reportPhase()
        console.log(`[repurpose_v2_ai] Whisper took ${timings.transcribeMs}ms — transcript: ${result.transcript.slice(0, 80)}...`)
        return result.transcript
      }
      timings.transcribeMs = Date.now() - startedAt
      reportPhase()
      console.warn(`[repurpose_v2_ai] Whisper failed after ${timings.transcribeMs}ms:`, result.error)
      return ''
    } catch (error) {
      timings.transcribeMs = Date.now() - startedAt
      reportPhase()
      console.warn(`[repurpose_v2_ai] Whisper exception after ${timings.transcribeMs}ms:`, error.message)
      return ''
    }
  })()

  // Step 3: Extract a handful of frames for Gemini to see visually — cheaper than
  // uploading the full video (images bill at a roughly fixed per-image cost,
  // not per-second of duration) and this is the exact approach that gave
  // accurate results before video upload replaced it. Best-effort — falls back
  // to transcript-only generation if extraction fails for any reason.
  const extractFrames = async () => {
    if (!hasVideo) return []
    const startedAt = Date.now()
    const parts = await prepareGeminiFrames(videoPath)
    timings.framesMs = Date.now() - startedAt
    reportPhase()
    console.log(`[repurpose_v2_ai] Frame extraction took ${timings.framesMs}ms (${parts.length} frames)`)
    return parts
  }

  // Frames run alongside Whisper: six single-frame grabs that take no CPU slot (extractKeyframes),
  // so there is nothing to wait for. Running them after Whisper added their ~3 s to every clip.
  const phaseStartedAt = Date.now()
  const framesPromise = extractFrames()
  // The whole clip with sound for the text on screen (frames stay for the caption). Not needed in
  // 'exact' mode, which writes no text on screen.
  const videoPromise = hasVideo && overlayMode !== 'exact' ? prepareGeminiVideo(videoPath) : Promise.resolve([])
  let transcript = await transcriptPromise
  const visualParts = await framesPromise
  const videoParts = await videoPromise
  console.log(`[repurpose_v2_ai] Transcribe+frames phase took ${Date.now() - phaseStartedAt}ms total`)

  // Step 2: Fallback context if no transcript (never use filename — it's a technical path)
  if (!transcript) {
    transcript = '[No speech detected in this video. Generate 20 highly relatable, viral overlay texts and an Instagram caption suited for a short-form social media video clip.]'
  }

  // Step 4: Generate overlays + caption with a SINGLE Gemini call (repeated calls
  // against the same frames would re-bill them, so one combined call instead of
  // two roughly halves that cost).
  // In 'exact' mode the user wants only the exact on-screen text — skip AI overlay generation entirely.
  const skipOverlayGeneration = overlayMode === 'exact'
  // Kept on the clip (and shown in the editor), so it is clear whether a clip
  // was written with the account's own prompt or the standard one.
  const campaign = {
    overlay: !skipOverlayGeneration && Boolean(String(customPrompts.overlay || '').trim()),
    caption: Boolean(String(customPrompts.caption || '').trim()),
  }
  const geminiStartedAt = Date.now()
  // Runs alongside the overlay/caption calls, so it adds next to no time. Never throws.
  const hasSpeech = Boolean(transcriptWords && transcriptWords.length && hasRealTranscriptText(transcript))
  const geminiJson = prompt => callGeminiAPIWithRetry(prompt, [], 2, null, { responseMimeType: 'application/json', temperature: 0.2 })
  // The subtitle words get a spelling fix (the Caption Kit draws them; captions.js cleans and caches them).
  const wordsPromise = hasSpeech
    ? correctCaptionWords(transcriptWords, transcript)
    : Promise.resolve(transcriptWords)
  // Sound effects placed on the clip's key moments (sfx.js). Also alongside, also never throws:
  // no speech or a failed call gives just the opening whoosh. None while the feature is off.
  const sfxPromise = !SOUND_EFFECTS_ENABLED
    ? Promise.resolve([])
    : hasSpeech
      ? probeDurationSeconds(videoPath).then(durationSec => planSoundEffects({
        words: transcriptWords,
        transcript,
        durationSec,
        callJson: geminiJson,
      }))
      : Promise.resolve([...FALLBACK_SOUND_EFFECTS])
  try {
    console.log(`[repurpose_v2_ai] Sending to Gemini (${getGeminiModel()})${visualParts.length ? ` with ${visualParts.length} frames` : ' — text-only'}...`)
    const { overlays: generatedOverlays, caption, mood, campaignNote, bottomsByTop, usedDemo, breakdown, captionMeta, credit } = await generateOverlaysAndCaptionGemini(transcript, visualParts, { skipOverlays: skipOverlayGeneration, customPrompts, overlayParts: videoParts, recentHooks, userId, identity })
    timings.geminiMs = Date.now() - geminiStartedAt
    reportPhase()
    // The campaign prompt turned this clip down: the text on screen is the standard one, and the
    // clip shows why (campaign_prompts.overlay_declined, Projects.jsx / editor.jsx).
    if (campaignNote) Object.assign(campaign, { overlay: false, overlay_declined: campaignNote })

    // Merge original overlay: always include it, position based on mode
    // Freshen the opener before merging, so the clipper's own original text keeps
    // its guaranteed position and only the model's own ordering is touched.
    // About 7-8 of the model's options end with a mood emoji (💀 😂 😭 😱 …); the demo text is left alone.
    const rankedOverlays = usedDemo
      ? promoteFreshOpener(generatedOverlays, recentHooks)
      : addMoodEmojiToSome(promoteFreshOpener(generatedOverlays, recentHooks), mood)
    const overlays = mergeOriginalOverlay(rankedOverlays, overlayMode, originalOverlay)
    // Each top line's bottom line (the second text, under the video), in the final order; '' for a
    // top without one (e.g. the clipper's own text merged in above).
    const bottomTexts = overlays.map(top => (bottomsByTop && bottomsByTop.get(overlayKey(top))) || '')
    // While Profile's "Bottom text" is on, every top line gets one: those that came back without a
    // bottom line (a campaign prompt can make the model drop it), the clipper's own top text merged
    // in above, and 'exact' mode's original text are written by one more call with the same clip.
    // Not for the demo text (the text-on-screen calls failed).
    // The red key words of each final top line (highlight.js), picked alongside: a cheap text-only
    // call. Not for the demo text.
    const highlightsPromise = wantHighlights && !usedDemo && overlays.length
      ? pickOverlayHighlights(overlays, geminiJson)
      : Promise.resolve(overlays.map(() => []))
    // The clip's bottom line (under its default top line) comes from the owner's bottom-line prompt,
    // run on the breakdown the main call wrote; its other lines become the bottom options.
    let bottomOptions = []
    if (wantBottoms && !usedDemo && breakdown && overlays[0]) {
      const reaction = await writeReactionBottom(breakdown, overlays[0], transcript)
      if (reaction.best) {
        bottomTexts[0] = reaction.best
        bottomOptions = reaction.options
      }
      console.log(`[repurpose_v2_ai] [bottom] ${reaction.best ? `"${reaction.best}" (${reaction.options.length} options)` : 'no usable line, keeping the paired one'}`)
    }
    const missing = wantBottoms && !usedDemo ? overlays.map((top, index) => (bottomTexts[index] ? -1 : index)).filter(index => index >= 0) : []
    let written = 0
    if (missing.length) {
      const bottoms = await writeMissingBottoms(missing.map(index => overlays[index]), {
        transcript,
        media: videoParts?.length ? videoParts : visualParts,
        hasRealTranscript: hasRealTranscriptText(transcript),
        breakdown,
      })
      missing.forEach((index, i) => { if (bottoms[i]) { bottomTexts[index] = bottoms[i]; written += 1 } })
    }
    const campaignState = campaign.overlay || campaignNote ? (campaignNote ? 'declined this clip' : 'on') : 'off'
    console.log(`[repurpose_v2_ai] [overlay] ${overlays.length} options, ${bottomTexts.filter(Boolean).length} with a bottom line (campaign prompt ${campaignState}${missing.length ? `, ${missing.length} came without one, ${written} written by a second call` : ''}${wantBottoms ? '' : ', bottom text off in Profile'})${usedDemo ? ' (demo text)' : ''}`)

    const highlights = await highlightsPromise
    if (wantHighlights) console.log(`[repurpose_v2_ai] [overlay] Red key words: ${highlights.filter(words => words.length).length} of ${overlays.length} lines (first: ${JSON.stringify(highlights[0] || [])})`)

    console.log(`[repurpose_v2_ai] Done — ${overlays.length} overlays, caption: ${caption.slice(0, 60)}...`)
    const sfx = await sfxPromise
    console.log(`[repurpose_v2_ai] Sound effects: ${sfx.map(item => `${item.sound}@${item.t}s`).join(', ')}`)
    return { context: {}, overlays, bottomTexts, bottomOptions, highlights, caption, captionMeta, credit, breakdown: usedDemo ? '' : breakdown, timings, words: await wordsPromise, campaign, sfx, mood }
  } catch (error) {
    timings.geminiMs = Date.now() - geminiStartedAt
    reportPhase()
    console.error('[repurpose_v2_ai] Gemini API failed:', error.message)
    const overlays = mergeOriginalOverlay(overlayMode === 'exact' ? [] : [...DEFAULT_OVERLAYS], overlayMode, originalOverlay)
    return { context: {}, overlays, caption: DEFAULT_CAPTION, timings, words: await wordsPromise, sfx: await sfxPromise }
  }
}

// Spelling fix for a clip's subtitle words, outside generation ("Redo subtitles" in the editor).
// Same step as runGeminiPipeline. Never throws.
async function refineCaptionWords(words, transcript) {
  if (!Array.isArray(words) || !words.length || !hasGeminiAPI() || !hasRealTranscriptText(transcript)) return words
  return correctCaptionWords(words, transcript)
}

// The video's length in seconds, or null if it can't be read.
function probeDurationSeconds(videoPath) {
  return new Promise(resolve => {
    require('child_process').execFile('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath,
    ], { timeout: 15000 }, (error, stdout) => {
      const value = Number.parseFloat(String(stdout || '').trim())
      resolve(!error && Number.isFinite(value) && value > 0 ? value : null)
    })
  })
}

function hasRealTranscriptText(transcript) {
  return Boolean(transcript) && !String(transcript).startsWith('[No speech detected')
}

// The app's Gemini JSON call (text only), for Auto-Edit's plan. Undefined when no key is set, so the plan falls back to rules.
const autoEditJsonCall = () => (hasGeminiAPI()
  ? prompt => callGeminiAPIWithRetry(prompt, [], 2, null, { responseMimeType: 'application/json', temperature: 0.2 })
  : undefined)

module.exports = {
  closeEnough,
  autoEditJsonCall,
  pickRedWords,
  shuffleClipCaption,
  findInstagramHandle,
  DEFAULT_OVERLAYS,
  parseOverlayPairsFromText,
  parseNumberedLines,
  overlayKey,
  DEFAULT_CAPTION,
  runAIPipeline,
  runGeminiPipeline,
  detectOverlayTextGemini,
  rewordOverlayText,
  generateOverlaysAndCaptionGemini,
  writeReactionBottom,
  writeMissingBottoms,
  callGeminiAPIWithRetry,
  hasGeminiAPI,
  prepareGeminiVideo,
  promptFor,
  geminiCacheKey,
  correctCaptionWords,
  refineCaptionWords,
  // Backward compatibility exports
  runQwenPipeline: runAIPipeline,
}
