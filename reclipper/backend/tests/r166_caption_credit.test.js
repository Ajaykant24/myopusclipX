// R166: every caption carries a video credit after its first paragraph, a rights line and one emoji; no hashtags; one fixed structure.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const https = require('https')
const { EventEmitter } = require('events')

process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'r166-'))
const main = require('../main')
const credit = require('../caption_credit')
const system = require('../caption_system')
const ai = require('../repurpose_v2_ai')
const map = require('../clipper_map')
const { VIDEO_ANALYSIS_PROMPT } = require('../overlay_prompt')

const KNOWN = { owner: 'Garage Clips', basis: 'watermark', confidence: 'confident' }
const UNKNOWN = { owner: '', basis: '', confidence: 'unknown' }
const REPLY = [
  'Nobody warned the driver about that wall, and honestly nobody could have.',
  'A street race goes sideways in the final corner and the whole crowd freezes, then the replay shows why it happened.',
  'What makes it land is the half second of silence before the crash, the kind of moment people rewatch for the reaction alone.',
  'It brings back that feeling of watching something go wrong in the best way, together with strangers.',
  'Some corners just win.',
  '🔥',
].join('\n\n')

test('parseCredit: confident, likely, unknown, malformed, markdown', () => {
  assert.deepEqual(credit.parseCredit('CREDIT: owner=Garage Clips | basis=watermark bottom right | confidence=confident'), { owner: 'Garage Clips', handle: '', basis: 'watermark bottom right', confidence: 'confident' })
  assert.equal(credit.parseCredit('**CREDIT:** owner=@kaicenat | basis=burned-in handle | confidence=likely').confidence, 'likely')
  assert.deepEqual(credit.parseCredit('CREDIT: owner=unknown | basis=nothing shown | confidence=unknown'), { owner: '', handle: '', basis: 'nothing shown', confidence: 'unknown' })
  // an owner with a bad confidence word is not trusted
  assert.equal(credit.parseCredit('CREDIT: owner=Someone | basis=x | confidence=maybe').confidence, 'unknown')
  assert.equal(credit.parseCredit('no credit line here'), null)
  assert.equal(credit.parseCredit('CREDIT: owner=not sure | basis=x | confidence=confident').owner, '')
})

test('cleanOwner keeps one safe line: no brackets, links, hashtags, "I do not know"', () => {
  assert.equal(credit.cleanOwner('【 Studio 】 https://x.com/a #tag'), 'Studio')
  assert.equal(credit.cleanOwner('Unknown'), '')
  assert.equal(credit.cleanOwner('the original creator'), '')
  assert.equal(credit.cleanOwner('  "Netflix (2019)"  '), 'Netflix (2019)')
  assert.ok(credit.cleanOwner('x'.repeat(300)).length <= 90)
})

test('splitCredit takes the owner section out of the breakdown', () => {
  const raw = '1. ONE-LINE SUMMARY\nA crash.\n\n15. VIDEO OWNER AND CREDIT\nlooked at the corner\nCREDIT: owner=Garage Clips | basis=watermark | confidence=confident\n'
  const { text, credit: found } = credit.splitCredit(raw)
  assert.equal(found.owner, 'Garage Clips')
  assert.doesNotMatch(text, /CREDIT|VIDEO OWNER|Garage Clips/)
  assert.match(text, /A crash/)
})

test('creditParagraph: bracket + DM line for a known owner, a safe line when unknown', () => {
  assert.match(credit.creditParagraph(KNOWN), /^【 VIDEO CREDIT: Garage Clips 】 If you are the owner .* DM me/)
  const none = credit.creditParagraph(UNKNOWN)
  assert.match(none, /^【 VIDEO CREDIT: all rights belong to the original creator 】 Owner, DM me for credit or removal/)
  assert.doesNotMatch(none, /unknown/i)
})

