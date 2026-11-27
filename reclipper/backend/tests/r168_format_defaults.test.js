// R168: default settings for each format (Profile): validation, precedence, what a new clip starts with.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'r168-'))
require('../main')
const fd = require('../format_defaults')
const { initialEditorPayload } = require('../repurpose_v2_router')

const userWith = defaults => ({ id: 'u', settings: { rc_format_defaults: typeof defaults === 'string' ? defaults : JSON.stringify(defaults) } })

test('every field is validated; a bad or hand-edited value never reaches a clip', () => {
  const clean = fd.parseFormatDefaults(userWith({
    meme: { text: { font: 'comic', size: 99, style: 'neon', align: 'middle', color: 'red' }, bg: { type: 'sparkle' }, canvas: '1:1', layout: 'circle', zoom: 4 },
    twitch: { layout: 'rounded', canvas: '16:9', text: { size: 'abc' } },
    speaker: { zoom: 9 }, split2: { zoom: 0.2 },
  }))
  assert.deepEqual(clean.meme, { text: { size: 30 } })                           // size clamped, nothing else valid; Meme has no canvas / layout / zoom
  assert.deepEqual(clean.twitch, { canvas: '16:9', layout: 'rounded' })
  assert.deepEqual([clean.speaker.zoom, clean.split2.zoom], [3, 1.5])           // clamped to each format's range
  assert.deepEqual(fd.parseFormatDefaults({ settings: { rc_format_defaults: 'not json' } }).meme, {})
  assert.deepEqual(fd.parseFormatDefaults(null).reddit, {})
  assert.equal(JSON.stringify(fd.sanitizeFormatDefaults({ meme: { subtitles: { template: '../../x', mode: 'words' } } }).meme), '{}')
})

test('each format keeps its own defaults; Auto means Speaker and Blur means reddit', () => {
  const user = userWith({
    meme: { text: { font: 'quicksand', size: 20, style: 'box', align: 'left', color: '#112233' }, bg: { type: 'white' } },
    reddit: { text: { font: 'sansation', size: 12 }, bg: { type: 'custom', color: '#222222' } },
    speaker: { text: { align: 'right' }, zoom: 2, canvas: '4:5' },
  })
  const meme = fd.applyFormatDefaults({}, user, 'meme')
  assert.deepEqual([meme.fontKey, meme.fontSize, meme.fontSizeSet, meme.textStyle, meme.textAlign, meme.textColor, meme.textColorSet, meme.bgType], ['quicksand', 20, true, 'box', 'left', '#112233', true, 'white'])
  const blur = fd.applyFormatDefaults({}, user, 'blur')
  assert.deepEqual([blur.fontKey, blur.fontSize, blur.bgType, blur.bgCustomColor, blur.textStyle], ['sansation', 12, 'custom', '#222222', undefined])
  const speaker = fd.applyFormatDefaults({}, user, 'auto')
  assert.deepEqual([speaker.textAlign, speaker.speaker.zoom, speaker.canvas, speaker.fontKey], ['right', 2, '4:5', undefined])
  assert.deepEqual(fd.applyFormatDefaults({}, user, 'twitch'), {})                 // nothing saved for Twitch: nothing added
  assert.deepEqual(fd.applyFormatDefaults({}, userWith({ twitch: { layout: 'circle' } }), 'twitch'), { twitch: { variant: 'circle' } })
  assert.deepEqual(fd.applyFormatDefaults({}, userWith({ twitch: { layout: 'stack' } }), 'twitch'), { twitch: {} })
  assert.equal(fd.applyFormatDefaults({}, userWith({ split2: { zoom: 2.5 } }), 'split2').split2.zoom, 2.5)
})

test('what the upload chose beats the format default', () => {
  const user = userWith({ meme: { text: { font: 'quicksand', size: 20, style: 'box' }, subtitles: { template: 'classic-yellow' } } })
  const payload = fd.applyFormatDefaults({ fontKey: 'sfpro' }, user, 'meme', new Set(['font', 'size']))
  assert.equal(payload.fontKey, 'sfpro')
  assert.equal(payload.fontSize, undefined)
  assert.equal(payload.textStyle, 'box')
  assert.deepEqual(payload.captionKit, { template: 'classic-yellow' })
})

test('initialEditorPayload: a new Reclipper clip starts from its format; old accounts are unchanged', () => {
  const plain = { id: 'u', settings: {} }
  const before = initialEditorPayload(plain, { format: 'meme' })
  assert.equal(before.fontKey, undefined)
  assert.equal(before.fontSizeSet, undefined)
  assert.deepEqual(before.captionKit, { template: 'karaoke-pop' })
  const user = userWith({ meme: { text: { font: 'sansation', size: 22 }, subtitles: { template: 'classic-yellow' } }, reddit: { text: { size: 11, style: 'plain' }, bg: { type: 'black' } } })
  const meme = initialEditorPayload(user, { format: 'meme' })
  assert.deepEqual([meme.fontKey, meme.fontSize, meme.captionKit.template], ['sansation', 22, 'classic-yellow'])
  // the Create page sends its own text choices: they win over the format's, the rest still comes from the format
  const blur = initialEditorPayload(user, { format: 'reddit', reddit_text_size: '15', font_key: 'quicksand', background_type: 'blur' })
  assert.deepEqual([blur.fontSize, blur.fontKey, blur.textStyle, blur.bgType], [15, undefined, 'plain', 'blur'])   // the font the Create page sent goes in through font_key, not through the starting payload
  // a different format never sees the Meme card
  assert.equal(initialEditorPayload(user, { format: 'speaker' }).fontKey, undefined)
  // the older global Reddit defaults still apply where the format has none
  const legacy = { id: 'u', settings: { rc_reddit_defaults: JSON.stringify({ textStyle: 'box', textSize: 13 }) } }
  const old = initialEditorPayload(legacy, { format: 'reddit' })
  assert.deepEqual([old.textStyle, old.fontSize], ['box', 13])
})

test('R170: a Reclipper Twitch clip starts Box, centred, 22, with its layout and no logo', () => {
  const user = { id: 'u', settings: { rc_default_logo: 'data:image/png;base64,AAAA' } }
  const stack = initialEditorPayload(user, { format: 'twitch', canvas: '9:16' })
  assert.deepEqual([stack.format, stack.textStyle, stack.textAlign, stack.fontSize, stack.fontSizeSet, stack.logo, stack.aiBottomText], ['twitch', 'box', 'center', 22, true, undefined, false])
  assert.deepEqual(stack.twitch, {})
  assert.equal(initialEditorPayload(user, { format: 'twitch', canvas: '16:9' }).twitch.variant, 'side')           // a wide frame puts the camera beside the gameplay
  assert.equal(initialEditorPayload(user, { format: 'twitch', twitch_layout: 'circle' }).twitch.variant, 'circle')
  // what the upload chose wins; the account's Twitch card fills the rest
  const own = initialEditorPayload({ id: 'u', settings: { rc_format_defaults: JSON.stringify({ twitch: { text: { size: 18, style: 'plain' }, layout: 'rounded' } }) } }, { format: 'twitch', reddit_text_size: '25' })
  assert.deepEqual([own.fontSize, own.textStyle, own.twitch.variant], [25, 'plain', 'rounded'])
})
