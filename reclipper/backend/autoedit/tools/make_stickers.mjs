// Draws our own reaction stickers with Chromium's canvas (Playwright):
//  - "3D" reaction text: heavy free font (Anton / Archivo Black, SIL OFL), 8 stacked offset layers for depth, gradient face, white stroke, soft shadow, 1024 px
//  - colour emoji with volume lighting (a light-to-dark gradient inside the glyph) and a baked drop shadow, 512 px
// Run: node make_stickers.mjs   (needs the frontend's playwright; outputs ../assets/stickers/*.png and ../catalog.stickers.generated.json)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.resolve(here, '../../../frontend/package.json'))
const { chromium } = require('playwright')
const OUT = path.resolve(here, '../assets/stickers')
const FONTS = path.resolve(here, '../../caption-kit/fonts')
fs.mkdirSync(OUT, { recursive: true })

const TEXTS = [
  // id, text, face gradient [top, bottom], font
  ['bruh', 'BRUH', ['#fff176', '#ff9800'], 'Anton'], ['wait_what', 'WAIT WHAT', ['#ffffff', '#b3e5fc'], 'ArchivoBlack'],
  ['no_way', 'NO WAY', ['#ff8a80', '#d50000'], 'Anton'], ['w', 'W', ['#b9f6ca', '#00c853'], 'ArchivoBlack'],
  ['l', 'L', ['#ff8a80', '#c62828'], 'ArchivoBlack'], ['rip', 'RIP', ['#e0e0e0', '#757575'], 'Anton'],
  ['sheesh', 'SHEESH', ['#80d8ff', '#2962ff'], 'Anton'], ['caught_4k', 'CAUGHT 4K', ['#ffd180', '#e65100'], 'ArchivoBlack'],
  ['omg', 'OMG', ['#f8bbd0', '#e91e63'], 'Anton'], ['lol', 'LOL', ['#fff59d', '#fbc02d'], 'ArchivoBlack'],
  ['cooked', 'COOKED', ['#ffab91', '#bf360c'], 'Anton'], ['based', 'BASED', ['#b2ff59', '#2e7d32'], 'ArchivoBlack'],
  ['cap', 'CAP', ['#ce93d8', '#6a1b9a'], 'Anton'], ['nah', 'NAH', ['#90caf9', '#1565c0'], 'Anton'],
  ['real', 'FR', ['#fff176', '#f57f17'], 'ArchivoBlack'], ['dead', 'DEAD', ['#cfd8dc', '#455a64'], 'Anton'],
]

// id, glyph, emotion tags
const EMOJI = [
  ['laughing', '😂', ['laughing', 'funny']], ['rofl', '🤣', ['laughing', 'funny']], ['skull', '💀', ['skull', 'dead', 'funny']], ['shocked', '😱', ['shocked', 'scream']],
  ['fire', '🔥', ['fire', 'hype']], ['eyes', '👀', ['eyes', 'tea']], ['clown', '🤡', ['clown', 'fail']], ['cold_face', '🥶', ['cold-face', 'cringe']],
  ['mind_blown', '🤯', ['mind-blown', 'shocked']], ['sweat', '😅', ['sweat', 'nervous']], ['money', '🤑', ['money']], ['hundred', '💯', ['100', 'hype']],
  ['cap_emoji', '🧢', ['cap', 'lie']], ['crying', '😭', ['crying', 'sad']], ['pleading', '🥺', ['pleading']], ['rage', '😤', ['rage', 'angry']],
  ['flushed', '😳', ['shocked', 'awkward']], ['salute', '🫡', ['respect']], ['grimace', '😬', ['cringe', 'awkward']], ['hot', '🥵', ['hot', 'flex']],
  ['thinking', '🤔', ['thinking']], ['clap', '👏', ['clap', 'win']], ['trophy', '🏆', ['win']], ['warning', '⚠️', ['warning', 'tension']],
  ['cross', '❌', ['fail', 'no']], ['check', '✅', ['win', 'yes']], ['money_wings', '💸', ['money']], ['target', '🎯', ['win', 'precise']],
  ['sunglasses', '😎', ['flex', 'cool']], ['woozy', '🥴', ['drunk', 'fail']], ['melting', '🫠', ['cringe']], ['open_mouth', '😮', ['shocked']],
  ['muscle', '💪', ['flex']], ['crown', '👑', ['win', 'flex']], ['boom', '💥', ['impact', 'hype']], ['star_eyes', '🤩', ['wow']],
  ['angry', '😡', ['rage']], ['sob', '😢', ['sad']], ['party', '🥳', ['win']], ['zany', '🤪', ['funny']],
  ['nerd', '🤓', ['nerd']], ['vomit', '🤮', ['cringe']], ['ghost', '👻', ['spooky']], ['alien', '👽', ['weird']],
  ['sleep', '😴', ['bored']], ['pray', '🙏', ['please', 'respect']], ['thumbs_down', '👎', ['fail', 'no']], ['thumbs_up', '👍', ['win', 'yes']],
]

