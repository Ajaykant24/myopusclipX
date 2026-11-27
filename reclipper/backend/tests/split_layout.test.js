const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const split = require('../split_layout')

test('sanitize clamps boxes and keeps swap', () => {
  assert.deepEqual(split.sanitize(null), { a: null, b: null, swap: false })
  const s = split.sanitize({ a: [0.9, 0.9, 0.5, 5], b: ['x'], swap: true })
  assert.deepEqual(s, { a: [0.5, 0, 0.5, 1], b: null, swap: true })
})

test('geometry: even sizes inside the frame, panels add up to 1920, swap exchanges the panels', () => {
  for (const [w, h] of [[1920, 1080], [1280, 720], [854, 480], [1080, 1920]]) {
    const g = split.geometry({ a: [0.05, 0.2, 0.4, 0.4], b: [0.55, 0.2, 0.4, 0.4] }, w, h)
    assert.equal(g.topH + g.botH, 1920)
    for (const r of [g.top, g.bottom]) {
      assert.ok(r.w % 2 === 0 && r.h % 2 === 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h)
    }
    const swapped = split.geometry({ a: [0.05, 0.2, 0.4, 0.4], b: [0.55, 0.2, 0.4, 0.4], swap: true }, w, h)
    assert.deepEqual(swapped.top, g.bottom)
  }
  const dflt = split.geometry({}, 1920, 1080)
  assert.ok(dflt.top.x < dflt.bottom.x, 'with no boxes: a is the left half, b the right half')
})

test('graph: person A (red) on top, person B (blue) below, a grey divider between', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-'))
  const src = path.join(dir, 'src.mp4')
  // 1920x1080 green; a red box where person A is (left) and a blue box where person B is (right)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00aa00:s=1920x1080:r=10:d=1', '-vf', 'drawbox=x=100:y=300:w=700:h=500:color=0xff0000:t=fill,drawbox=x=1100:y=300:w=700:h=500:color=0x0000ff:t=fill', '-pix_fmt', 'yuv420p', src])
  const geo = split.geometry({ a: [100 / 1920, 300 / 1080, 700 / 1920, 500 / 1080], b: [1100 / 1920, 300 / 1080, 700 / 1920, 500 / 1080] }, 1920, 1080)
  const graph = split.buildGraph({ geo, enhance: { before: '', scaleFlags: ':flags=lanczos', after: '' } })
  const out = path.join(dir, 'out.png')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', graph, '-map', '[composite]', '-frames:v', '1', out])
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', out]).toString().trim(), '1080x1920')
  const pixel = (x, y) => execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', `crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).toJSON().data
  const [r1, g1, b1] = pixel(540, 400)
  assert.ok(r1 > 200 && g1 < 60 && b1 < 60, `top should be red, got ${[r1, g1, b1]}`)
  const [r2, g2, b2] = pixel(540, 1500)
  assert.ok(b2 > 200 && r2 < 60 && g2 < 60, `bottom should be blue, got ${[r2, g2, b2]}`)
  const [r3, g3, b3] = pixel(540, 959)
  assert.ok(Math.abs(r3 - 138) < 12 && Math.abs(g3 - 138) < 12 && Math.abs(b3 - 138) < 12, `divider should be grey, got ${[r3, g3, b3]}`)
})

// R159: each panel follows its own person.
test('tracks: sanitised, left out when nobody moves, and the panel never crosses the line between the people', () => {
  const still = split.sanitize({ a: [0.05, 0.2, 0.4, 0.4], ta: [[0, 0, 0, 1], [2, 0.001, 0, 0]], tb: null })
  assert.equal(still.ta, undefined, 'a person who never moves needs no moving panel')
  assert.deepEqual(Object.keys(split.sanitize({ a: null, b: null })).sort(), ['a', 'b', 'swap'], 'no track fields without tracks (old cache keys stay)')
  const s = split.sanitize({ a: [0.05, 0.2, 0.4, 0.4], b: [0.55, 0.2, 0.4, 0.4], ta: [[0, 0, 0, 1], [4, 0.3, 0.05, 0]], tb: [[4, -0.3, 0, 0], [0, 0, 0, 1], ['x']], fence: 0.5 })
  assert.deepEqual(s.ta, [[0, 0, 0, 1], [4, 0.3, 0.05, 0]]); assert.deepEqual(s.tb, [[0, 0, 0, 1], [4, -0.3, 0, 0]]); assert.equal(s.fence, 0.5)
  const g0 = split.geometry(s, 1920, 1080, 0)
  const g4 = split.geometry(s, 1920, 1080, 4)
  assert.ok(g4.top.x > g0.top.x, 'the left person walked right: their panel moved right')
  assert.ok(g4.top.x + g4.top.w <= Math.max(960, g0.top.x + g0.top.w) + 1, 'but not past the line between the people')
  assert.ok(g4.bottom.x >= Math.min(960, g0.bottom.x) - 1, 'the right panel does not cross it either')
  assert.deepEqual(split.offsetAt(s.ta, 2).map(v => Math.round(v * 1000) / 1000), [0.15, 0.025])
})

test('the ffmpeg crop follows the same path as geometry(t) (checked on a real render)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-track-'))
  const src = path.join(dir, 'src.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=10:d=6', '-vf', "format=yuv420p,geq=lum='255*X/W':cb=128:cr=128", '-pix_fmt', 'yuv420p', src])
  const settings = { a: [0.05, 0.2, 0.2, 0.4], b: [0.7, 0.2, 0.2, 0.4], ta: [[0, 0, 0, 1], [2, 0, 0, 0], [4, 0.2, 0.1, 0]], tb: [[0, 0, 0, 1], [3, -0.1, 0, 0]], fence: 0.5 }
  const s = split.sanitize(settings)
  const enhance = { before: '', scaleFlags: ':flags=lanczos', after: '' }
  const graph = split.buildGraph({ geo: split.geometry(s, 1920, 1080), enhance })
  assert.match(graph, /x='clip\(/)
  const topLevel = t => {
    const out = path.join(dir, `f${Math.random()}.raw`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', `${graph};[composite]trim=start=${t}:end=${t + 0.2},setpts=PTS-STARTPTS,crop=1080:900:0:20,format=gray[o]`, '-map', '[o]', '-frames:v', '1', '-f', 'rawvideo', out])
    const d = fs.readFileSync(out)
    let sum = 0
    for (let i = 0; i < d.length; i += 7) sum += d[i]
    return sum / Math.ceil(d.length / 7)
  }
  const level = x => 255 * x / 1920
  const l1 = topLevel(1), l5 = topLevel(5)
  const centre = t => { const g = split.geometry(s, 1920, 1080, t); return g.top.x + g.top.w / 2 }
  assert.ok(Math.abs(l1 - level(centre(1))) < 14, `t=1: ${l1} vs ${level(centre(1))}`)
  assert.ok(Math.abs(l5 - level(centre(5))) < 14, `t=5: ${l5} vs ${level(centre(5))}`)
  assert.ok(l5 > l1 + 5, 'the top panel moved right with its person')
})
