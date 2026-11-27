// The AI part of Auto-Edit: ONE text-only Gemini call (the slot the old sound-effect planner used; it runs in parallel with the caption / top-line
// calls, so it adds no waiting). It is shown numbered words, loud moments and cuts and answers with NUMBERS, never seconds: models get
// timestamps wrong, code (rules.js) turns the numbers into exact times. Anything unusable falls back to rules, so Auto-Edit never fails.
const { PRESETS } = require('./edl')

const MOODS = ['funny', 'hype', 'story', 'wholesome', 'tense', 'clean']
const BEAT_TYPES = ['punchline', 'reveal', 'fail', 'shock', 'flex', 'cringe', 'wait_what', 'big_play', 'money', 'win', 'transition']
const EMOTIONS = ['laughing', 'skull', 'shocked', 'fire', 'eyes', 'clown', 'cold-face', 'mind-blown', 'sweat', 'money', '100', 'cap', 'pleading', 'rage', 'none']
const CONTENT = ['talking', 'gameplay', 'music_video', 'other']
const MAX_BEATS = 12
const MAX_WORDS_IN_PROMPT = 420

const wordLines = words => words.slice(0, MAX_WORDS_IN_PROMPT).map((w, i) => `[${i}] ${JSON.stringify(String(w.word))} ${Number(w.start).toFixed(2)}s`).join('\n')
const peakLines = peaks => peaks.map((p, i) => `peak:${i} at ${p.t.toFixed(2)}s (+${p.rise} dB louder than just before)`).join('\n')
const cutLines = cuts => cuts.map((t, i) => `cut:${i} at ${Number(t).toFixed(2)}s`).join('\n')

function buildPrompt({ words, moments, durationSec }) {
  return `You are a professional short-form video editor planning the effects for one clip (${Number(durationSec).toFixed(1)} seconds). You do NOT write times. You only choose WHICH numbered item a reaction belongs to.

WORDS (index, word, start time):
${words.length ? wordLines(words) : '(no speech in this clip)'}

LOUD MOMENTS:
${moments.peaks.length ? peakLines(moments.peaks) : '(none)'}

CUTS:
${moments.cuts.length ? cutLines(moments.cuts) : '(none)'}

Do three things.
1. Say what the clip is: "content" = ${CONTENT.join(' | ')}; "mood" = ${MOODS.join(' | ')}.
2. Choose background music: "music" = {"mood": one of the moods above, "energy": 1 (very calm) to 5 (very intense)}.
3. List the reaction beats: the moments an editor would put a sound or a zoom on. Punchlines, reveals, fails, shocks, flexes, cringe moments, "wait what" moments, big plays, money talk, wins, and big changes of scene. Give 3 to ${MAX_BEATS} beats, fewer if the clip is calm, in time order. For each beat:
   - "anchor": the exact item, like "word:17", "peak:4" or "cut:2" (use ONLY items listed above; prefer the word where the reaction starts)
   - "type": ${BEAT_TYPES.join(' | ')}
   - "strength": 1 (small) to 5 (the biggest moment of the clip)

Reply with JSON only, exactly like:
{"content":"talking","mood":"funny","music":{"mood":"funny","energy":2},"beats":[{"anchor":"word:17","type":"punchline","strength":4}]}`
}

function parseJson(raw) {
  const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  return JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text)
}

// Checks the AI's answer against what really exists. Returns a clean plan, or null when nothing usable is left.
function validatePlan(raw, { words, moments }) {
  if (!raw || typeof raw !== 'object') return null
  const limits = { word: words.length, peak: moments.peaks.length, cut: moments.cuts.length }
  const seen = new Set()
  const beats = []
  for (const b of Array.isArray(raw.beats) ? raw.beats : []) {
    const m = /^(word|peak|cut):(\d+)$/.exec(String(b?.anchor || '').trim())
    if (!m || Number(m[2]) >= limits[m[1]] || seen.has(m[0])) continue
    seen.add(m[0])
    const type = BEAT_TYPES.includes(b.type) ? b.type : 'big_play'
    const emotion = EMOTIONS.includes(b.emotion) ? b.emotion : 'none'
    beats.push({ anchor: m[0], type, emotion, strength: Math.min(5, Math.max(1, Math.round(Number(b.strength) || 3))) })
    if (beats.length >= MAX_BEATS) break
  }
  // an answer with no beats is fine when it says what the clip is (a music video needs none)
  if (!beats.length && !CONTENT.includes(raw.content)) return null
  const mood = MOODS.includes(raw.mood) ? raw.mood : 'funny'
  return {
    content: CONTENT.includes(raw.content) ? raw.content : 'talking',
    mood,
    music: { mood: MOODS.includes(raw.music?.mood) ? raw.music.mood : mood, energy: Math.min(5, Math.max(1, Math.round(Number(raw.music?.energy) || 3))) },
    beats,
  }
}

