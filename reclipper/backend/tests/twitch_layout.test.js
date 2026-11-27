const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const twitch = require('../twitch_layout')

test('sanitize clamps and rounds', () => {
  assert.deepEqual(twitch.sanitize(null), { camBox: twitch.DEFAULT_CAM_BOX, split: 0.42, focusX: 0.5 })
  const s = twitch.sanitize({ camBox: [0.9, 0.9, 0.5, 5], split: 9, focusX: -1 })
  assert.deepEqual(s, { camBox: [0.5, 0, 0.5, 1], split: 0.6, focusX: 0 })
  assert.equal(twitch.sanitize({ camBox: ['a', 1, 2], split: 'x' }).split, 0.42)
  assert.equal(twitch.sanitize({ split: 0.123456789 }).split, 0.25)
})

test('geometry: even sizes, inside the frame, panels add up to 1920', () => {
  for (const [w, h] of [[1920, 1080], [1280, 720], [854, 480], [1080, 1920], [2560, 1440]]) {
    for (const split of [0.25, 0.42, 0.6]) for (const focusX of [0, 0.5, 1]) {
      const g = twitch.geometry({ camBox: [0.7, 0.62, 0.28, 0.3], split, focusX }, w, h)
      assert.equal(g.topH + g.botH, 1920)
      for (const r of [g.cam, g.game]) {
        assert.ok(r.w % 2 === 0 && r.h % 2 === 0 && r.w >= 2 && r.h >= 2)
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h, JSON.stringify({ w, h, r }))
      }
    }
  }
})

test('graph renders a 1080x1920 frame: facecam colour on top, gameplay below', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twitch-'))
  const src = path.join(dir, 'src.mp4')
  // 1920x1080 green "game" with a red "facecam" box at the top-right (x 0.7-0.98, y 0.05-0.35)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00aa00:s=1920x1080:r=30:d=1', '-vf', 'drawbox=x=1344:y=54:w=538:h=324:color=0xff0000:t=fill', '-pix_fmt', 'yuv420p', src])
  const geo = twitch.geometry({ camBox: [0.7, 0.05, 0.28, 0.3], split: 0.42, focusX: 0.4 }, 1920, 1080)
  const graph = twitch.buildGraph({ geo, enhance: { before: '', scaleFlags: ':flags=lanczos', after: '' } })
  const out = path.join(dir, 'out.png')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', graph, '-map', '[composite]', '-frames:v', '1', out])
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', out]).toString().trim()
  assert.equal(probe, '1080x1920')
  const pixel = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'])]
  const top = pixel(540, 300)
  const bottom = pixel(540, 1500)
  assert.ok(top[0] > 200 && top[1] < 60, `top should be red, got ${top}`)
  assert.ok(bottom[1] > 120 && bottom[0] < 60, `bottom should be green, got ${bottom}`)
})

test('R150: a hand-picked gameplay area (focusY, gameZoom) narrows the crop and stays inside the frame', () => {
  const plain = twitch.geometry({ camBox: [0.7, 0.62, 0.28, 0.3], split: 0.42, focusX: 0.5 }, 1920, 1080)
  const zoomed = twitch.geometry({ camBox: [0.7, 0.62, 0.28, 0.3], split: 0.42, focusX: 0.3, focusY: 0.3, gameZoom: 2 }, 1920, 1080)
  assert.ok(zoomed.game.w <= plain.game.w / 2 + 2 && zoomed.game.h <= plain.game.h / 2 + 2)
  assert.ok(zoomed.game.x >= 0 && zoomed.game.y >= 0 && zoomed.game.x + zoomed.game.w <= 1920 && zoomed.game.y + zoomed.game.h <= 1080)
  assert.equal(Math.round((zoomed.game.w / zoomed.game.h) * 100), Math.round((plain.game.w / plain.game.h) * 100))
  // defaults leave older clips' settings (and cache keys) exactly as they were
  assert.deepEqual(twitch.sanitize({ focusY: 0.5, gameZoom: 1 }), twitch.sanitize({}))
  assert.equal(twitch.sanitize({ gameZoom: 9 }).gameZoom, 3)
})
