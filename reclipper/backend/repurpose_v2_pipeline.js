const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
const { acquireCpuSlot, heavyJobThreads } = require('./cpu_budget')

const RATIO_DIMS = {
  '9:16': [1080, 1920],
  '2:3': [1080, 1620],
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
  '3:4': [1080, 1440],
  '3:2': [1620, 1080],
  '4:3': [1440, 1080],
  '16:9': [1920, 1080],
  '21:9': [1920, 824],
}

function exec(command, args, timeout, encoding = 'utf8') {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      timeout,
      maxBuffer: 128 * 1024 * 1024,
      encoding,
    }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout
        error.stderr = stderr
        reject(error)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

async function run(args, step, timeout = 600) {
  // Every pass of this pipeline — crop, canvas, watermark, logo, overlay text —
  // funnels through here, so this is where the box is protected.
  //
  // Wait for a CPU slot first. Taken per pass rather than per clip on purpose:
  // slots turn over between passes, so a batch keeps every clip visibly moving
  // instead of a few owning the cores for their whole chain while the rest look
  // frozen — which is the queue this replaced, one layer down.
  const requestedAt = Date.now()
  const releaseCpuSlot = await acquireCpuSlot()
  // Waiting and working are separate problems with opposite fixes — a long wait
  // means too many clips are competing, a long encode means too few threads —
  // and not being able to tell them apart is what made the last two performance
  // changes guesses. Logged separately so they never have to be guessed again.
  const waitedMs = Date.now() - requestedAt
  const startedAt = Date.now()
  try {
    // Thread caps, decided at spawn time so a lone clip still gets the whole box.
    //
    // Placement matters and is easy to get wrong: -threads is a per-context
    // option, so before the input it only limits DECODING. The encoder reads it
    // from the OUTPUT context, and left alone x264 picks ~1.5x the core count
    // (7 threads on this 6-core box, verified) — which is where the 14.48 load
    // average came from. Every call site here ends with its output path, so the
    // encoder cap goes immediately before that last argument. Filter thread
    // counts are global-only options and stay up front.
    const threads = String(heavyJobThreads())
    const outputArgs = [...args]
    const outputTarget = outputArgs.pop()
    await exec('ffmpeg', [
      '-y',
      '-threads', threads,
      '-filter_threads', threads,
      '-filter_complex_threads', threads,
      ...outputArgs,
      '-threads', threads,
      outputTarget,
    ], timeout * 1000)
    console.log(`[repurpose_v2] FFmpeg [${step}] took ${Date.now() - startedAt}ms (waited ${waitedMs}ms for a slot, ${threads} threads)`)
    return { success: true }
  } catch (error) {
    if (error.killed || error.code === 'ETIMEDOUT') {
      return { success: false, error: `FFmpeg [${step}] timed out after ${timeout}s` }
    }
    if (error.code === 'ENOENT') return { success: false, error: 'ffmpeg not found in PATH' }
    const tail = String(error.stderr || '(no stderr)').slice(-3000)
    return { success: false, error: `FFmpeg [${step}] rc=${error.code}: ${tail}` }
  } finally {
    releaseCpuSlot()
  }
}

async function runProbe(args, timeout = 30) {
  try {
    const result = await exec('ffprobe', args, timeout * 1000)
    return { success: true, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (error.killed || error.code === 'ETIMEDOUT') {
      return { success: false, error: 'ffprobe timed out' }
    }
    if (error.code === 'ENOENT') return { success: false, error: 'ffprobe not found in PATH' }
    return { success: false, error: String(error.stderr || error.message).slice(-2000) }
  }
}

function escapeDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
}

function resolveFont() {
  const windir = process.env.WINDIR || 'C:\\Windows'
  const candidates = [
    process.env.SF_FONT_PATH || '',
    path.join(__dirname, 'fonts', 'SFProText-Regular.ttf'),
    path.join(windir, 'Fonts', 'arialbd.ttf'),
    path.join(windir, 'Fonts', 'segoeuib.ttf'),
    path.join(windir, 'Fonts', 'arial.ttf'),
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
  ]
  return candidates.find(candidate => candidate && fs.existsSync(candidate)) || ''
}

function codePointLength(text) {
  return Array.from(text).length
}

