// R160: Twitch layouts (stack / side / circle / rounded) and the Podcast split in every output size, checked on real renders.
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const twitch = require('../twitch_layout')
const split = require('../split_layout')
const canvasLib = require('../canvas')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r160-'))
const src = path.join(dir, 'src.mp4')
// 1920x1080 green "game", a red "facecam" at the top right (x 1344-1882, y 54-378), and a blue block in the game's middle.
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00aa00:s=1920x1080:r=30:d=1', '-vf', 'drawbox=x=1344:y=54:w=538:h=324:color=0xff0000:t=fill,drawbox=x=700:y=400:w=300:h=300:color=0x0000ff:t=fill', '-pix_fmt', 'yuv420p', src])

function render(graph, name) {
  const out = path.join(dir, `${name}.png`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', graph, '-map', '[composite]', '-frames:v', '1', out])
  const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', out]).toString().trim()
  const pixel = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', `crop=1:1:${Math.round(x)}:${Math.round(y)},format=rgb24`, '-f', 'rawvideo', '-'])]
  return { size, pixel }
}
const isRed = p => p[0] > 200 && p[1] < 70 && p[2] < 70
const isGreen = p => p[1] > 120 && p[0] < 70 && p[2] < 70

const base = { camBox: [0.7, 0.05, 0.28, 0.3], focusX: 0.4 }

test('sanitize: the layout and camera position are optional, left out at their defaults, and clamped', () => {
  assert.deepEqual(twitch.sanitize({ variant: 'stack' }), twitch.sanitize({}))
  assert.equal(twitch.sanitize({ variant: 'nonsense' }).variant, undefined)
  assert.equal(twitch.sanitize({ variant: 'circle' }).variant, 'circle')
  assert.equal(twitch.sanitize({ pip: twitch.DEFAULT_PIP }).pip, undefined)
  assert.deepEqual(twitch.sanitize({ pip: [2, -1] }).pip, [1, 0])
})

test('every layout in every output size renders the right size, with even, in-frame crops', () => {
  for (const canvas of Object.keys(canvasLib.CANVASES)) for (const variant of twitch.VARIANTS) {
    const geo = twitch.geometry({ ...base, variant }, 1920, 1080, canvas)
    const { w, h } = canvasLib.size(canvas)
    assert.equal(geo.outW, w); assert.equal(geo.outH, h)
    for (const r of [geo.cam, geo.game]) {
      assert.ok(r.w % 2 === 0 && r.h % 2 === 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= 1920 && r.y + r.h <= 1080, `${variant} ${canvas} ${JSON.stringify(r)}`)
    }
    for (const r of [geo.camPanel, geo.gamePanel]) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h, `${variant} ${canvas} panel ${JSON.stringify(r)}`)
    const { size } = render(twitch.buildGraph({ geo }), `${variant}-${canvas.replace(':', 'x')}`)
    assert.equal(size, `${w}x${h}`, `${variant} ${canvas}`)
  }
})

test('stack: facecam on top, gameplay below (a 4:5 frame too)', () => {
  const geo = twitch.geometry({ ...base }, 1920, 1080, '4:5')
  const { pixel } = render(twitch.buildGraph({ geo }), 'stack45')
  assert.ok(isRed(pixel(540, geo.topH / 2)))
  assert.ok(isGreen(pixel(100, geo.topH + 100)))
})

test('side: facecam on the left, gameplay on the right', () => {
  const geo = twitch.geometry({ ...base, variant: 'side' }, 1920, 1080, '16:9')
  const { pixel } = render(twitch.buildGraph({ geo }), 'side')
  assert.ok(isRed(pixel(geo.camPanel.w / 2, 540)), 'left is the facecam')
  assert.ok(isGreen(pixel(geo.camPanel.w + 30, 30)), 'right is the gameplay')
})

test('circle: gameplay fills the frame, the facecam is a round picture on top (corners of its box show the gameplay)', () => {
  const geo = twitch.geometry({ ...base, variant: 'circle' }, 1920, 1080, '9:16')
  const { pixel } = render(twitch.buildGraph({ geo }), 'circle')
  const c = geo.camPanel
  assert.ok(isRed(pixel(c.x + c.w / 2, c.y + c.h / 2)), 'the middle is the facecam')
  assert.ok(isGreen(pixel(c.x + 2, c.y + 2)), 'the box corner is cut away to the gameplay')
  assert.ok(isGreen(pixel(c.x + c.w - 3, c.y + c.h - 3)))
  assert.ok(isGreen(pixel(10, 10)), 'elsewhere is the gameplay')
})

