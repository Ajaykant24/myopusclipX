// R161: the text on screen may name people when the uploader / title / typed field says so. Never from a face.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'r161-'))
const main = require('../main')
const { identityBlock, withIdentity } = require('../overlay_prompt')
const tos = require('../clipper_tos')
const { normaliseSettings, engineJobRequest } = require('../clipper_map')
const router = require('../clipper_router')

test('identityBlock lists the typed names, title, channel and description; empty when there is nothing', () => {
  assert.equal(identityBlock({}), '')
  assert.equal(identityBlock(), '')
  const block = identityBlock({ who: 'IShowSpeed and Kai Cenat', title: 'Speed meets Kai', uploader: 'Kai Cenat', description: 'Stream\nhighlights' })
  assert.match(block, /WHO AND WHAT THE UPLOADER SAYS/)
  assert.match(block, /IShowSpeed and Kai Cenat/)
  assert.match(block, /Video title: Speed meets Kai/)
  assert.match(block, /Channel: Kai Cenat/)
  assert.match(block, /Description: Stream highlights/)
  assert.match(block, /Never work out who someone is from how they look/)
})

test('identityBlock bounds the text and only passes a name-like file name', () => {
  const long = identityBlock({ who: 'x'.repeat(500), description: 'd'.repeat(5000) })
  assert.ok(long.length < 1500)
  assert.equal(identityBlock({ fileName: 'IMG_2231.mp4' }), '')
  assert.equal(identityBlock({ fileName: 'VID_20240101.mov' }), '')
  assert.match(identityBlock({ fileName: 'ishowspeed_interview.mp4' }), /File name \(a weak clue\): ishowspeed interview/)
})

test('withIdentity appends the block only when there is something to say', () => {
  assert.equal(withIdentity('PROMPT', {}), 'PROMPT')
  assert.equal(withIdentity('PROMPT', null), 'PROMPT')
  const out = withIdentity('PROMPT', { who: 'IShowSpeed' })
  assert.ok(out.startsWith('PROMPT\n\nWHO AND WHAT THE UPLOADER SAYS'))
})

test('the prompts never ask the model to know someone from their face', () => {
  const { REACTION_OVERLAY_PROMPT, VIDEO_ANALYSIS_PROMPT } = require('../overlay_prompt')
  for (const prompt of [REACTION_OVERLAY_PROMPT, VIDEO_ANALYSIS_PROMPT]) {
    assert.match(prompt, /from how they look/)
    assert.doesNotMatch(prompt, /recogni[sz]e (the )?(face|person)/i)
  }
})

test('normaliseSettings keeps a clean, bounded "who" and engineJobRequest sends it', () => {
  assert.equal(normaliseSettings({}).who, '')
  assert.equal(normaliseSettings({ who: '  IShowSpeed  ' }).who, 'IShowSpeed')
  assert.ok(normaliseSettings({ who: 'a'.repeat(900) }).who.length <= 200)
  const settings = normaliseSettings({ who: 'IShowSpeed' })
  const request = engineJobRequest({ source: 'https://x.test/v', range: null, settings })
  assert.equal(request.who, 'IShowSpeed')
})

test('jobIdentity merges the typed field with the engine\'s source info', () => {
  const job = { settings: { who: 'Kai' }, source: { kind: 'link', name: 'Link title' } }
  const id = router._test.jobIdentity(job, { result: { source: { title: 'Real title', uploader: 'Chan', description: 'About' } } })
  assert.deepEqual(id, { who: 'Kai', title: 'Real title', uploader: 'Chan', description: 'About', fileName: '' })
  const upload = router._test.jobIdentity({ settings: {}, source: { kind: 'upload', name: 'speed.mp4' } })
  assert.equal(upload.fileName, 'speed.mp4')
  assert.equal(upload.title, '')
})

test('the top-line prompt carries the identity so the lines can name the person', async () => {
  const prompts = []
  const ai = {
    hasGeminiAPI: () => true,
    async callGeminiAPIWithRetry(prompt, parts, tries, signal, config) {
      if (config?.responseMimeType === 'application/json') return '[]'
      prompts.push(prompt)
      return Array.from({ length: 10 }, (_, i) => `${i + 1}. IShowSpeed lost it option ${i} || F1`).join('\n')
    },
    async writeReactionBottom() { return { best: '', options: [] } },
    async writeMissingBottoms() { return [] },
  }
  const clip = { analysis_breakdown: 'ONE-LINE SUMMARY\nA streamer screams', hook: 'h' }
  await tos.writeTextOptions({ clip, moods: [], identity: { who: 'IShowSpeed', title: 'Speed at the zoo', uploader: 'Speed', description: '' }, ai })
  assert.ok(prompts.length)
  assert.match(prompts[0], /IShowSpeed/)
  assert.match(prompts[0], /Speed at the zoo/)
  prompts.length = 0
  await tos.writeTextOptions({ clip, moods: [], ai })
  assert.doesNotMatch(prompts[0], /WHO AND WHAT THE UPLOADER SAYS/)
})