const b64 = f => fs.readFileSync(path.join(FONTS, f)).toString('base64')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium' })
const page = await browser.newPage({ viewport: { width: 1100, height: 1100 } })
await page.setContent(`<style>
@font-face{font-family:Anton;src:url(data:font/ttf;base64,${b64('Anton-Regular.ttf')})}
@font-face{font-family:ArchivoBlack;src:url(data:font/ttf;base64,${b64('ArchivoBlack-Regular.ttf')})}
</style><canvas id=c width=1024 height=1024></canvas><span style="font-family:Anton">a</span><span style="font-family:ArchivoBlack">a</span>`)
await page.evaluate(async () => { await document.fonts.load('100px Anton'); await document.fonts.load('100px ArchivoBlack') })

const CROP = `(c) => {
  const ctx = c.getContext('2d'); const { width: W, height: H } = c; const d = ctx.getImageData(0, 0, W, H).data
  let x0 = W, y0 = H, x1 = 0, y1 = 0
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  const pad = 12; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad)
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height)
  return { url: o.toDataURL('image/png'), w: o.width, h: o.height }
}`
const textSticker = async ([id, text, [top, bottom], font]) => page.evaluate(async ([text, top, bottom, font, CROP]) => {
  const c = document.getElementById('c'); const ctx = c.getContext('2d'); c.width = 1024; c.height = 1024
  ctx.clearRect(0, 0, 1024, 1024)
  let size = 420
  const fit = () => { ctx.font = `${size}px ${font}`; return ctx.measureText(text).width }
  while (fit() > 860 && size > 60) size -= 8
  ctx.font = `${size}px ${font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  const cx = 512, cy = 500, depth = 9, step = Math.max(2.2, size / 55)
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.38)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 18
  // extrusion: stacked offset copies from the back to the front, darker towards the back
  for (let i = depth; i >= 1; i -= 1) {
    ctx.fillStyle = i === depth ? '#1b1b1b' : `hsl(${i * 4}, 20%, ${12 + (depth - i) * 1.5}%)`
    ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = size / 14
    ctx.strokeText(text, cx + i * step * 0.7, cy + i * step); ctx.fillText(text, cx + i * step * 0.7, cy + i * step)
    ctx.shadowColor = 'transparent'
  }
  ctx.restore()
  const g = ctx.createLinearGradient(0, cy - size / 2, 0, cy + size / 2); g.addColorStop(0, top); g.addColorStop(1, bottom)
  ctx.lineWidth = size / 11; ctx.strokeStyle = '#ffffff'; ctx.strokeText(text, cx, cy)
  ctx.fillStyle = g; ctx.fillText(text, cx, cy)
  ctx.lineWidth = size / 40; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.strokeText(text, cx, cy)
  ctx.save(); ctx.globalCompositeOperation = 'source-atop'
  const hl = ctx.createLinearGradient(0, cy - size / 2, 0, cy); hl.addColorStop(0, 'rgba(255,255,255,0.5)'); hl.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = hl; ctx.fillRect(0, cy - size / 2, 1024, size / 2); ctx.restore()
  return eval(CROP)(c)
}, [text, top, bottom, font, CROP])

const emojiSticker = async glyph => page.evaluate(async ([glyph, CROP]) => {
  const c = document.getElementById('c'); const ctx = c.getContext('2d'); c.width = 512; c.height = 512
  ctx.clearRect(0, 0, 512, 512)
  const size = 330
  ctx.font = `${size}px "Noto Color Emoji", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 14
  ctx.fillText(glyph, 256, 244); ctx.restore()
  ctx.save(); ctx.globalCompositeOperation = 'source-atop'
  const g = ctx.createRadialGradient(190, 150, 20, 256, 256, 260)   // light from the top-left -> volume
  g.addColorStop(0, 'rgba(255,255,255,0.38)'); g.addColorStop(0.45, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.28)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512); ctx.restore()
  return eval(CROP)(c)
}, [glyph, CROP])

const entries = []
const save = (id, img, extra) => {
  fs.writeFileSync(path.join(OUT, `${id}.png`), Buffer.from(img.url.split(',')[1], 'base64'))
  entries.push({ id, file: `stickers/${id}.png`, ...extra, width: img.w, height: img.h })
}
for (const t of TEXTS) {
  save(`text_${t[0]}`, await textSticker(t), { kind: 'text', tags: ['text', t[1].toLowerCase()], text: t[1],
    license: 'CC0-1.0 (artwork generated by us; the fonts used, Anton and Archivo Black, are SIL OFL 1.1)', source: 'generated: make_stickers.mjs' })
}
for (const [id, glyph, tags] of EMOJI) {
  save(`emoji_${id}`, await emojiSticker(glyph), { kind: 'emoji', tags, glyph,
    license: 'OFL-1.1 (glyphs rendered from Noto Color Emoji, lit and shadowed by us)', source: 'generated: make_stickers.mjs' })
}
fs.writeFileSync(path.resolve(OUT, '../../catalog.stickers.generated.json'), JSON.stringify(entries, null, 1))
await browser.close()
console.log(entries.length, 'stickers')