test('rounded: the box is wider than tall with rounded corners', () => {
  const geo = twitch.geometry({ ...base, variant: 'rounded', pip: [1, 0] }, 1920, 1080, '1:1')
  assert.ok(geo.camPanel.w > geo.camPanel.h)
  const { pixel } = render(twitch.buildGraph({ geo }), 'rounded')
  const c = geo.camPanel
  assert.ok(isRed(pixel(c.x + c.w / 2, c.y + c.h / 2)))
  assert.ok(isRed(pixel(c.x + c.w / 2, c.y + 3)), 'the straight edge is solid')
  assert.ok(isGreen(pixel(c.x + 1, c.y + 1)), 'the corner is rounded off')
})

test('the circle / rounded camera can be placed anywhere and always stays inside the frame', () => {
  for (const pip of [[0, 0], [1, 1], [0.5, 0.5], [1, 0]]) for (const variant of ['circle', 'rounded']) {
    const c = twitch.geometry({ variant, pip }, 1920, 1080, '9:16').camPanel
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1080 && c.y + c.h <= 1920, JSON.stringify(c))
  }
})

test('Podcast split: stacked on tall and square frames, side by side on a wide one, with the divider between', () => {
  const settings = { a: [0.05, 0.28, 0.35, 0.5], b: [0.6, 0.28, 0.3, 0.5] }
  const tall = split.geometry(settings, 1920, 1080, 0, '9:16')
  assert.equal(tall.orient, 'v'); assert.equal(tall.topH, 958); assert.equal(tall.botH, 962)
  const wide = split.geometry(settings, 1920, 1080, 0, '16:9')
  assert.equal(wide.orient, 'h'); assert.equal(wide.first.w + wide.second.w, 1920)
  for (const canvas of Object.keys(canvasLib.CANVASES)) {
    const geo = split.geometry(settings, 1920, 1080, 0, canvas)
    const { w, h } = canvasLib.size(canvas)
    const { size } = render(split.buildGraph({ geo }), `split-${canvas.replace(':', 'x')}`)
    assert.equal(size, `${w}x${h}`, canvas)
  }
  // the default (no canvas) is the old 9:16 picture
  assert.deepEqual(split.geometry(settings, 1920, 1080).top, tall.top)
})

test('Podcast split colours land in the right panels on a wide frame', () => {
  // left half: red, right half: blue
  const two = path.join(dir, 'two.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xff0000:s=1920x1080:r=30:d=1', '-vf', 'drawbox=x=960:y=0:w=960:h=1080:color=0x0000ff:t=fill', '-pix_fmt', 'yuv420p', two])
  const geo = split.geometry({ a: [0.05, 0.2, 0.3, 0.6], b: [0.65, 0.2, 0.3, 0.6] }, 1920, 1080, 0, '16:9')
  const out = path.join(dir, 'splitwide.png')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', two, '-filter_complex', split.buildGraph({ geo }), '-map', '[composite]', '-frames:v', '1', out])
  const pixel = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'])]
  assert.ok(isRed(pixel(300, 500)), 'left panel = left person')
  const b = pixel(1500, 500)
  assert.ok(b[2] > 200 && b[0] < 60, 'right panel = right person')
})

// ── R163: the gameplay window follows the action ──
test('R163 sanitize: a gameplay track is cleaned, left out when it never moves or when the clipper moved the window by hand', () => {
  const gt = [[0, 0.3, 0.5, 0], [2, 0.7, 0.5, 1], [3, 9, -1, 0]]
  const clean = twitch.sanitize({ gt })
  assert.deepEqual(clean.gt, [[0, 0.3, 0.5, 0], [2, 0.7, 0.5, 1], [3, 1, 0, 0]])
  assert.equal(twitch.sanitize({ gt: [[0, 0.5, 0.5], [3, 0.505, 0.5]] }).gt, undefined, 'a window that never really moves needs no track')
  assert.equal(twitch.sanitize({ gt: [[0, 0.5, 0.5]] }).gt, undefined)
  assert.equal(twitch.sanitize({ gt: 'x' }).gt, undefined)
  const manual = twitch.sanitize({ gt, gameFollow: false })
  assert.equal(manual.gt, undefined); assert.equal(manual.gameFollow, false)
  assert.deepEqual(twitch.sanitize({}), { camBox: twitch.DEFAULT_CAM_BOX, split: 0.42, focusX: 0.5 }, 'older settings (and cache keys) are unchanged')
})

