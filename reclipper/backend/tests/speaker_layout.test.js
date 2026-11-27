const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const speaker = require('../speaker_layout')

const TRACK = { follow: 'face', kf: [[0, 0.3, 1], [2, 0.3, 0], [4, 0.6, 0], [5, 0.85, 1], [8, 0.85, 0]] }

test('sanitize keeps a clean track and drops garbage', () => {
  const s = speaker.sanitize({ follow: 'face', kf: [[3, 0.5, 0], ['x', 1], [1, 9, 1], null, [0, -2]] })
  assert.deepEqual(s.kf, [[0, 0, 0], [1, 1, 1], [3, 0.5, 0]])      // sorted, numbers clamped, junk dropped
  assert.deepEqual(speaker.sanitize({ follow: 'lock', lockX: 7, kf: [[0, 0.1]] }), { follow: 'lock', lockX: 1 })
  assert.equal(speaker.sanitize(null).follow, 'face')
  assert.ok(speaker.sanitize({ kf: Array.from({ length: 999 }, (_, i) => [i, 0.5, 0]) }).kf.length <= 200)
})

test('geometry: a wide source is cropped to 9:16 over its full height; a narrow one to a centred band', () => {
  const wide = speaker.geometry(1920, 1080)
  assert.deepEqual([wide.w, wide.h, wide.axis], [606, 1080, 'x'])
  const narrow = speaker.geometry(720, 1280)                          // exactly 9:16: nothing to follow
  assert.deepEqual([narrow.w, narrow.h], [720, 1280])
  const tall = speaker.geometry(1000, 2400)                           // taller than 9:16: a band
  assert.equal(tall.axis, 'y')
  assert.ok(tall.h < 2400 && Math.abs(tall.w / tall.h - 9 / 16) < 0.01)
})

test('centreAt glides between keyframes and steps at a snap', () => {
  assert.ok(Math.abs(speaker.centreAt(TRACK, 0) - 0.3) < 1e-9)
  assert.ok(Math.abs(speaker.centreAt(TRACK, 2) - 0.3) < 1e-9, 'holds until the next move starts')
  assert.ok(Math.abs(speaker.centreAt(TRACK, 3) - 0.45) < 1e-9, 'halfway between 0.3 and 0.6')
  assert.ok(Math.abs(speaker.centreAt(TRACK, 4.9) - 0.6) < 1e-9, 'holds until just before the snap')
  assert.ok(Math.abs(speaker.centreAt(TRACK, 5) - 0.85) < 1e-9, 'jumps at the snap')
  assert.equal(speaker.centreAt({ follow: 'lock', lockX: 0.2 }, 3), 0.2)
})

test('the ffmpeg crop follows the same path as centreAt (checked on a real render)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speaker-'))
  const src = path.join(dir, 'src.mp4')
  // 1920x1080, brightness grows with x: a frame's mean level says where the crop sat
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=10:d=8', '-vf', "format=yuv420p,geq=lum='255*X/W':cb=128:cr=128", '-pix_fmt', 'yuv420p', src])
  const enhance = { before: '', scaleFlags: ':flags=lanczos', after: '' }
  const level = (settings, t) => {
    const graph = speaker.buildGraph({ settings, srcW: 1920, srcH: 1080, enhance })
    const out = path.join(dir, `f${Math.random()}.yuv`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', graph, '-map', '[composite]', '-ss', String(t), '-frames:v', '1', '-s', '1080x1920', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', out])
    const data = fs.readFileSync(out)
    assert.equal(data.length, 1080 * 1920 * 1.5, 'a 1080x1920 frame')
    let sum = 0
    for (let i = 0; i < 1080 * 1920; i += 7) sum += data[i]
    return sum / Math.ceil((1080 * 1920) / 7)
  }
  // two still crops calibrate level -> centre (the video range conversion is the same for every frame)
  const a = level({ follow: 'lock', lockX: 0.3 }, 1)
  const b = level({ follow: 'lock', lockX: 0.7 }, 1)
  const centreOf = lv => 0.3 + ((lv - a) / (b - a)) * 0.4
  for (const t of [0.5, 3, 3.5, 4.5, 6.5]) {
    const measured = centreOf(level(TRACK, t))
    const expected = (speaker.xAt(TRACK, 1920, 1080, t) + speaker.geometry(1920, 1080).w / 2) / 1920
    assert.ok(Math.abs(measured - expected) < 0.02, `t=${t}: measured ${measured.toFixed(3)} vs expected ${expected.toFixed(3)}`)
  }
})

