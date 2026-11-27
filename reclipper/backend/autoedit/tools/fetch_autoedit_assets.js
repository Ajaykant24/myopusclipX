#!/usr/bin/env node
// Downloads the free third-party packs and adds them to the Auto-Edit catalogs, with their licences.
// Run ONCE on a machine with internet (the Contabo server), from reclipper/backend:
//     node autoedit/tools/fetch_autoedit_assets.js [--kenney path/to/kenney_pack.zip ...] [--skip-noto] [--skip-fluent]
//   - Microsoft Fluent Emoji 3D (MIT)    -> assets/stickers/fluent_*.png   (git sparse checkout of microsoft/fluentui-emoji)
//   - Google Noto Animated Emoji (CC BY 4.0) -> assets/stickers/noto_*.webm (transparent VP9; needs the credit line in LICENSES.md)
//   - Kenney audio packs (CC0)           -> assets/sfx/kenney_*.flac        (you download the zips from kenney.nl and pass them with --kenney)
// Nothing here is needed for Auto-Edit to work (the built-in library is complete); these only make the library bigger.
// Each step is separate and failures are reported, not fatal. Finishes by running tools/build_catalog.py.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const args = process.argv.slice(2)
const flag = name => args.includes(name)
const kenneyZips = args.flatMap((a, i) => (a === '--kenney' ? [args[i + 1]] : [])).filter(Boolean)
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'pipe', ...opts })

// [Fluent folder name, id, glyph (for Noto), tags]
const EMOJI = [
  ['Face with tears of joy', 'laughing', '1f602', ['laughing', 'funny']], ['Rolling on the floor laughing', 'rofl', '1f923', ['laughing', 'funny']],
  ['Skull', 'skull', '1f480', ['skull', 'dead', 'funny']], ['Face screaming in fear', 'shocked', '1f631', ['shocked', 'scream']],
  ['Fire', 'fire', '1f525', ['fire', 'hype']], ['Eyes', 'eyes', '1f440', ['eyes', 'tea']], ['Clown face', 'clown', '1f921', ['clown', 'fail']],
  ['Cold face', 'cold_face', '1f976', ['cold-face', 'cringe']], ['Exploding head', 'mind_blown', '1f92f', ['mind-blown', 'shocked']],
  ['Grinning face with sweat', 'sweat', '1f605', ['sweat', 'nervous']], ['Money-mouth face', 'money', '1f911', ['money']],
  ['Hundred points', 'hundred', '1f4af', ['100', 'hype']], ['Billed cap', 'cap_emoji', '1f9e2', ['cap', 'lie']],
  ['Loudly crying face', 'crying', '1f62d', ['crying', 'sad']], ['Pleading face', 'pleading', '1f97a', ['pleading']],
  ['Face with steam from nose', 'rage', '1f624', ['rage', 'angry']], ['Flushed face', 'flushed', '1f633', ['shocked', 'awkward']],
  ['Saluting face', 'salute', '1fae1', ['respect']], ['Grimacing face', 'grimace', '1f62c', ['cringe', 'awkward']], ['Hot face', 'hot', '1f975', ['hot', 'flex']],
  ['Thinking face', 'thinking', '1f914', ['thinking']], ['Clapping hands', 'clap', '1f44f', ['clap', 'win']], ['Trophy', 'trophy', '1f3c6', ['win']],
  ['Warning', 'warning', '26a0', ['warning', 'tension']], ['Cross mark', 'cross', '274c', ['fail', 'no']], ['Check mark button', 'check', '2705', ['win', 'yes']],
  ['Money with wings', 'money_wings', '1f4b8', ['money']], ['Direct hit', 'target', '1f3af', ['win', 'precise']],
  ['Smiling face with sunglasses', 'sunglasses', '1f60e', ['flex', 'cool']], ['Woozy face', 'woozy', '1f974', ['drunk', 'fail']],
  ['Melting face', 'melting', '1fae0', ['cringe']], ['Face with open mouth', 'open_mouth', '1f62e', ['shocked']], ['Flexed biceps', 'muscle', '1f4aa', ['flex']],
  ['Crown', 'crown', '1f451', ['win', 'flex']], ['Collision', 'boom', '1f4a5', ['impact', 'hype']], ['Star-struck', 'star_eyes', '1f929', ['wow']],
  ['Enraged face', 'angry', '1f621', ['rage']], ['Crying face', 'sob', '1f622', ['sad']], ['Partying face', 'party', '1f973', ['win']],
  ['Zany face', 'zany', '1f92a', ['funny']], ['Nerd face', 'nerd', '1f913', ['nerd']], ['Face vomiting', 'vomit', '1f92e', ['cringe']],
  ['Ghost', 'ghost', '1f47b', ['spooky']], ['Alien', 'alien', '1f47d', ['weird']], ['Sleeping face', 'sleep', '1f634', ['bored']],
  ['Folded hands', 'pray', '1f64f', ['please', 'respect']], ['Thumbs down', 'thumbs_down', '1f44e', ['fail', 'no']], ['Thumbs up', 'thumbs_up', '1f44d', ['win', 'yes']],
]