test('R163 geometry: the window centre walks along the track and stays inside the picture', () => {
  const gt = [[0, 0.15, 0.5, 0], [1, 0.15, 0.5, 0], [2, 0.85, 0.5, 0], [4, 0.85, 0.5, 0]]
  // R170: the camera sits at the left, so the window moves only over the free part to its right (never over the camera)
  const at = t => twitch.geometry({ gt, camBox: [0.02, 0.05, 0.28, 0.3] }, 1920, 1080, '9:16', t).game
  assert.ok(at(0).x < at(3).x && at(0).x <= at(1.5).x && at(1.5).x <= at(3).x, 'moving right')
  assert.ok(at(0).x >= Math.ceil(0.02 * 1920 + 0.28 * 1920) - 2, 'never over the camera')
  for (const t of [0, 0.5, 1, 1.5, 2, 3, 10]) { const g = at(t); assert.ok(g.x >= 0 && g.x + g.w <= 1920 && g.y >= 0 && g.y + g.h <= 1080, JSON.stringify(g)) }
  assert.ok(at(0).ex, 'the export gets a moving crop expression'); assert.equal(at(0).ey, undefined, 'the window is as tall as the picture: nothing to follow up / down')
  // zoomed in, the window can follow up and down as well
  const zoomed = twitch.geometry({ gt: [[0, 0.5, 0.2, 0], [2, 0.5, 0.8, 0]], gameZoom: 2 }, 1920, 1080, '9:16', 0).game
  assert.ok(zoomed.ey && zoomed.y < twitch.geometry({ gt: [[0, 0.5, 0.2, 0], [2, 0.5, 0.8, 0]], gameZoom: 2 }, 1920, 1080, '9:16', 2).game.y)
  // no track: the same geometry as before
  assert.deepEqual(twitch.geometry({}, 1920, 1080, '9:16', 3).game, twitch.geometry({}, 1920, 1080, '9:16', 0).game)
})

test('R163 export: the gameplay panel really follows the track (a real render at three moments)', () => {
  const two = path.join(dir, 'halves.mp4')
  // left half red, right half blue, 5 s
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xff0000:s=1920x1080:r=10:d=5', '-vf', 'drawbox=x=960:y=0:w=960:h=1080:color=0x0000ff:t=fill,format=yuv420p', '-pix_fmt', 'yuv420p', two])
  const gt = [[0, 0.15, 0.5, 0], [1, 0.15, 0.5, 0], [2, 0.85, 0.5, 0], [5, 0.85, 0.5, 0]]
  const geo = twitch.geometry({ camBox: [0.02, 0.05, 0.28, 0.3], gt }, 1920, 1080, '9:16')   // R170: the window follows the action only on the camera-free side
  const graph = twitch.buildGraph({ geo })
  const frameAt = seconds => {
    const out = path.join(dir, `follow${seconds}.png`)
    // (-ss as an output option: the picture is decoded up to it, so the crop expression's t is the real clip time)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', two, '-filter_complex', graph, '-map', '[composite]', '-ss', String(seconds), '-frames:v', '1', out])
    return [...execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'crop=1:1:300:1500,format=rgb24', '-f', 'rawvideo', '-'])]
  }
  const early = frameAt(0.5); const late = frameAt(3.5)
  assert.ok(early[0] > 200 && early[2] < 60, `early the panel's left edge is the red side (${early})`)
  assert.ok(late[2] > 200 && late[0] < 60, `late it has moved to the blue side (${late})`)
})

test('R164 a gameplay window the clipper placed by hand goes exactly there, even over the camera; the automatic one still keeps off it', () => {
  const cam = [0.7, 0.04, 0.27, 0.29]
  const auto = twitch.geometry({ camBox: cam, focusX: 0.9 }, 1280, 720, '9:16').game
  const camLeft = Math.floor(0.7 * 1280)
  assert.ok(auto.x + auto.w <= camLeft || auto.x >= camLeft + 345 - 2, `automatic: kept off the camera (${JSON.stringify(auto)})`)
  const hand = twitch.geometry({ camBox: cam, focusX: 0.9, gameManual: true }, 1280, 720, '9:16').game
  assert.ok(hand.x > auto.x, 'by hand it can go where the clipper dragged it')
  assert.equal(twitch.sanitize({ gameManual: true }).gameManual, true)
  assert.equal(twitch.sanitize({ gameManual: 'yes' }).gameManual, undefined, 'only an explicit true counts')
  assert.deepEqual(twitch.sanitize({}), { camBox: twitch.DEFAULT_CAM_BOX, split: 0.42, focusX: 0.5 }, 'older settings (and cache keys) are unchanged')
})