test('assembleCaption: credit after paragraph 1, then the rest, rights line, emoji; idempotent; hashtags gone', () => {
  const text = credit.assembleCaption({ paragraphs: ['One.', 'Two.', 'Three.', '🔥'], credit: KNOWN })
  const parts = text.split('\n\n')
  assert.equal(parts[0], 'One.')
  assert.match(parts[1], /^【 VIDEO CREDIT: Garage Clips 】/)
  assert.deepEqual(parts.slice(2), ['Two.', 'Three.', credit.RIGHTS_LINE, '🔥'])
  assert.equal(credit.assembleCaption({ paragraphs: text, credit: KNOWN }), text)
  assert.equal(credit.stripHashtags('good #tag line\n\n#a #b'), 'good line')
  assert.doesNotMatch(credit.assembleCaption({ paragraphs: ['One #x.', '#clips #fyp', 'Two.'], credit: UNKNOWN }), /#/)
  assert.equal(credit.assembleCaption({ paragraphs: ['A.'], credit: KNOWN, defaultEmoji: '' }).split('\n\n').pop(), credit.RIGHTS_LINE)
})

test('the caption prompt is the owner\'s shape and no longer forbids credit', () => {
  const prompt = system.buildCaptionPrompt({ blueprint: system.buildBlueprint(), breakdown: '1. ONE-LINE SUMMARY\nA crash.', said: '', avoid: [], customRequirements: '', retryNote: '' })
  assert.match(prompt, /OPENING/i)
  assert.match(prompt, /emoji/i)
  assert.match(prompt, /no hashtags/i)
  assert.doesNotMatch(prompt, /No credit/)
  const a = system.buildBlueprint(), b = system.buildBlueprint()
  assert.deepEqual([a.id, a.bodyCount], [b.id, b.bodyCount])        // one fixed structure, not random
})

test('generateCaption: credit after paragraph 1, rights, one emoji, no hashtags', async () => {
  let prompts = 0
  const result = await system.generateCaption({ breakdown: '1. ONE-LINE SUMMARY\nA street race ends in a crash.', userId: 'u1', credit: KNOWN, callModel: async () => { prompts += 1; return `${REPLY}\n\n#gta #crash` } })
  const parts = result.text.split('\n\n')
  assert.match(parts[1], /^【 VIDEO CREDIT: Garage Clips 】/)
  assert.equal(parts[parts.length - 2], credit.RIGHTS_LINE)
  assert.match(parts[parts.length - 1], /^\p{Extended_Pictographic}$/u)
  assert.doesNotMatch(result.text, /#/)
  assert.equal(result.meta.credit_owner, 'Garage Clips')
  const unknown = await system.generateCaption({ breakdown: '1. ONE-LINE SUMMARY\nA street race ends in a crash.', userId: 'u2', credit: UNKNOWN, callModel: async () => REPLY })
  assert.match(unknown.text, /all rights belong to the original creator/)
  assert.equal(unknown.meta.credit_confidence, 'unknown')
})

test('the caption never writes its own credit twice', async () => {
  const reply = REPLY.replace('Some corners just win.', 'Some corners just win.\n\nCredit to the original creator, no copyright intended.')
  const result = await system.generateCaption({ breakdown: '1. ONE-LINE SUMMARY\nA street race ends in a crash.', userId: 'u3', credit: KNOWN, callModel: async () => reply })
  assert.equal((result.text.match(/VIDEO CREDIT/g) || []).length, 1)
  assert.equal((result.text.match(/All rights belong/g) || []).length, 1)
})

test('the analysis asks for the owner (section 15) and the text-on-screen prompts do not mention credit', () => {
  assert.match(VIDEO_ANALYSIS_PROMPT, /VIDEO OWNER AND CREDIT/)
  assert.match(VIDEO_ANALYSIS_PROMPT, /CREDIT: owner=/)
  assert.match(credit.buildCreditPrompt(), /Never work out who someone is from how they look/)
  const overlay = require('../overlay_prompt')
  for (const key of ['DEFAULT_OVERLAY_PROMPT', 'OVERLAY_PROMPT']) if (overlay[key]) assert.doesNotMatch(overlay[key], /VIDEO CREDIT|rights belong/)
})

test('Long-to-Short: clipTexts adds the credit, drops hashtags, falls back to the channel as "likely"', () => {
  const engineClip = { hook: 'wait', title: 'T', caption: 'First line.\n\nSecond paragraph #gta', hashtags: ['gta'], credit: { owner: 'Studio X', basis: 'end card', confidence: 'confident' } }
  const t = map.clipTexts(engineClip, { uploader: 'Some Channel' })
  assert.equal(t.credit.owner, 'Studio X')
  assert.match(t.caption, /^First line\.\n\n【 VIDEO CREDIT: Studio X 】/)
  assert.doesNotMatch(t.caption, /#/)
  assert.match(t.caption, /No copyright infringement intended\.\n\n🔥$/)
  const fallback = map.clipTexts({ hook: 'h', title: 't', caption: 'Only line.', credit: { owner: '', confidence: 'unknown' } }, { uploader: 'Some Channel' })
  assert.deepEqual([fallback.credit.owner, fallback.credit.confidence], ['Some Channel', 'likely'])
  const none = map.clipTexts({ hook: 'h', title: 't', caption: 'Only line.' }, null)
  assert.equal(none.credit.confidence, 'unknown')
  assert.match(none.caption, /all rights belong to the original creator/)
  assert.doesNotMatch(map.clipTexts(engineClip, null, { customCaption: true }).caption.split('\n\n').pop(), /🔥/)   // a clipper's own caption prompt: no default emoji
})

// ── Shuffle caption, against a fake Gemini ────────────────────────────────────────────────────
function fakeGemini(answerFor) {
  const original = https.request
  const calls = []
  https.request = (options, callback) => {
    const req = new EventEmitter()
    let body = ''
    req.write = chunk => { body += chunk }
    req.setTimeout = () => req
    req.destroy = () => {}
    req.end = chunk => {
      if (chunk) body += chunk
      const payload = JSON.parse(body)
      const prompt = payload.contents[0].parts.at(-1).text
      const model = /models\/([^:]+):/.exec(options.path)[1]
      calls.push({ model, prompt })
      const res = new EventEmitter()
      res.statusCode = 200
      res.headers = {}
      callback(res)
      res.emit('data', JSON.stringify({ candidates: [{ content: { parts: [{ text: answerFor(prompt, model) }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } }))
      res.emit('end')
    }
    return req
  }
  return { calls, restore: () => { https.request = original } }
}

test('Shuffle caption keeps the clip\'s credit and has no hashtags', async () => {
  process.env.GEMINI_API_KEY = 'test-key'
  const fake = fakeGemini(prompt => (/write two lines/.test(prompt) ? 'Line one #gta\nLine two' : `${REPLY}\n\n#gta`))
  try {
    const clip = { analysis_breakdown: '1. ONE-LINE SUMMARY\nA street race ends in a crash.', credit: KNOWN, clip_caption: 'old' }
    const result = await ai.shuffleClipCaption({ clip, userId: 'u9' })
    assert.match(result.text, /【 VIDEO CREDIT: Garage Clips 】/)
    assert.doesNotMatch(result.text, /#/)
    // a saved Profile caption prompt is still the prompt, but gets the credit and loses hashtags
    const custom = await ai.shuffleClipCaption({ clip, userId: 'u9', customCaptionPrompt: 'write two lines' })
    assert.match(custom.text, /^Line one\nLine two\n\n【|^Line one Line two\n\n【|^Line one\n\n【/)
    assert.doesNotMatch(custom.text, /#/)
    assert.match(custom.text, /No copyright infringement intended\.$/)
  } finally {
    fake.restore()
    delete process.env.GEMINI_API_KEY
  }
})

test('the stronger model is asked for the owner only when the first look finds none', async () => {
  process.env.GEMINI_API_KEY = 'test-key'
  const frames = [{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }]
  const analysis = owner => `1. ONE-LINE SUMMARY\nA street race ends in a crash.\n\n15. VIDEO OWNER AND CREDIT\nCREDIT: owner=${owner} | basis=end card | confidence=${owner === 'unknown' ? 'unknown' : 'confident'}`
  const run = async (firstLook, strongModel) => {
    if (strongModel) process.env.GEMINI_CREDIT_MODEL = strongModel
    else delete process.env.GEMINI_CREDIT_MODEL
    const fake = fakeGemini((prompt, model) => {
      if (model === 'strong-model') return 'CREDIT: owner=Studio Strong | basis=title card | confidence=confident'
      if (/who made or owns ONE video/.test(prompt)) return `CREDIT: owner=${firstLook} | basis=end card | confidence=${firstLook === 'unknown' ? 'unknown' : 'confident'}`
      if (/VIDEO OWNER AND CREDIT/.test(prompt) && !/Write the caption/i.test(prompt)) return analysis(firstLook)
      return REPLY
    })
    try {
      const result = await ai.generateOverlaysAndCaptionGemini('speech here', frames, { skipOverlays: true, userId: `s-${firstLook}-${Boolean(strongModel)}` })
      return { result, calls: fake.calls }
    } finally {
      fake.restore()
    }
  }
  try {
    const found = await run('Garage Clips', 'strong-model')
    assert.match(found.result.caption, /VIDEO CREDIT: Garage Clips/)
    assert.equal(found.calls.filter(c => c.model === 'strong-model').length, 0)          // first look found it: no second look
    const unknown = await run('unknown', 'strong-model')
    assert.match(unknown.result.caption, /VIDEO CREDIT: Studio Strong/)
    assert.equal(unknown.calls.filter(c => c.model === 'strong-model').length, 1)
    assert.equal(unknown.result.credit.owner, 'Studio Strong')
    const noStrong = await run('unknown', '')
    assert.match(noStrong.result.caption, /all rights belong to the original creator/)
    assert.equal(noStrong.calls.filter(c => c.model === 'strong-model').length, 0)
  } finally {
    delete process.env.GEMINI_API_KEY
    delete process.env.GEMINI_CREDIT_MODEL
  }
})


// ── R167: the credit is always paragraph 2, and carries the owner's Instagram handle when one is known ──
test('cleanHandle accepts a real handle and rejects sentences and "unknown"', () => {
  assert.equal(credit.cleanHandle('@garage.clips'), '@garage.clips')
  assert.equal(credit.cleanHandle('garageclips'), '@garageclips')
  assert.equal(credit.cleanHandle('https://www.instagram.com/garageclips/?hl=en'), '@garageclips')
  assert.equal(credit.cleanHandle('unknown'), '')
  assert.equal(credit.cleanHandle('I could not find it'), '')
  assert.equal(credit.cleanHandle('@a'), '')
  assert.equal(credit.cleanHandle('bad..name'), '')
})

test('the credit bracket shows the Instagram handle when there is one, and parseCredit reads it', () => {
  const parsed = credit.parseCredit('CREDIT: owner=Garage Clips | handle=@garageclips | basis=watermark | confidence=confident')
  assert.equal(parsed.handle, '@garageclips')
  assert.match(credit.creditParagraph(parsed), /^【 VIDEO CREDIT: Garage Clips \(Instagram @garageclips\) 】/)
  assert.doesNotMatch(credit.creditParagraph(credit.parseCredit('CREDIT: owner=Garage Clips | handle=unknown | basis=x | confidence=confident')), /Instagram/)
  // an unknown owner never prints a handle
  assert.doesNotMatch(credit.creditParagraph({ owner: '', handle: '@x_y', confidence: 'unknown' }), /Instagram/)
})

test('the credit is the SECOND paragraph even when the AI separates paragraphs with single line breaks', () => {
  const text = credit.assembleCaption({ paragraphs: 'Opening line.\nContext line.\nDepth line.\n🔥', credit: KNOWN })
  const parts = text.split('\n\n')
  assert.equal(parts[0], 'Opening line.')
  assert.match(parts[1], /^【 VIDEO CREDIT/)
  assert.equal(parts[2], 'Context line.')
  const parsed = system.parseCaptionReply('The wall came out of nowhere.\nA street race goes sideways in the last corner.\nThe silence before the crash is why people rewatch it.\nIt feels like watching strangers gasp together.\nSome corners just win.\n🔥')
  assert.equal(parsed.paragraphs.length, 5)
  const clipped = map.clipTexts({ hook: 'h', title: 't', caption: 'Opening line.\nSecond line.\nThird line.', credit: KNOWN }, null)
  assert.match(clipped.caption.split('\n\n')[1], /^【 VIDEO CREDIT/)
})

test('Long-to-Short keeps the handle the engine saw, or one looked up afterwards', () => {
  const seen = map.clipTexts({ hook: 'h', title: 't', caption: 'One.\n\nTwo.', credit: { owner: 'Studio X', handle: '@studiox', basis: 'watermark', confidence: 'confident' } }, null)
  assert.match(seen.caption, /Studio X \(Instagram @studiox\)/)
  const later = map.clipTexts({ hook: 'h', title: 't', caption: 'One.\n\nTwo.', credit: { owner: 'Studio X', confidence: 'confident' } }, null, { handle: 'studio_x' })
  assert.match(later.caption, /Studio X \(Instagram @studio_x\)/)
  // no owner: a looked-up handle is not attached to "all rights belong to the original creator"
  assert.doesNotMatch(map.clipTexts({ hook: 'h', title: 't', caption: 'One.' }, null, { handle: 'x_y' }).caption, /Instagram/)
})

test('findInstagramHandle searches once, accepts only a confident answer, and remembers it', async () => {
  process.env.GEMINI_API_KEY = 'test-key'
  const fake = fakeGemini(prompt => (/Find the official Instagram account/.test(prompt) ? 'HANDLE: @garageclips | confidence=confident' : 'x'))
  try {
    assert.equal(await ai.findInstagramHandle('Garage Clips Co'), '@garageclips')
    assert.equal(await ai.findInstagramHandle('Garage Clips Co'), '@garageclips')
    assert.equal(fake.calls.length, 1)                                     // remembered
  } finally { fake.restore() }
  const fake2 = fakeGemini(() => 'HANDLE: @maybe_fan_page | confidence=unknown')
  try {
    assert.equal(await ai.findInstagramHandle('Some Other Studio'), '')
    assert.equal(await ai.findInstagramHandle('Third Studio'), '')
  } finally { fake2.restore(); delete process.env.GEMINI_API_KEY }
  assert.equal(await ai.findInstagramHandle('Anyone'), '')                // no key: no call, no handle
})
