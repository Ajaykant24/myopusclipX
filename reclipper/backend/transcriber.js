const { execFile } = require('child_process')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { acquireCpuSlot, heavyJobThreads } = require('./cpu_budget')

// Where the Whisper model is kept (transcribe.py downloads it there once). On the storage disk,
// so it survives container restarts instead of being downloaded again.
const WHISPER_MODEL_DIR = path.join(process.env.STORAGE_DIR || __dirname, 'models')

function whisperEnv(threads) {
  return { ...process.env, OMP_NUM_THREADS: String(threads), WHISPER_MODEL_DIR }
}

// Loads (and on the first run downloads) the model in the background when the server starts,
// so the first clip after an update isn't held up by the download. Never throws.
function prepareWhisperModel() {
  try {
    fs.mkdirSync(WHISPER_MODEL_DIR, { recursive: true })
    execFile('python3', [path.join(__dirname, 'transcribe.py'), '--prepare'], { timeout: 20 * 60 * 1000, env: whisperEnv(1) }, (error, stdout, stderr) => {
      const message = String(stderr || '').trim().split('\n').pop()
      if (error) console.warn('[transcriber] Model preparation failed:', message || error.message)
      else console.log(`[transcriber] ${message}`)
    })
  } catch (error) {
    console.warn('[transcriber] Model preparation failed:', error.message)
  }
}

// words: also return per-word timings (auto subtitles). Off by default — the hook
// generation path only needs the text and pays for word alignment otherwise.
async function transcribeVideo(videoPath, { words = false } = {}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    return { success: false, transcript: '', error: 'Video file not found' }
  }

  // Whisper is the heaviest CPU step in a clip, so it draws from the same slot
  // pool as the ffmpeg passes — without this a batch could run one Whisper per
  // clip on top of the encodes. The slot is held for the transcription only; the
  // Gemini calls that follow wait on the network with no slot, which is what
  // lets every clip in a batch start at once.
  const releaseCpuSlot = await acquireCpuSlot()
  // Worked out after taking the slot so the count includes this job.
  const whisperThreads = heavyJobThreads()
  // Declared out here so the finally can clean up, but created inside the try:
  // if mkdtemp fails outside it, the slot is never released and the pool
  // permanently loses one.
  let tmpDir = null

  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-'))
    const jsonFile = path.join(tmpDir, 'transcript.json')
    await new Promise((resolve, reject) => {
      execFile(
        'python3',
        // transcribe.py rather than the `whisper` CLI: same tiny.en weights on
        // CTranslate2 instead of PyTorch. The reference implementation measured
        // 45s for one clip on an idle box, the largest remaining cost in a
        // generation. Decoding settings (greedy, no previous-text conditioning)
        // moved into the script; it also writes to the exact path given, so the
        // old guessing at whisper's input-derived output filename is gone.
        [path.join(__dirname, 'transcribe.py'), videoPath, jsonFile, String(whisperThreads), ...(words ? ['words'] : [])],
        {
          // Was 120s, and a measured run took 108.8s under the old engine —
          // clips were being killed just short of finishing, losing the
          // transcript silently and falling back to weaker overlays. This engine
          // should land far under, but the ceiling should not sit on the p99.
          timeout: 900000,
          maxBuffer: 8 * 1024 * 1024,
          // CTranslate2 reads its thread count from the constructor argument the
          // script passes, but OpenMP is what the underlying BLAS honours, so
          // both are set. Otherwise it takes every core and competes with the
          // ffmpeg passes running alongside it — see cpu_budget.js.
          env: whisperEnv(whisperThreads),
        },
        (error, stdout, stderr) => {
          if (error) reject(new Error(stderr || error.message))
          else resolve()
        },
      )
    })

    if (!fs.existsSync(jsonFile)) {
      return { success: false, transcript: '', error: 'Whisper output not found' }
    }

    const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'))
    const transcript = (data.text || '').trim()
    const segments = (data.segments || []).map(s => ({
      start: s.start,
      end: s.end,
      text: s.text,
    }))

    // A word that ended a sentence keeps that fact (sentence_end) even after later steps drop the punctuation:
    // the Caption Kit starts a new caption card after it (caption_engine).
    const wordTimings = (data.words || []).map(w => ({
      word: w.word,
      start: w.start,
      end: w.end,
      ...(/[.?!…]["'”’)\]]*$/.test(String(w.word || '').trim()) ? { sentence_end: true } : {}),
    }))
    if (data.model) console.log(`[transcriber] Transcribed with ${data.model}: ${wordTimings.length} words`)

    return { success: true, transcript, segments, words: wordTimings }
  } catch (error) {
    return { success: false, transcript: '', error: error.message }
  } finally {
    releaseCpuSlot()
    if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {} }
  }
}

module.exports = { transcribeVideo, prepareWhisperModel }