test('camera-switch: the crop cuts between speakers and shows the whole picture while several talk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-'))
  const src = path.join(dir, 'src.mp4')
  // 1920x1080: left third red, middle green, right third blue
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00cc00:s=1920x1080:r=10:d=8', '-vf', 'drawbox=x=0:y=0:w=640:h=1080:color=0xff0000:t=fill,drawbox=x=1280:y=0:w=640:h=1080:color=0x0000ff:t=fill', '-pix_fmt', 'yuv420p', src])
  const settings = { follow: 'speakers', kf: [[0, 0.17, 1], [2, 0.5, 1], [4, 0.83, 1]], pb: [[2, 4]] }
  assert.deepEqual(speaker.sanitize(settings).pb, [[2, 4]])
  assert.equal(speaker.sanitize({ ...settings, follow: 'face' }).pb, undefined)
  const graph = speaker.buildGraph({ settings, srcW: 1920, srcH: 1080, enhance: { before: '', scaleFlags: ':flags=lanczos', after: '' } })
  assert.match(graph, /between\(t,2,4\)/)
  const pixel = t => {
    const out = path.join(dir, `p${t}.png`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', graph, '-map', '[composite]', '-ss', String(t), '-frames:v', '1', out])
    const [r, g, b] = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'crop=1:1:540:960', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).toJSON().data
    const [lr, , lb] = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'crop=1:1:20:960', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).toJSON().data
    return { r, g, b, leftR: lr, leftB: lb }
  }
  const first = pixel(1)          // speaker on the left: the red crop fills the picture
  assert.ok(first.r > 200 && first.g < 60, `t=1 should be red ${JSON.stringify(first)}`)
  const whole = pixel(3)          // several talk: the whole picture, the middle of the picture is the green middle of the source
  assert.ok(whole.g > 150 && whole.r < 80 && whole.b < 80, `t=3 should show the whole picture (green middle) ${JSON.stringify(whole)}`)
  const third = pixel(5)          // the speaker on the right: blue
  assert.ok(third.b > 200 && third.r < 60, `t=5 should be blue ${JSON.stringify(third)}`)
})

test('canvas sizes: the crop takes the canvas shape; bars fit the whole picture on blur or black', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-'))
  const src = path.join(dir, 'src.mp4')
  // 1920x1080: red left third, green middle, blue right third
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00cc00:s=1920x1080:r=10:d=2', '-vf', 'drawbox=x=0:y=0:w=640:h=1080:color=0xff0000:t=fill,drawbox=x=1280:y=0:w=640:h=1080:color=0x0000ff:t=fill', '-pix_fmt', 'yuv420p', src])
  const enhance = { before: '', scaleFlags: ':flags=lanczos', after: '' }
  const frame = (settings, outW, outH) => {
    const out = path.join(dir, `f${Math.random()}.png`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', speaker.buildGraph({ settings, srcW: 1920, srcH: 1080, outW, outH, enhance }), '-map', '[composite]', '-frames:v', '1', out])
    assert.equal(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', out]).toString().trim(), `${outW}x${outH}`)
    const at = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', `crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).toJSON().data]
    return at
  }
  // 1:1: the crop is a 1080x1080 window of the 16:9 source, kept on the red third
  const square = frame({ follow: 'lock', lockX: 0.1 }, 1080, 1080)
  assert.ok(square(540, 540)[0] > 200, 'the square crop sits on the red left')
  assert.equal(speaker.geometry(1920, 1080, 1).w, 1080)
  // 16:9 canvas from a 16:9 source: nothing is cropped (red, green, blue across the frame)
  const wide = frame({ follow: 'lock', lockX: 0.5 }, 1920, 1080)
  assert.ok(wide(200, 540)[0] > 200 && wide(960, 540)[1] > 150 && wide(1700, 540)[2] > 200)
  // bars on a 9:16 canvas: the whole picture in the middle (green centre), a black band above/below (black) or a blurred copy (not black)
  const black = frame({ follow: 'lock', lockX: 0.5, fit: 'bars', bars: 'black' }, 1080, 1920)
  assert.ok(black(540, 960)[1] > 150)
  assert.deepEqual(black(540, 100), [16, 16, 16].map((v, i) => black(540, 100)[i]))
  assert.ok(Math.max(...black(540, 100)) < 40, 'black bars')
  const blurred = frame({ follow: 'lock', lockX: 0.5, fit: 'bars', bars: 'blur' }, 1080, 1920)
  assert.ok(blurred(540, 960)[1] > 150 && Math.max(...blurred(540, 100)) > 60, 'a blurred copy fills the bars')
})
