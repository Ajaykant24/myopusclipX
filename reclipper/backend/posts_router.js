// Post (meme image) repurposing, the image counterpart of the Reels tool.
//
//   POST   /api/posts              upload a meme -> read it (posts_ai.js), crop the picture out of it
//                                  and polish it -> the post, with alternative text-on-screen options
//   GET    /api/posts              this account's posts, newest first
//   POST   /api/posts/:id/render   background + picture + overlay (text, logo, watermark drawn by the
//                                  page) -> the finished 1080x1350 JPEG
//   DELETE /api/posts/:id
//
// The picture is never redrawn by an AI: it's cropped and enhanced with ffmpeg (light denoise,
// lanczos upscale, sharpen, a touch of contrast and colour), so faces and content stay exactly as
// they were, nothing is refused, and it takes well under a second.

const crypto = require('crypto')
const express = require('express')
const fs = require('fs')
const multer = require('multer')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { analyzeMemeImage, pictureBoxPixels, writePostCaption } = require('./posts_ai')

// The layout's units (postLayout.js): a 1080x1350 (4:5) canvas. The finished image is made at twice
// that, 2160x2700: at 1080 wide it looked soft on iPhones, whose screens are 1170-1290 px wide, so
// Photos enlarged it; Instagram scales the larger file down cleanly.
const POST_W = 1080
const POST_H = 1350
const OUT_SCALE = 2
const OUT_W = POST_W * OUT_SCALE
const OUT_H = POST_H * OUT_SCALE
const MAX_ORIGINAL_SIDE = 2048
// Every JPEG here is standard 4:2:0, like a phone camera's. ffmpeg writes its 4:4:4 JPEGs with an
// unusual 1x2 sampling on every channel, which iPhones fail to open: Photos stays on the blurry
// preview and Instagram can't load the image.
const JPEG_FORMAT = 'format=yuvj420p'
const POST_RETENTION_DAYS = 7
const POST_ID = /^[0-9a-f]{12}$/