function writeCatalog(name, entries) { fs.writeFileSync(path.join(ROOT, `catalog.${name}.fetched.json`), JSON.stringify(entries, null, 1)) }
function findDir(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    if (e.name === name) return path.join(dir, e.name)
    const deeper = findDir(path.join(dir, e.name), name)
    if (deeper) return deeper
  }
  return null
}

function fluent() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fluent-'))
  run('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/microsoft/fluentui-emoji', tmp])
  run('git', ['-C', tmp, 'sparse-checkout', 'set', ...EMOJI.map(e => `assets/${e[0]}`)])
  const entries = []
  for (const [folder, id, , tags] of EMOJI) {
    const dir = path.join(tmp, 'assets', folder)
    if (!fs.existsSync(dir)) { console.log('  missing in repo:', folder); continue }
    const d3 = findDir(dir, '3D')
    const png = d3 && fs.readdirSync(d3).find(f => f.endsWith('.png'))
    if (!png) { console.log('  no 3D png:', folder); continue }
    fs.copyFileSync(path.join(d3, png), path.join(ROOT, 'assets/stickers', `fluent_${id}.png`))
    entries.push({ id: `fluent_${id}`, file: `stickers/fluent_${id}.png`, kind: 'emoji3d', tags, license: 'MIT (Microsoft Fluent Emoji, 3D)', source: `microsoft/fluentui-emoji ${folder}`, width: 256, height: 256 })
  }
  const lic = path.join(tmp, 'LICENSE')
  if (fs.existsSync(lic)) fs.copyFileSync(lic, path.join(ROOT, 'assets/stickers/fluent-LICENSE'))
  writeCatalog('stickers', entries)
  return entries.length
}

async function noto() {
  const entries = []
  for (const [, id, hex, tags] of EMOJI) {
    try {
      const res = await fetch(`https://fonts.gstatic.com/s/e/notoemoji/latest/${hex}/512.gif`)
      if (!res.ok) continue
      const gif = path.join(os.tmpdir(), `noto_${id}.gif`)
      fs.writeFileSync(gif, Buffer.from(await res.arrayBuffer()))
      const out = path.join(ROOT, 'assets/stickers', `noto_${id}.webm`)
      run('ffmpeg', ['-v', 'error', '-y', '-i', gif, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', '30', '-an', out])
      entries.push({ id: `noto_${id}`, file: `stickers/noto_${id}.webm`, kind: 'animated', tags, license: 'CC-BY-4.0 (Google Noto Animated Emoji; credit required, see LICENSES.md)', source: `fonts.gstatic.com notoemoji ${hex}`, width: 512, height: 512 })
    } catch (e) { console.log('  noto failed:', id, e.message) }
  }
  const prev = path.join(ROOT, 'catalog.stickers.fetched.json')
  const old = fs.existsSync(prev) ? JSON.parse(fs.readFileSync(prev, 'utf8')) : []
  writeCatalog('stickers', old.concat(entries))
  return entries.length
}

function kenney(zip) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kenney-'))
  run('unzip', ['-q', zip, '-d', tmp])
  const files = []
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ogg|wav|mp3)$/i.test(e.name) && files.push(path.join(d, e.name))))
  walk(tmp)
  const entries = []
  for (const f of files) {
    const base = path.basename(f).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_')
    const id = `kenney_${base}`
    const out = path.join(ROOT, 'assets/sfx', `${id}.flac`)
    try {
      run('ffmpeg', ['-v', 'error', '-y', '-i', f, '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,loudnorm=I=-16:TP=-2:LRA=11,aformat=channel_layouts=stereo:sample_rates=48000', '-c:a', 'flac', out])
      const dur = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString().trim())
      const tags = ['kenney', ...['whoosh', 'impact', 'pop', 'click', 'ding', 'coin', 'laser', 'explosion', 'swish'].filter(k => base.includes(k))]
      entries.push({ id, file: `sfx/${id}.flac`, type: tags[1] || 'kenney', tags, anchor: tags.includes('whoosh') || tags.includes('swish') ? 'end' : 'peak', duration: Math.round(dur * 1000) / 1000, lufs: -16, peak_db: -2, onset_offset_ms: 0, license: 'CC0-1.0 (Kenney.nl)', source: `kenney pack ${path.basename(zip)}` })
    } catch (e) { console.log('  kenney skip', base, e.message.slice(0, 80)) }
  }
  const prev = path.join(ROOT, 'catalog.sfx.fetched.json')
  const old = fs.existsSync(prev) ? JSON.parse(fs.readFileSync(prev, 'utf8')) : []
  writeCatalog('sfx', old.concat(entries))
  return entries.length
}

;(async () => {
  if (!flag('--skip-fluent')) { try { console.log('Fluent 3D emoji:', fluent()) } catch (e) { console.log('Fluent step failed:', e.message.slice(0, 200)) } }
  if (!flag('--skip-noto')) { try { console.log('Noto animated emoji:', await noto()) } catch (e) { console.log('Noto step failed:', e.message.slice(0, 200)) } }
  for (const z of kenneyZips) { try { console.log('Kenney', z, kenney(z)) } catch (e) { console.log('Kenney step failed:', e.message.slice(0, 200)) } }
  try { run('python3', [path.join(__dirname, 'build_catalog.py')], { stdio: 'inherit' }) } catch (e) { console.log('build_catalog failed: fix the message above and run it again') }
})()
