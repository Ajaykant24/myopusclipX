const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { transcribeVideo } = require('./transcriber')

// Word timings for the subtitles. The subtitles themselves are drawn by the Caption Kit
// (backend/caption-kit, wrapped by caption_kit.js): this file only transcribes, cleans and caches words.

// Word-level timings for auto subtitles. Whisper is slow, so a clip is transcribed at
// most once: the words are cached beside the other data files, keyed by the clip id and
// invalidated if the video file itself changes.
const inFlight = new Map()
// 2 = the Caption Kit words (no forced capitals, sentence_end).
const CACHE_VERSION = 2

function safeName(clipId) {
  return String(clipId).replace(/[^\w.-]/g, '_')
}

// Subtitles show words only — no commas, full stops, question/exclamation marks, quotes,
// colons, ellipses, brackets, emoji and the like. Kept: letters (with accents), digits, an
// apostrophe inside a word (don't, it's), $ % &, and a full stop or comma between digits
// (3.5, 1,000). Hyphens and dashes become a space. MUST match cleanCaptionWord in
// frontend/editor.jsx.
function stripPunctuation(word) {
  return String(word ?? '')
    .replace(/[-‐-―]+/g, ' ')
    .replace(/(?<=\p{L})['’](?=\p{L})/gu, '\u0000')
    .replace(/(?<=\d)\.(?=\d)/g, '\u0001')
    .replace(/(?<=\d),(?=\d)/g, '\u0002')
    .replace(/[^\p{L}\p{M}\p{N}\s$%&\u0000\u0001\u0002]/gu, '')
    .replace(/\u0000/g, "'")
    .replace(/\u0001/g, '.')
    .replace(/\u0002/g, ',')
    .replace(/\s+/g, ' ')
    .trim()
}

// A word that ended a sentence in the speech-to-text (a trailing . ? ! or …, maybe followed by a quote or
// bracket). The punctuation itself is never shown, but the Caption Kit starts a new card after such a word
// (caption_engine `sentence_end`).
const SENTENCE_END = /[.?!…]["'”’)\]]*$/

// Words as the engine gets them: { word, start, end, sentence_end? }. No punctuation (the owner's rule)
// and no forced capitals (each template sets its own case). Raw words from Whisper may still carry their
// punctuation or an earlier `sentence_end`; both are used before the punctuation is dropped.
function cleanWords(rawWords) {
  return (rawWords || [])
    .map(item => {
      const raw = String(item?.word ?? '').trim()
      return {
        word: stripPunctuation(raw),
        start: Number(item?.start),
        end: Number(item?.end),
        ...(item?.sentence_end || SENTENCE_END.test(raw) ? { sentence_end: true } : {}),
      }
    })
    .filter(item => item.word && Number.isFinite(item.start) && Number.isFinite(item.end) && item.end >= item.start)
}

// Words cached before the Caption Kit are Title Case (the old drawtext subtitles capitalised every word)
// and have no sentence breaks. Lower-casing them, except a lone I, makes them read right in every template;
// names that were capitalised only by that rule can't be told apart, so they come back after "Redo subtitles".
function lowerLegacyWords(words) {
  return words.map(item => ({ ...item, word: /^I(['’]\w+)?$/.test(item.word) ? item.word : item.word.toLowerCase() }))
}

// An empty list ("no speech", or a run that found nothing) is trusted for a few minutes only, then asked again: a clip must not stay
// subtitle-less for good because of one bad run.
const EMPTY_TRUST_MS = 5 * 60 * 1000
function staleEmpty(cached) {
  return cached.words.length === 0 && (!cached.at || Date.now() - cached.at > EMPTY_TRUST_MS)
}

// Word re-timing (word_retime.py): Whisper's word times are loose, so each word is nudged to the real voice onset in the clip's audio.
// A cache entry carries `timing: WORD_TIMING` once that has been done (or found to have nothing to do), so it runs once per clip. Words
// cached before it existed (and the ones Clipper seeds from the engine's transcript) get it the first time they are asked for: about a
// second, no Whisper. WORD_RETIME=0 turns it off. A run that fails (no numpy, a timeout) keeps the words as they are and is not retried
// on every request.
const WORD_TIMING = 'onset-1'
const RETIME_TIMEOUT_MS = 60 * 1000
const retimeFailed = new Set()
const retimeOn = () => process.env.WORD_RETIME !== '0'
// R155: the re-timing suits talking videos (podcast, interview, movie / TV) and is unreliable over game sound, music and noise, so it only
// runs for clips the policy allows (main.js sets it from the project's video type). No policy = never: the old behaviour, Whisper's own times.
let retimePolicy = () => false
function setRetimePolicy(fn) { retimePolicy = typeof fn === 'function' ? fn : () => false }
function retimeAllowed(clipId) {
  if (!retimeOn()) return false
  try { return retimePolicy(clipId) === true } catch { return false }
}

function retimeWords(videoPath, words) {
  const key = `${videoPath}:${words.length}`
  if (!retimeOn() || !words.length || retimeFailed.has(key)) return Promise.resolve({ words, ok: !retimeOn() })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retime-'))
  const input = path.join(dir, 'in.json')
  const output = path.join(dir, 'out.json')
  fs.writeFileSync(input, JSON.stringify({ words }))
  return new Promise(resolve => {
    execFile(process.env.WORD_RETIME_PYTHON || 'python3', [path.join(__dirname, 'word_retime.py'), videoPath, input, output], { timeout: RETIME_TIMEOUT_MS }, error => {
      let result = { words, ok: false }
      try {
        if (!error) {
          const parsed = JSON.parse(fs.readFileSync(output, 'utf8'))
          // A flat or silent recording leaves the words as they were: that is still a finished answer (stats.applied false + reason).
          if (parsed.stats && Array.isArray(parsed.words) && parsed.words.length === words.length) {
            result = { words: cleanWords(parsed.words), ok: true, stats: parsed.stats }
            if (parsed.stats.applied) console.log(`[captions] re-timed ${parsed.stats.moved}/${words.length} words (mean shift ${parsed.stats.mean_shift_ms} ms)`)
          }
        }
      } catch { /* keep the original words */ }
      if (!result.ok) { retimeFailed.add(key); console.warn(`[captions] word re-timing skipped: ${error ? String(error.message).split('\n')[0] : 'bad answer'}`) }
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* temp dir */ }
      resolve(result)
    })
  })
}

function cacheStamp(videoPath) {
  const stat = fs.statSync(videoPath)
  return `${stat.size}:${Math.trunc(stat.mtimeMs)}`
}

function writeCache(cacheDir, clipId, stamp, words, timing, orig) {
  try {
    fs.mkdirSync(cacheDir, { recursive: true })
    const cacheFile = path.join(cacheDir, `${safeName(clipId)}.json`)
    const tempFile = `${cacheFile}.tmp-${process.pid}`
    fs.writeFileSync(tempFile, JSON.stringify({ stamp, v: CACHE_VERSION, at: Date.now(), ...(timing ? { timing } : {}), ...(orig ? { orig } : {}), words }))
    fs.renameSync(tempFile, cacheFile)
  } catch (error) {
    console.error('[captions] Failed to cache words (non-fatal):', error.message)
  }
}

// Stores word timings that are already known (from the transcription generation ran anyway), so
// the clip's first preview or download does not transcribe it a second time.
function saveClipWords(clipId, videoPath, cacheDir, rawWords) {
  writeCache(cacheDir, clipId, cacheStamp(videoPath), cleanWords(rawWords))
}

async function loadOrTranscribe(clipId, videoPath, cacheDir) {
  const stamp = cacheStamp(videoPath)
  const cacheFile = path.join(cacheDir, `${safeName(clipId)}.json`)

  try {
    const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    // Re-cleaned on the way out so words cached before the punctuation rule are fixed too.
    if (cached.stamp === stamp && Array.isArray(cached.words) && !staleEmpty(cached)) {
      const words = cleanWords(cached.words)
      const ready = cached.v === CACHE_VERSION ? words : lowerLegacyWords(words)
      if (cached.timing === WORD_TIMING || !ready.length || !retimeAllowed(clipId)) return ready
      // A talking video cached before the re-timing step: do it once now (no Whisper) and keep the answer (and the untouched words).
      const timed = await retimeWords(videoPath, ready)
      if (timed.ok) writeCache(cacheDir, clipId, stamp, timed.words, WORD_TIMING, ready)
      return timed.words
    }
  } catch { /* no cache yet, or unreadable — transcribe */ }

  const result = await transcribeVideo(videoPath, { words: true })
  if (!result.success) throw new Error(result.error || 'Transcription failed')
  const plain = cleanWords(result.words)
  const allowed = retimeAllowed(clipId)
  const timed = allowed ? await retimeWords(videoPath, plain) : { words: plain, ok: false }

  writeCache(cacheDir, clipId, stamp, timed.words, allowed && timed.ok ? WORD_TIMING : undefined, allowed && timed.ok ? plain : undefined)
  return timed.words
}

// "Redo subtitles": transcribes the clip again (with the current model) and replaces its cached
// words. refine(words, transcript) adds the spelling fix and key-word picks. While it runs, any
// preview or export of the clip waits for it instead of reading the old words.
function redoClipWords(clipId, videoPath, cacheDir, refine) {
  const key = String(clipId)
  const job = (async () => {
    const result = await transcribeVideo(videoPath, { words: true })
    if (!result.success) throw new Error(result.error || 'Transcription failed')
    const refined = typeof refine === 'function' ? await refine(result.words || [], result.transcript || '') : result.words
    const plain = cleanWords(refined)
    const allowed = retimeAllowed(clipId)
    const timed = allowed ? await retimeWords(videoPath, plain) : { words: plain, ok: false }
    writeCache(cacheDir, clipId, cacheStamp(videoPath), timed.words, allowed && timed.ok ? WORD_TIMING : undefined, allowed && timed.ok ? plain : undefined)
    return timed.words
  })().finally(() => { if (inFlight.get(key) === job) inFlight.delete(key) })
  inFlight.set(key, job)
  return job
}

// The clip's cached words, or null when they aren't cached yet. Never transcribes: for background work
// (the Projects pre-warm) that must not start Whisper.
function peekClipWords(clipId, videoPath, cacheDir) {
  try {
    const cached = JSON.parse(fs.readFileSync(path.join(cacheDir, `${safeName(clipId)}.json`), 'utf8'))
    if (cached.stamp !== cacheStamp(videoPath) || !Array.isArray(cached.words) || staleEmpty(cached)) return null
    // Words still waiting for their re-timing are not "cached" yet: a pre-warm would hash them and the real download (re-timed) would not match.
    if (cached.timing !== WORD_TIMING && cached.words.length && retimeAllowed(clipId)) return null
    const words = cleanWords(cached.words)
    return cached.v === CACHE_VERSION ? words : lowerLegacyWords(words)
  } catch {
    return null
  }
}

// Concurrent requests for one clip (the editor's preview and an export, say) share a
// single Whisper run instead of each starting their own.
function getClipWords(clipId, videoPath, cacheDir) {
  const key = String(clipId)
  if (!inFlight.has(key)) {
    const job = loadOrTranscribe(clipId, videoPath, cacheDir).finally(() => inFlight.delete(key))
    inFlight.set(key, job)
  }
  return inFlight.get(key)
}


module.exports = { WORD_TIMING, setRetimePolicy, retimeWords, redoClipWords, saveClipWords, getClipWords, peekClipWords, cleanWords, stripPunctuation }