const router = express.Router()
const upload = multer({
  storage: multer.diskStorage({
    destination: os.tmpdir(),
    filename: (req, file, cb) => cb(null, `upload_post_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype)),
})

// Lazy: main.js requires this file while it is still loading.
const main = () => require('./main')
const postsFile = () => path.join(main().DATA_DIR, 'posts.json')
const postsDir = () => path.join(main().CLIPS_DIR, 'posts')
const postDir = postId => path.join(postsDir(), postId)
const postUrl = (postId, name) => `/clips/posts/${postId}/${name}`

function run(command, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).slice(-600)))
      else resolve(String(stdout))
    })
  })
}

async function imageSize(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file], 15000)
  const [width, height] = out.trim().split('x').map(Number)
  if (!(width > 0) || !(height > 0)) throw new Error('Could not read the image size')
  return { width, height }
}

// The picture box pulled in by 3% of its shorter side on every edge (to even pixels): Gemini's box
// sits a little loose, and tweet-style memes round the picture's corners, so the meme's old
// background showed in the corners and along the edges.
const CROP_INSET = 0.03
function insetBox(box) {
  const inset = Math.ceil((Math.min(box.w, box.h) * CROP_INSET) / 2) * 2
  if (box.w - inset * 2 < 16 || box.h - inset * 2 < 16) return box
  return { x: box.x + inset, y: box.y + inset, w: box.w - inset * 2, h: box.h - inset * 2 }
}

function readPosts() {
  return main().readJson(postsFile(), [])
}

function findOwnPost(req) {
  const { requireApprovedUser, httpError } = main()
  const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
  const postId = String(req.params.id || '')
  if (!POST_ID.test(postId)) throw httpError(404, 'Post not found')
  const post = readPosts().find(item => item.post_id === postId && item.user_id === user.id)
  if (!post) throw httpError(404, 'Post not found')
  return { user, post }
}

function savePost(post) {
  const posts = readPosts().filter(item => item.post_id !== post.post_id)
  posts.unshift(post)
  main().writeJson(postsFile(), posts)
}

// The account's recent post texts, so a new post's options don't repeat their wording.
function recentTexts(userId) {
  return readPosts()
    .filter(post => post.user_id === userId)
    .map(post => post.edits?.text || post.options?.[0] || '')
    .filter(Boolean)
    .slice(0, 12)
}

const geminiJson = (prompt, parts) => require('./repurpose_v2_ai').callGeminiAPIWithRetry(prompt, parts, 2, null, {
  responseMimeType: 'application/json',
  temperature: 0.9,
  // The meme's text has to be read exactly: the low resolution used for video frames blurs it.
  mediaResolution: 'MEDIA_RESOLUTION_HIGH',
})

// The caption is plain text.
const geminiText = (prompt, parts) => require('./repurpose_v2_ai').callGeminiAPIWithRetry(prompt, parts, 2, null, {
  temperature: 0.9,
  mediaResolution: 'MEDIA_RESOLUTION_HIGH',
})

router.post('/', upload.single('image'), async (req, res, next) => {
  const uploaded = req.file?.path
  let dir = null
  try {
    const { requireApprovedUser, httpError } = main()
    const user = requireApprovedUser(req.get('authorization'), req.headers.cookie)
    if (!uploaded) throw httpError(400, 'Upload a JPG, PNG or WebP image (up to 20 MB)')
    if (!require('./repurpose_v2_ai').hasGeminiAPI()) throw httpError(503, 'The AI is not configured on the server (GEMINI_API_KEY)')

    const postId = crypto.randomBytes(6).toString('hex')
    dir = postDir(postId)
    fs.mkdirSync(dir, { recursive: true })
    const originalPath = path.join(dir, 'original.jpg')
    await run('ffmpeg', ['-v', 'error', '-y', '-i', uploaded, '-frames:v', '1',
      '-vf', `scale='min(${MAX_ORIGINAL_SIDE},iw)':'min(${MAX_ORIGINAL_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,${JPEG_FORMAT}`,
      '-q:v', '2', originalPath])
    const { width, height } = await imageSize(originalPath)

    let meme
    let caption = ''
    try {
      const imageBase64 = fs.readFileSync(originalPath).toString('base64')
      // The caption is written alongside, from the same image (it never throws).
      ;[meme, caption] = await Promise.all([
        analyzeMemeImage({ imageBase64, recentTexts: recentTexts(user.id), callJson: geminiJson }),
        writePostCaption({ imageBase64, callText: geminiText }),
      ])
    } catch (error) {
      console.error('[posts] Reading the meme failed:', error.message)
      throw httpError(502, 'The AI could not read this meme. Please try again.')
    }

    // The picture without its caption bar: cropped, then enhanced. Never redrawn:
    //   deblock   smooths the 8x8 JPEG blocks a re-shared meme is full of
    //   hqdn3d    light noise clean-up
    //   lanczos   enlarged to the finished post's width (2160), sharpest of ffmpeg's scalers
    //   cas       contrast-adaptive sharpening (sharpenFilter), plus a fine unsharp pass for the
    //             detail the enlargement softened
    //   eq        a touch more contrast and colour
    const box = insetBox(pictureBoxPixels(meme.picture_box, width, height) || { x: 0, y: 0, w: width, h: height })
    const { sharpenFilter } = main()
    const picturePath = path.join(dir, 'picture.jpg')
    await run('ffmpeg', ['-v', 'error', '-y', '-i', originalPath, '-frames:v', '1', '-vf', [
      `crop=${box.w}:${box.h}:${box.x}:${box.y}`,
      'deblock=filter=weak:block=8',
      'hqdn3d=1.5:1.5:4:4',
      `scale='max(iw,${OUT_W})':-2:flags=lanczos`,
      await sharpenFilter(),
      'unsharp=3:3:0.35:3:3:0',
      'eq=contrast=1.05:saturation=1.08',
      JPEG_FORMAT,
    ].join(','), '-q:v', '2', picturePath])
    const picture = await imageSize(picturePath)

    const post = {
      post_id: postId,
      user_id: user.id,
      created_at: new Date().toISOString(),
      original_text: meme.original_text,
      text_inside_picture: meme.text_inside_picture,
      mood: meme.mood,
      options: meme.options,
      caption,
      picture: { url: postUrl(postId, 'picture.jpg'), w: picture.width, h: picture.height, crop: box, source: { w: width, h: height } },
      edits: null,
      render_url: null,
    }
    savePost(post)
    console.log(`[posts] Post ${postId}: text "${meme.original_text.slice(0, 80)}", picture ${box.w}x${box.h}+${box.x}+${box.y} of ${width}x${height}, ${meme.options.length} options`)
    res.json(post)
  } catch (error) {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ } }
    next(error)
  } finally {
    if (uploaded) { try { fs.unlinkSync(uploaded) } catch { /* already gone */ } }
  }
})

