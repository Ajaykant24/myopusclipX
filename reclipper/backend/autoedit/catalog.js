// The Auto-Edit asset catalogs (assets/ + catalog.*.json, built by tools/build_catalog.py) and the pickers the rule engine uses.
const fs = require('fs')
const path = require('path')

const ROOT = __dirname
let cache = null

function load() {
  if (cache) return cache
  const read = name => {
    try { return JSON.parse(fs.readFileSync(path.join(ROOT, `catalog.${name}.json`), 'utf8')) } catch { return [] }
  }
  const sfx = read('sfx')
  const music = read('music')
  const stickers = read('stickers')
  const byId = list => new Map(list.map(item => [item.id, item]))
  cache = { sfx, music, stickers, sfxById: byId(sfx), musicById: byId(music), stickerById: byId(stickers) }
  return cache
}

const assetPath = file => path.join(ROOT, 'assets', file)

// Small seeded generator so a clip always gets the same edit until "Regenerate" changes the seed.
function seeded(seed) {
  let a = (Number(seed) || 1) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashSeed(text) {
  let h = 2166136261
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}

// A sound of this type (e.g. "impact_heavy"), not the one used last time. The owner's own sounds join the pool for the types they were
// tagged as (auto-tagged, so only about a third of the time).
function pickSfx(type, { rand = Math.random, avoid = [] } = {}) {
  const { sfx } = load()
  let pool = sfx.filter(item => item.type === type)
  const owner = sfx.filter(item => item.id.startsWith('owner_') && item.tags.includes(type.split('_')[0]) && item.duration >= 0.12)
  if (owner.length && rand() < 0.3) pool = owner
  if (!pool.length) pool = sfx.filter(item => item.tags.includes(type))
  const fresh = pool.filter(item => !avoid.includes(item.id))
  const list = fresh.length ? fresh : pool
  return list.length ? list[Math.floor(rand() * list.length)] : null
}

const MUSIC_BY_PRESET = { funny: ['sneaky', 'funny'], hype: ['hype'], story: ['mystery', 'tense', 'story'], clean: ['wholesome', 'clean'] }

// A track whose mood list contains the wanted mood, closest in energy.
function pickMusic(mood, energy = 3, { rand = Math.random, avoid = [] } = {}) {
  const { music } = load()
  const wanted = String(mood || 'clean').toLowerCase()
  let pool = music.filter(item => (item.moods || [item.mood]).includes(wanted))
  if (!pool.length) pool = music.filter(item => item.energy <= 2)
  const fresh = pool.filter(item => !avoid.includes(item.id))
  const list = (fresh.length ? fresh : pool).slice().sort((a, b) => Math.abs(a.energy - energy) - Math.abs(b.energy - energy))
  const best = list.filter(item => Math.abs(item.energy - energy) === Math.abs(list[0].energy - energy))
  return best.length ? best[Math.floor(rand() * best.length)] : null
}

// A sticker for an emotion word (laughing, skull, shocked, fire ...). Prefers the 3D / animated packs when they were downloaded.
function pickSticker(emotion, { rand = Math.random, avoid = [] } = {}) {
  const { stickers } = load()
  const wanted = String(emotion || '').toLowerCase()
  const pool = stickers.filter(item => item.tags.includes(wanted))
  const rank = item => (item.kind === 'emoji3d' ? 0 : item.kind === 'animated' ? 1 : item.kind === 'emoji' ? 2 : 3)
  const best = pool.length ? Math.min(...pool.map(rank)) : 0
  const top = pool.filter(item => rank(item) === best && !avoid.includes(item.id))
  const list = top.length ? top : pool
  return list.length ? list[Math.floor(rand() * list.length)] : null
}

module.exports = { load, assetPath, seeded, hashSeed, pickSfx, pickMusic, pickSticker, MUSIC_BY_PRESET }
