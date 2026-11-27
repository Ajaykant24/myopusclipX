// R169: Auto-Edit (sound effects on the right words, music, zooms) is OFF; only AUTOEDIT_ENABLED=1 on the server brings it back.
const test = require('node:test')
const assert = require('node:assert/strict')
const autoedit = require('../autoedit')

test('Auto-Edit is off unless the server explicitly sets AUTOEDIT_ENABLED=1', () => {
  const saved = process.env.AUTOEDIT_ENABLED
  try {
    delete process.env.AUTOEDIT_ENABLED
    assert.equal(autoedit.isEnabled(), false)
    process.env.AUTOEDIT_ENABLED = '0'
    assert.equal(autoedit.isEnabled(), false)
    process.env.AUTOEDIT_ENABLED = '1'
    assert.equal(autoedit.isEnabled(), true)
  } finally {
    if (saved === undefined) delete process.env.AUTOEDIT_ENABLED
    else process.env.AUTOEDIT_ENABLED = saved
  }
})

test('a new account starts with sound effects / Auto-Edit on, and can switch it off', () => {
  assert.equal(autoedit.settingsFromUser({ settings: {} }).enabled, true)
  assert.equal(autoedit.settingsFromUser({ settings: { rc_autoedit_enabled: '0' } }).enabled, false)
  assert.equal(autoedit.settingsFromUser({ settings: {} }).music, true)
})