// (Re)writes a post's caption: for a post whose caption came back empty, or to get a new one. Unlike
// the upload, a failure here is a real error, with the reason.
router.post('/:id/caption', async (req, res, next) => {
  try {
    const { httpError } = main()
    const { post } = findOwnPost(req)
    const originalPath = path.join(postDir(post.post_id), 'original.jpg')
    if (!fs.existsSync(originalPath)) throw httpError(404, 'This post\'s image is gone')
    let caption
    try {
      caption = await writePostCaption({ imageBase64: fs.readFileSync(originalPath).toString('base64'), callText: geminiText, throwOnError: true })
    } catch (error) {
      throw httpError(502, `The AI couldn't write a caption: ${String(error.message || error).slice(0, 200)}`)
    }
    if (!caption) throw httpError(503, 'No post caption prompt is set on the server')
    savePost({ ...readPosts().find(item => item.post_id === post.post_id), caption })
    res.json({ caption })
  } catch (error) {
    next(error)
  }
})

router.get('/', (req, res, next) => {
  try {
    const user = main().requireApprovedUser(req.get('authorization'), req.headers.cookie)
    res.json({ posts: readPosts().filter(post => post.user_id === user.id).slice(0, 50) })
  } catch (error) {
    next(error)
  }
})

router.delete('/:id', (req, res, next) => {
  try {
    const { post } = findOwnPost(req)
    try { fs.rmSync(postDir(post.post_id), { recursive: true, force: true }) } catch { /* already gone */ }
    main().writeJson(postsFile(), readPosts().filter(item => item.post_id !== post.post_id))
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

const hexColour = value => (/^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value).slice(1) : null)
const number = (value, min, max, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

// The finished post: background, the picture in its box, then the page's overlay (text on screen,
// logo, watermark) on top. One frame, so it takes about a second and needs no CPU slot.
router.post('/:id/render', express.json({ limit: '25mb' }), async (req, res, next) => {
  let overlayPath = null
  try {
    const { httpError, blurBackgroundParams } = main()
    const { post } = findOwnPost(req)
    const body = req.body || {}
    const overlay = String(body.overlay_image || '')
    const overlayMatch = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(overlay)
    if (!overlayMatch) throw httpError(400, 'Missing overlay image')
    const bgType = ['blur', 'black', 'white', 'custom'].includes(body.bg_type) ? body.bg_type : 'blur'
    const blurStrength = number(body.blur_strength, 0, 100, 50)
    const box = body.picture_box || {}
    const even = value => Math.max(2, Math.round(value / 2) * 2)
    const bw = even(number(box.w, 16, POST_W, POST_W))
    const bh = even(number(box.h, 16, POST_H, POST_H))
    const bx = Math.round(number(box.x, -POST_W, POST_W, 0))
    const by = Math.round(number(box.y, -POST_H, POST_H, 0))
    const trimTop = number(body.trim?.top, 0, 40, 0) / 100
    const trimBottom = number(body.trim?.bottom, 0, 40, 0) / 100

    const dir = postDir(post.post_id)
    overlayPath = path.join(os.tmpdir(), `post_overlay_${post.post_id}_${Date.now()}.png`)
    fs.writeFileSync(overlayPath, Buffer.from(overlayMatch[1], 'base64'))

    // The picture minus the trimmed strips (e.g. text sitting on the picture itself).
    const trim = `crop=iw:trunc(ih*${(1 - trimTop - trimBottom).toFixed(4)}/2)*2:0:trunc(ih*${trimTop.toFixed(4)}/2)*2`
    let background
    if (bgType === 'blur') {
      // The Reels blur at post size (main.js blurBackgroundParams and its chain): cover, zoom,
      // darken and tint, blur at 16 bits at a quarter of the size, enlarge, dither down.
      const { sigma, zoom } = blurBackgroundParams(blurStrength)
      const qw = OUT_W / 4
      const qh = Math.round(OUT_H / 4 / 2) * 2
      const keep = 0.84 * (1 - 0.22)
      const levels = ['r', 'g', 'b'].map((channel, index) => {
        const low = ([8, 13, 20][index] * 0.22) / 255
        return `${channel}omin=${low.toFixed(4)}:${channel}omax=${(low + keep).toFixed(4)}`
      }).join(':')
      background = `[pic]scale=${qw}:${qh}:force_original_aspect_ratio=increase,crop=${qw}:${qh},`
        + `scale=${Math.round((qw * zoom) / 2) * 2}:${Math.round((qh * zoom) / 2) * 2},crop=${qw}:${qh},`
        + `colorlevels=${levels},format=yuv444p16le,gblur=sigma=${((sigma * OUT_SCALE) / 4).toFixed(2)}:steps=3,`
        + `scale=${OUT_W}:${OUT_H}:flags=bicubic,format=yuv444p[bg]`
    } else {
      const colour = bgType === 'white' ? 'ffffff' : bgType === 'custom' ? (hexColour(body.bg_custom_color) || '000000') : '0f1116'
      background = `color=c=0x${colour}:s=${OUT_W}x${OUT_H},format=yuv444p[bg]`
    }
    const graph = [
      // The blurred background is made from the picture too.
      bgType === 'blur' ? `[0:v]${trim},split=2[pic][fgsrc]` : `[0:v]${trim}[fgsrc]`,
      background,
      `[fgsrc]scale=${bw * OUT_SCALE}:${bh * OUT_SCALE}:flags=lanczos,format=yuv444p[fg]`,
      `[bg][fg]overlay=x=${bx * OUT_SCALE}:y=${by * OUT_SCALE}:format=yuv444[base]`,
      // The page draws the overlay at the finished size; an older page's 1080 one is enlarged.
      `[1:v]scale=${OUT_W}:${OUT_H}:flags=lanczos[ov]`,
      `[base][ov]overlay=0:0:format=yuv444,${JPEG_FORMAT}[out]`,
    ].join(';')

    const renderKey = crypto.createHash('sha1').update(JSON.stringify([OUT_SCALE, overlay.length, overlay.slice(-64), bgType, blurStrength, body.bg_custom_color, bw, bh, bx, by, trimTop, trimBottom])).digest('hex').slice(0, 10)
    const fileName = `post_${post.post_id}_${renderKey}.jpg`
    const outPath = path.join(dir, fileName)
    const startedAt = Date.now()
    await run('ffmpeg', ['-v', 'error', '-y', '-i', path.join(dir, 'picture.jpg'), '-i', overlayPath,
      '-filter_complex', graph, '-map', '[out]', '-frames:v', '1', '-q:v', '2', outPath], 60000)
    // Only the newest render is kept.
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('post_') && name !== fileName) { try { fs.unlinkSync(path.join(dir, name)) } catch { /* gone */ } }
    }
    console.log(`[posts] Rendered ${fileName} in ${Date.now() - startedAt}ms (${bgType} background)`)

    const edits = body.edits && typeof body.edits === 'object' ? body.edits : null
    savePost({ ...post, edits, render_url: postUrl(post.post_id, fileName) })
    res.json({ url: postUrl(post.post_id, fileName), filename: fileName })
  } catch (error) {
    next(error)
  } finally {
    if (overlayPath) { try { fs.unlinkSync(overlayPath) } catch { /* gone */ } }
  }
})

// Posts older than the retention period go, files first (deleting frees space; writing needs it).
function sweepExpiredPosts() {
  try {
    const cutoff = Date.now() - POST_RETENTION_DAYS * 24 * 60 * 60 * 1000
    const posts = readPosts()
    const expired = posts.filter(post => Date.parse(post.created_at || '') < cutoff)
    if (!expired.length) return
    for (const post of expired) {
      if (POST_ID.test(post.post_id)) { try { fs.rmSync(postDir(post.post_id), { recursive: true, force: true }) } catch { /* gone */ } }
    }
    main().writeJson(postsFile(), posts.filter(post => !expired.includes(post)))
    console.log(`[cleanup] Removed ${expired.length} post(s) older than ${POST_RETENTION_DAYS} days`)
  } catch (error) {
    console.error('[cleanup] Post retention sweep failed (non-fatal):', error.message)
  }
}

router.use((error, req, res, next) => {
  // multer's own errors (file too large) as a plain message.
  if (error instanceof multer.MulterError) {
    res.status(400).json({ detail: error.code === 'LIMIT_FILE_SIZE' ? 'The image is too large (20 MB max)' : error.message })
    return
  }
  next(error)
})

module.exports = router
module.exports.sweepExpiredPosts = sweepExpiredPosts
module.exports.insetBox = insetBox