function wrapText(text, maxNonSpace = 25, maxLines = 3) {
  const words = String(text || '').replace(/\n/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const lines = []
  let currentWords = []
  let currentLength = 0

  for (const word of words) {
    const wordLength = codePointLength(word.replace(/ /g, ''))
    if (currentWords.length && currentLength + wordLength > maxNonSpace) {
      lines.push(currentWords.join(' '))
      if (lines.length >= maxLines) break
      currentWords = [word]
      currentLength = wordLength
    } else {
      currentWords.push(word)
      currentLength += wordLength
    }
  }

  if (currentWords.length && lines.length < maxLines) lines.push(currentWords.join(' '))
  return lines
}

function normalizeHexColor(value, fallback = '#000000') {
  const raw = String(value || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw}`
  return fallback
}

function ffmpegColor(value) {
  return normalizeHexColor(value).replace('#', '0x')
}

async function probeVideo(filePath) {
  const result = await runProbe([
    '-v', 'quiet', '-print_format', 'json',
    '-show_streams', '-show_format', filePath,
  ])
  if (!result.success) return { success: false, error: result.error }

  try {
    const data = JSON.parse(result.stdout)
    const videoStream = (data.streams || []).find(stream => stream.codec_type === 'video')
    if (!videoStream) return { success: false, error: 'No video stream found' }
    const width = Number.parseInt(videoStream.width || 0, 10)
    const height = Number.parseInt(videoStream.height || 0, 10)
    let fps = 30.0
    try {
      const [num, den] = String(videoStream.r_frame_rate || '30/1').split('/')
      fps = Number(num) / Number(den)
    } catch {}
    const duration = Number.parseFloat((data.format || {}).duration || 0)
    const aspectRatio = height > 0 ? Number((width / height).toFixed(4)) : 1.0
    // A phone video can be stored sideways with a rotation tag, or with non-square pixels. Players
    // then show a frame of a different size than width x height, so anything placing a crop box on
    // the file as displayed needs to know (see detectAndCrop's `encode`).
    const rotateTag = Number.parseInt(videoStream.tags?.rotate || 0, 10) || 0
    const rotateSide = Number((videoStream.side_data_list || []).find(item => item.rotation != null)?.rotation || 0) || 0
    const rotation = ((Math.round(rotateTag || rotateSide) % 360) + 360) % 360
    const sar = String(videoStream.sample_aspect_ratio || '1:1')
    const squarePixels = ['1:1', '0:1', 'N/A', ''].includes(sar)
    return { success: true, width, height, fps, duration, aspect_ratio: aspectRatio, rotation, square_pixels: squarePixels, codec: String(videoStream.codec_name || '') }
  } catch (error) {
    return { success: false, error: `probe_video parse error: ${error.message}` }
  }
}

async function extractGrayFrame(inputPath, frameIndex, fps, width, height, threads = 1) {
  const timestamp = fps > 0 ? frameIndex / fps : 0
  try {
    const result = await exec('ffmpeg', [
      '-v', 'error',
      '-threads', String(threads),
      '-ss', String(timestamp),
      '-i', inputPath,
      '-frames:v', '1',
      // Downscale before the pixels ever reach JS. Motion bounds don't need full
      // resolution, and everything downstream of here is per-pixel work on the
      // single Node thread — at 1080x1920 the diff plus the 5x5 erode/dilate is
      // ~100M operations that block the event loop (which is why the API goes
      // sluggish mid-generation). The caller passes analysis-sized dimensions and
      // scales the resulting box back up.
      '-vf', `format=gray,scale=${width}:${height}:flags=fast_bilinear`,
      '-f', 'rawvideo',
      'pipe:1',
    ], 60000, 'buffer')
    const expected = width * height
    if (!Buffer.isBuffer(result.stdout) || result.stdout.length < expected) return null
    return new Uint8Array(result.stdout.subarray(0, expected))
  } catch {
    return null
  }
}

function buildIntegral(binary, width, height) {
  const stride = width + 1
  const integral = new Int32Array((width + 1) * (height + 1))
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0
    for (let x = 0; x < width; x += 1) {
      rowSum += binary[y * width + x]
      integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)] + rowSum
    }
  }
  return integral
}

function rectSum(integral, width, x0, y0, x1, y1) {
  const stride = width + 1
  return (
    integral[y1 * stride + x1]
    - integral[y0 * stride + x1]
    - integral[y1 * stride + x0]
    + integral[y0 * stride + x0]
  )
}

function erode5x5(binary, width, height) {
  const integral = buildIntegral(binary, width, height)
  const output = new Uint8Array(binary.length)
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      if (rectSum(integral, width, x - 2, y - 2, x + 3, y + 3) === 25) {
        output[y * width + x] = 1
      }
    }
  }
  return output
}

function dilate5x5(binary, width, height) {
  const integral = buildIntegral(binary, width, height)
  const output = new Uint8Array(binary.length)
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - 2)
    const y1 = Math.min(height, y + 3)
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - 2)
      const x1 = Math.min(width, x + 3)
      if (rectSum(integral, width, x0, y0, x1, y1) > 0) output[y * width + x] = 1
    }
  }
  return output
}

function findValidBounds(binary, width, height, minArea) {
  const visited = new Uint8Array(binary.length)
  const queue = new Int32Array(binary.length)
  let bounds = null

  for (let index = 0; index < binary.length; index += 1) {
    if (!binary[index] || visited[index]) continue
    let head = 0
    let tail = 0
    let area = 0
    let xMin = width
    let yMin = height
    let xMax = 0
    let yMax = 0
    queue[tail++] = index
    visited[index] = 1

    while (head < tail) {
      const current = queue[head++]
      const x = current % width
      const y = Math.trunc(current / width)
      area += 1
      xMin = Math.min(xMin, x)
      yMin = Math.min(yMin, y)
      xMax = Math.max(xMax, x + 1)
      yMax = Math.max(yMax, y + 1)

      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
          const neighbor = ny * width + nx
          if (binary[neighbor] && !visited[neighbor]) {
            visited[neighbor] = 1
            queue[tail++] = neighbor
          }
        }
      }
    }

    if (area > minArea) {
      if (!bounds) bounds = { xMin, yMin, xMax, yMax }
      else {
        bounds.xMin = Math.min(bounds.xMin, xMin)
        bounds.yMin = Math.min(bounds.yMin, yMin)
        bounds.xMax = Math.max(bounds.xMax, xMax)
        bounds.yMax = Math.max(bounds.yMax, yMax)
      }
    }
  }

  return bounds
}

// encode: false finds the crop box but doesn't apply it: the file is copied as it is and the box is
// returned (crop_x/crop_y/crop_w/crop_h), for callers that crop later in a render they do anyway.
// dryRun: only measure (outputPath is not used and nothing is copied), for "Run smart crop" on a clip that already exists (main.js).
async function detectAndCrop(inputPath, outputPath, probe, { encode = true, skip = false, dryRun = false } = {}) {
  const fullW = probe.width || 0
  const fullH = probe.height || 0
  // Twitch frames the picture itself from a camera box found on the whole frame, so it skips the motion-box crop and the file stays whole.
  // (R162: Speaker follow and the Podcast split are cropped first, like Meme, and then reframe the cropped picture.)
  if (skip) {
    fs.copyFileSync(inputPath, outputPath)
    return { success: true, cropped: false, crop_w: fullW, crop_h: fullH, crop_detection: 'skipped' }
  }
  let cropX = 0
  let cropY = 0
  let cropW = fullW
  let cropH = fullH
  let cropped = false
  // Tracks WHY cropping did or didn't happen, separately from the boolean.
  // "no motion found" and "detection degraded under CPU contention" used to
  // both collapse to success:true, cropped:false — indistinguishable from each
  // other and from a video that genuinely didn't need cropping. Stored on the
  // clip below so a run of 'degraded' results is visible in the data itself
  // instead of needing another investigation round.
  let cropStatus = 'no_motion'

  try {
    // Analyse at a fraction of the resolution. The per-pixel cost below is what
    // dominates crop detection, and it all runs synchronously on the Node thread;
    // at ~320px wide it is roughly an eleventh of the work of full frames, for a
    // box whose edges only need to be accurate to a few pixels before rounding.
    const ANALYSIS_WIDTH = 320
    const analysisW = Math.max(2, Math.min(fullW, ANALYSIS_WIDTH) & ~1)
    const analysisH = Math.max(2, Math.round(fullH * (analysisW / fullW)) & ~1)

    const totalFrames = Math.trunc((probe.duration || 0) * (probe.fps || 0)) || 300
    const step = Math.max(1, Math.trunc(totalFrames / 15))
    const frames = []

    // Up to 15 single-frame grabs (a fast seek, one frame, scaled to 320px): seconds of
    // work. They used to wait for a CPU slot, which meant queueing behind other
    // clips' Whisper runs and encodes: on the busy server the video chain spent ~100 s here
    // before the crop encode even started. No slot now; the usual share of the cores for decoding
    // (one thread was 2.5x slower on a long-GOP phone video), and the 60 s timeout plus one retry
    // still cover a grab that loses out on a loaded box.
    const samplingStartedAt = Date.now()
    const samplingThreads = heavyJobThreads()
    let timedOutFrames = 0
    for (let frameIndex = 0; frameIndex < totalFrames && frames.length < 15; frameIndex += step) {
      let frame = await extractGrayFrame(inputPath, frameIndex, probe.fps || 30, analysisW, analysisH, samplingThreads)
      // A failed extraction under contention is almost always the 60s timeout,
      // not a real decode error — one retry costs little against what used to
      // be total silence.
      if (!frame) frame = await extractGrayFrame(inputPath, frameIndex, probe.fps || 30, analysisW, analysisH, samplingThreads)
      if (frame) frames.push(frame)
      else timedOutFrames += 1
    }
    console.log(`[repurpose_v2] Crop detection sampled ${frames.length} frames in ${Date.now() - samplingStartedAt}ms`)

    if (frames.length < 2) {
      cropStatus = 'degraded'
      console.warn(`[repurpose_v2] crop detection degraded: only ${frames.length}/15 sample frames usable (${timedOutFrames} timed out even after retry) — skipping crop`)
    }

    if (frames.length >= 2) {
      const maxDiff = new Uint8Array(analysisW * analysisH)
      for (let frameIndex = 0; frameIndex < frames.length - 1; frameIndex += 1) {
        const first = frames[frameIndex]
        const second = frames[frameIndex + 1]
        for (let index = 0; index < maxDiff.length; index += 1) {
          const diff = Math.abs(first[index] - second[index])
          if (diff > maxDiff[index]) maxDiff[index] = diff
        }
      }

      const threshold = new Uint8Array(maxDiff.length)
      for (let index = 0; index < maxDiff.length; index += 1) {
        if (maxDiff[index] > 30) threshold[index] = 1
      }
      const opened = dilate5x5(erode5x5(threshold, analysisW, analysisH), analysisW, analysisH)
      const bounds = findValidBounds(opened, analysisW, analysisH, analysisW * analysisH * 0.01)

      if (bounds) {
        // Cut exactly on the detected edge — no margin in either direction.
        // Shrinking the box (what this used to do, by 3% a side) slices into the
        // picture; growing it leaves a strip of background above and below. Both
        // were reported.
        //
        // Landing exactly on the measured edge is not the same as landing on the
        // real one. Detection runs at ANALYSIS_WIDTH, so one analysis pixel is
        // several real pixels (3.375 of them on a 1080-wide frame), and the edge
        // analysis pixel is only PARTLY content — which is how a thin strip of
        // background kept surviving on random edges.
        //
        // In analysis space the content spans [xMin, xMax); only [xMin+1, xMax-1)
        // is certainly all content. Scaling that inner interval insets by exactly
        // one analysis pixel a side: ~4px at 1080x1920, or 0.37%. The 3% inset
        // that caused the over-cropping complaint was ~32px a side and arbitrary;
        // this is the measurement resolution itself, and it is the difference
        // between "might include background" and "cannot".
        const scaleX = fullW / analysisW
        const scaleY = fullH / analysisH
        const left = Math.ceil((bounds.xMin + 1) * scaleX)
        const top = Math.ceil((bounds.yMin + 1) * scaleY)
        const right = Math.floor((bounds.xMax - 1) * scaleX)
        const bottom = Math.floor((bounds.yMax - 1) * scaleY)
        cropX = Math.max(0, Math.min(fullW, left))
        cropY = Math.max(0, Math.min(fullH, top))
        cropW = Math.max(2, Math.min(fullW - cropX, right - cropX))
        cropH = Math.max(2, Math.min(fullH - cropY, bottom - cropY))
        // Tentative — the tolerance check below overwrites this to 'cropped' if
        // the box actually clears it, or leaves it as-is if the found box was
        // too close to full-frame to bother cropping.
        cropStatus = 'within_tolerance'
      }
    }
  } catch (error) {
    cropStatus = 'error'
    console.error('[repurpose_v2] crop detect failed:', error)
  }

  // Crop when the detected content is meaningfully smaller than the frame in
  // EITHER direction. This used to require the width to shrink, so a full-width
  // vertical video — the common case here — only ever got cropped as a side
  // effect of the old inward padding artificially narrowing the box. Note this
  // is judged on the crop box itself, which is safe only because no margin is
  // applied above: growing the box before this check would push it toward the
  // full frame and silently disable cropping.
  const toleranceW = fullW * 0.05
  const toleranceH = fullH * 0.05
  const shrinksWidth = (fullW - cropW) > toleranceW
  const shrinksHeight = (fullH - cropH) > toleranceH
  if (cropW <= fullW && cropH <= fullH && (shrinksWidth || shrinksHeight)) {
    // yuv420p needs even numbers, and it does not care which way they are
    // reached — but the picture does. Sizes round DOWN and offsets round UP, so
    // every adjustment moves the window further inside the content.
    //
    // The offsets used to round down too (`cropX -= cropX % 2`), which shoves the
    // window outward: an odd cropX pulled a 1px column of background in on the
    // left and dropped a column of picture on the right. Offsets are odd about
    // half the time, per axis, independently — which is exactly why the strip
    // looked random and could appear on two edges at once.
    cropX += cropX % 2
    cropY += cropY % 2
    cropW -= cropW % 2
    cropH -= cropH % 2
    // Moving the offsets in can push the far edge past the frame, so re-clamp.
    cropW = Math.max(2, Math.min(cropW, fullW - cropX) & ~1)
    cropH = Math.max(2, Math.min(cropH, fullH - cropY) & ~1)
    cropped = true
    cropStatus = 'cropped'
  }

  if (cropped && !encode) {
    if (!dryRun) fs.copyFileSync(inputPath, outputPath)
    return { success: true, cropped: true, encoded: false, crop_x: cropX, crop_y: cropY, crop_w: cropW, crop_h: cropH, crop_detection: cropStatus }
  }

  if (cropped) {
    const result = await run([
      '-i', inputPath,
      '-vf', `crop=${cropW}:${cropH}:${cropX}:${cropY}`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
      '-c:a', 'aac', '-b:a', '160k',
      '-movflags', '+faststart',
      outputPath,
    ], 'detect_and_crop')
    if (!result.success) return result
    return { success: true, cropped: true, crop_w: cropW, crop_h: cropH, crop_detection: cropStatus }
  }

  if (!dryRun) fs.copyFileSync(inputPath, outputPath)
  return { success: true, cropped: false, crop_w: fullW, crop_h: fullH, crop_detection: cropStatus }
}

async function composeCanvas(
  croppedPath,
  outputPath,
  outputRatio,
  backgroundType,
  blurOpacity,
  backgroundColor = '#000000',
) {
  const [tw, th] = RATIO_DIMS[outputRatio] || [1080, 1920]

  if (['black', 'white', 'custom'].includes(backgroundType)) {
    const color = backgroundType === 'custom'
      ? ffmpegColor(backgroundColor)
      : (backgroundType === 'black' ? 'black' : 'white')
    const filterComplex = (
      `[0:v]scale=${tw}:${th}:force_original_aspect_ratio=decrease,`
      + `pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:color=${color}[out]`
    )
    return run([
      '-i', croppedPath,
      '-filter_complex', filterComplex,
      '-map', '[out]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
      '-c:a', 'aac', '-b:a', '160k',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outputPath,
    ], 'compose_canvas_solid')
  }

  if (backgroundType === 'blur') {
    // Blur strength scales with the chosen intensity (0..1) so the slider actually
    // changes how strong the blur looks. A higher cap keeps it visibly effective.
    const intensity = Math.max(0.0, Math.min(1.0, blurOpacity))
    const sigma = Math.max(8, Math.round(intensity * 60))
    let bgChain = (
      `[0:v]scale=${tw}:${th}:force_original_aspect_ratio=increase,`
      + `crop=${tw}:${th},`
      + `gblur=sigma=${sigma}`
    )
    // Subtle darkening that also grows with the intensity value.
    const darken = intensity * 0.35
    if (darken > 0.0) {
      bgChain += `,drawbox=x=0:y=0:w=iw:h=ih:color=black@${darken.toFixed(3)}:t=fill`
    }
    bgChain += '[bg]'
    const fgChain = (
      `[0:v]scale=${tw}:${th}:force_original_aspect_ratio=decrease,`
      + `pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:color=black@0[fg]`
    )
    return run([
      '-i', croppedPath,
      '-filter_complex', `${bgChain};${fgChain};[bg][fg]overlay=(W-w)/2:(H-h)/2[out]`,
      '-map', '[out]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
      '-c:a', 'aac', '-b:a', '160k',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outputPath,
    ], 'compose_canvas_blur')
  }

  return { success: false, error: `Unknown background_type: '${backgroundType}'` }
}

async function extractAnalysisFrame(videoPath, outputFramePath, seekSecs = 1.0) {
  const result = await run([
    '-ss', String(seekSecs),
    '-i', videoPath,
    '-vframes', '1',
    '-q:v', '2',
    outputFramePath,
  ], 'extract_analysis_frame')
  if (result.success && !fs.existsSync(outputFramePath)) {
    return run([
      '-i', videoPath, '-vframes', '1', '-q:v', '2', outputFramePath,
    ], 'extract_analysis_frame_fallback')
  }
  return result
}

function textColorForBackground(backgroundType, backgroundColor) {
  if (backgroundType === 'white') return { text: 'black', border: 'white', shadow: 'white' }
  if (backgroundType === 'custom') {
    const hex = normalizeHexColor(backgroundColor, '#000000').replace('#', '')
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return luminance > 0.55
      ? { text: 'black', border: 'white', shadow: 'white' }
      : { text: 'white', border: 'black', shadow: 'black' }
  }
  return { text: 'white', border: 'black', shadow: 'black' }
}

async function renderOverlayText(canvasPath, outputPath, overlayText, canvasW, canvasH, backgroundType = 'black', backgroundColor = '#000000') {
  const text = String(overlayText || '').trim()
  if (!text) {
    fs.copyFileSync(canvasPath, outputPath)
    return { success: true }
  }

  const fontSize = Math.max(42, Math.min(120, Math.trunc(canvasW * 0.055)))
  const lineSpacing = Math.max(8, Math.trunc(fontSize * 0.22))
  const lines = wrapText(text)
  if (!lines.length) {
    fs.copyFileSync(canvasPath, outputPath)
    return { success: true }
  }

  const { text: fontColor, border: borderColor, shadow: shadowColor } = textColorForBackground(backgroundType, backgroundColor)
  const fontPath = resolveFont()
  const sideMargin = 24
  const blockHeight = lines.length * fontSize + Math.max(0, lines.length - 1) * lineSpacing
  const baseY = Math.max(sideMargin, canvasH - blockHeight - 20)
  const filterParts = []
  let current = '[0:v]'

  for (let index = 0; index < lines.length; index += 1) {
    const escaped = escapeDrawtext(lines[index])
    const lineY = baseY + index * (fontSize + lineSpacing)
    const nextLabel = `[txt${index}]`
    let draw = (
      `${current}drawtext=`
      + `text='${escaped}':`
      + 'x=(w-text_w)/2:'
      + `y=${lineY}:`
      + `fontsize=${fontSize}:`
      + `fontcolor=${fontColor}:`
      + `borderw=4:bordercolor=${borderColor}@0.95:`
      + `shadowx=3:shadowy=3:shadowcolor=${shadowColor}@0.90`
    )
    if (fontPath) draw += `:fontfile='${escapeDrawtext(fontPath)}'`
    draw += nextLabel
    filterParts.push(draw)
    current = nextLabel
  }

  return run([
    '-i', canvasPath,
    '-filter_complex', filterParts.join(';'),
    '-map', current,
    '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-c:a', 'aac', '-b:a', '160k',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outputPath,
  ], 'render_overlay_text')
}

// Small bottom-center brand/name watermark — sits right at the bottom edge of the
// frame (a much smaller strip than the main overlay/hook text), single line only.
// watermarkScale is a user-controlled multiplier (~0.7-1.6, 1.0 = default) on top
// of the canvas-proportional base size.
async function renderWatermarkText(canvasPath, outputPath, watermarkText, canvasW, canvasH, backgroundType = 'black', backgroundColor = '#000000', contentBottomMargin = 0, watermarkColor = '#ffffff', watermarkScale = 1) {
  const text = String(watermarkText || '').trim()
  if (!text) {
    fs.copyFileSync(canvasPath, outputPath)
    return { success: true }
  }

  const scale = Math.max(0.6, Math.min(1.8, Number(watermarkScale) || 1))
  const fontSize = Math.round(Math.max(26, Math.min(48, canvasW * 0.032)) * scale)
  const fontColor = normalizeHexColor(watermarkColor, '#ffffff')
  const fontPath = resolveFont()
  // contentBottomMargin accounts for any letterbox/pillarbox padding beneath the
  // actual video content (see call site) so the text hugs the video, not the canvas.
  const bottomMargin = Math.trunc(canvasH * 0.015) + 8 + Math.max(0, Math.trunc(contentBottomMargin))
  const escaped = escapeDrawtext(text.replace(/\n/g, ' ').trim())

  // Flat fill, no border, no shadow — same plain style as the main overlay/hook text
  // in the editor. A stroke fused letters into a blob at these sizes, and a shadow
  // read as a second ghosted copy of the text behind it.
  let draw = (
    '[0:v]drawtext='
    + `text='${escaped}':`
    + 'x=(w-text_w)/2:'
    + `y=h-text_h-${bottomMargin}:`
    + `fontsize=${fontSize}:`
    + `fontcolor=${fontColor}`
  )
  if (fontPath) draw += `:fontfile='${escapeDrawtext(fontPath)}'`
  draw += '[out]'

  return run([
    '-i', canvasPath,
    '-filter_complex', draw,
    '-map', '[out]',
    '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-c:a', 'aac', '-b:a', '160k',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outputPath,
  ], 'render_watermark_text')
}

async function applyLogo(videoPath, logoPath, outputPath, canvasW, canvasH) {
  const logoSize = Math.trunc(canvasW * 0.10)
  const padding = Math.trunc(canvasW * 0.05)
  return run([
    '-i', videoPath,
    '-i', logoPath,
    '-filter_complex', `[1:v]scale=${logoSize}:-1[logo];[0:v][logo]overlay=W-w-${padding}:${padding}[out]`,
    '-map', '[out]',
    '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-c:a', 'aac', '-b:a', '160k',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outputPath,
  ], 'apply_logo')
}

async function freshenVideo(inputPath, outputPath) {
  // Makes each export slightly unique (so re-uploads aren't flagged as duplicate)
  // WITHOUT degrading visible quality. We keep only imperceptible tweaks:
  // a tiny speed change, a subtle color/hue shift, stripped metadata, and a
  // gentle sharpen. The old noise + 4% zoom-crop passes were removed because
  // they blurred the frame and softened the burned-in text.
  const vf = [
    'setpts=0.985*PTS',
    'eq=brightness=0.015:contrast=1.02:saturation=1.03',
    'hue=h=2',
    'unsharp=3:3:0.4',
  ].join(',')
  const af = 'atempo=1.015,asetrate=44100*0.995,aresample=44100'
  return run([
    '-i', inputPath,
    '-vf', vf,
    '-af', af,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-g', '48',
    '-c:a', 'aac', '-b:a', '160k',
    '-pix_fmt', 'yuv420p',
    '-map_metadata', '-1',
    '-movflags', '+faststart',
    outputPath,
  ], 'freshen_video')
}

module.exports = {
  RATIO_DIMS,
  escapeDrawtext,
  resolveFont,
  wrapText,
  normalizeHexColor,
  ffmpegColor,
  probeVideo,
  detectAndCrop,
  composeCanvas,
  extractAnalysisFrame,
  renderOverlayText,
  renderWatermarkText,
  applyLogo,
  freshenVideo,
}