// No AI (no key, an error, rubbish JSON): the owner's rules. The 3 biggest loud moments get impacts, every cut gets a whoosh, a sudden jump gets a reaction sound.
function fallbackPlan({ words, moments, preset = 'funny' }) {
  const beats = []
  const byRise = moments.peaks.map((p, i) => ({ ...p, i })).sort((a, b) => b.rise - a.rise).slice(0, 3)
  for (const p of byRise) {
    beats.push({ anchor: `peak:${p.i}`, type: p.rise >= 15 ? 'shock' : 'big_play', emotion: p.rise >= 15 ? 'shocked' : (preset === 'funny' ? 'laughing' : 'fire'), strength: Math.min(5, Math.max(2, Math.round(p.rise / 5))) })
  }
  // No loud jumps (steady talking): the words that follow the longest pauses are the natural beats (a new thought, a punchline after a beat of silence).
  if (beats.length < 2 && words.length > 4) {
    const starts = words.map((w, i) => ({ i, gap: i ? w.start - words[i - 1].end : 0 })).filter(x => x.i > 1 && x.gap >= 0.25).sort((x, y) => y.gap - x.gap).slice(0, 4)
    starts.sort((x, y) => x.i - y.i).forEach((x, k) => beats.push({ anchor: `word:${x.i}`, type: ['punchline', 'reveal', 'wait_what', 'big_play'][k % 4], emotion: ['laughing', 'eyes', 'mind-blown', preset === 'funny' ? 'skull' : 'fire'][k % 4], strength: 3 }))
  }
  moments.cuts.slice(0, 3).forEach((t, i) => beats.push({ anchor: `cut:${i}`, type: 'transition', emotion: 'none', strength: 2 }))
  const mood = { funny: 'funny', hype: 'hype', story: 'story', clean: 'clean' }[preset] || 'funny'
  // No speech: a steady wall of sound with few jumps is music (no music is added on top); anything else is gameplay.
  const steady = (moments.activeFraction || 0) >= 0.95 && moments.peaks.length <= 3
  const content = !words.length ? (moments.hasAudio ? (steady ? 'music_video' : 'gameplay') : 'other') : 'talking'
  return { content, mood, music: { mood, energy: preset === 'hype' ? 4 : preset === 'clean' ? 1 : 2 }, beats }
}

// Never throws. callJson(prompt) -> the model's raw text. Returns { plan, source: 'gemini' | 'rules', error? }.
async function planEdit({ words = [], moments, durationSec, callJson, preset = 'funny' }) {
  const context = { words, moments }
  if (typeof callJson === 'function' && (words.length || moments.peaks.length || moments.cuts.length)) {
    let prompt = buildPrompt({ words, moments, durationSec })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const plan = validatePlan(parseJson(await callJson(prompt)), context)
        if (plan) return { plan, source: 'gemini' }
        prompt += '\n\nYour last reply was not usable. Reply with valid JSON only, using only the numbered items listed above.'
      } catch (error) {
        console.warn(`[autoedit] AI plan failed (attempt ${attempt + 1}):`, String(error.message || error).slice(0, 200))
        prompt += '\n\nYour last reply was not valid JSON. Reply with valid JSON only.'
      }
    }
  }
  return { plan: fallbackPlan({ words, moments, preset }), source: 'rules' }
}

module.exports = { planEdit, fallbackPlan, validatePlan, buildPrompt, parseJson, MOODS, BEAT_TYPES, EMOTIONS }
