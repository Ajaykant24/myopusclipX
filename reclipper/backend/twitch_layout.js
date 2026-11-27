// The Twitch format, cut by Shortify's gaming layout (shortify/twitch_cut.py, a copy of Shortify's
// backend/src/media/gaming_layout.py): it finds the streamer's webcam (bordered, borderless or keyed out),
// the game's HUD (minimap, health, ammo, kill feed) and the cutscenes, and returns one ffmpeg filter graph
// that reads [0:v] and ends in [vout] at 1080x1920:
//   - stack / side / automatic -> camera panel on top, gameplay below, HUD cut-outs pasted back inside the frame
//   - circle                   -> full-screen gameplay with a round webcam in a top corner
//   - rounded                  -> full-screen gameplay with a square webcam in a top corner
// Spans where the stream shows something else (full-screen camera, cutscene) switch to a full-height crop on
// the exact frame. Analysis takes a few seconds per clip and is cached next to the clip file.
// Best effort: any failure returns null and the caller keeps its regular crop.
const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')

const PYTHON = process.env.SHORTIFY_PYTHON || process.env.CAPTION_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const SCRIPT = path.join(__dirname, 'shortify', 'twitch_cut.py')
const TIMEOUT_MS = Number(process.env.SHORTIFY_TIMEOUT_MS) || 5 * 60 * 1000
const CORNERS = ['auto', 'top_left', 'top_right', 'bottom_left', 'bottom_right']
const CACHE_VERSION = 1

// Reclipper's Twitch layout names -> Shortify's camera styles.
function camStyle(twitch) {
  const variant = twitch && twitch.variant
  if (variant === 'circle') return 'circle'
  if (variant === 'rounded' || variant === 'square') return 'square'
  return 'split'
}

function corner(twitch) {
  const value = twitch && (twitch.corner || twitch.facecam_preset)
  return CORNERS.includes(value) ? value : 'auto'
}

const pending = new Map()   // one analysis per file and style at a time

function cachePath(filePath, style, where) {
  return `${filePath}.shortify-${style}-${where}.json`
}

function runCut(filePath, style, where) {
  return new Promise(resolve => {
    execFile(PYTHON, [SCRIPT, filePath, '--style', style, '--corner', where], { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (stderr) for (const line of String(stderr).split(/\r?\n/)) if (line.startsWith('[shortify]')) console.log(line)
      if (error) {
        console.warn(`[twitch] Shortify cut failed for ${path.basename(filePath)}: ${error.message}`)
        resolve(null)
        return
      }
      try {
        const lines = String(stdout).trim().split(/\r?\n/)
        resolve(JSON.parse(lines[lines.length - 1]))
      } catch (parseError) {
        console.warn(`[twitch] Shortify returned no plan for ${path.basename(filePath)}: ${parseError.message}`)
        resolve(null)
      }
    })
  })
}

// The Shortify plan for this clip, or null (not a streamer / gameplay clip, or the analysis failed).
async function plan(filePath, twitch) {
  const style = camStyle(twitch)
  const where = corner(twitch)
  let stat
  try { stat = fs.statSync(filePath) } catch { return null }
  const stamp = `${CACHE_VERSION}:${stat.size}:${Math.round(stat.mtimeMs)}`
  const cache = cachePath(filePath, style, where)
  try {
    const saved = JSON.parse(fs.readFileSync(cache, 'utf8'))
    if (saved.stamp === stamp) return saved.result && saved.result.ok ? saved.result : null
  } catch { /* not analysed yet */ }
  const key = `${filePath}|${style}|${where}`
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const started = Date.now()
      const result = await runCut(filePath, style, where)
      console.log(`[twitch] ${path.basename(filePath)} style=${style} corner=${where}: ${result && result.ok ? 'streamer layout' : `regular crop (${(result && result.reason) || 'failed'})`} in ${((Date.now() - started) / 1000).toFixed(1)}s`)
      if (result) { try { fs.writeFileSync(cache, JSON.stringify({ stamp, result })) } catch { /* cache is optional */ } }
      return result
    })().finally(() => pending.delete(key)))
  }
  const result = await pending.get(key)
  return result && result.ok ? result : null
}

// The plan's filter graph reading `src` and ending in `outLabel`, at the export size `out` ({w, h}).
function buildGraph(cut, src, out, outLabel = '[composite]') {
  let graph = String(cut.video_filter || '')
  if (!graph.startsWith('[0:v]') || !graph.endsWith('[vout]')) throw new Error('unexpected Shortify filter graph')
  graph = src + graph.slice('[0:v]'.length, -'[vout]'.length)
  if (out && (out.w !== 1080 || out.h !== 1920)) {
    return `${graph}[tw_v];[tw_v]scale=${out.w}:${out.h}:force_original_aspect_ratio=increase,crop=${out.w}:${out.h},setsar=1,format=yuv420p${outLabel}`
  }
  return `${graph},format=yuv420p${outLabel}`
}

// What the clip record keeps (`clip.twitch`): the layout choice plus what Shortify found, for the editor and logs.
function clipInfo(twitch, cut) {
  const g = (cut && cut.gaming) || {}
  return {
    ...(twitch || {}),
    engine: 'shortify',
    style: camStyle(twitch),
    ...(cut ? {
      found: true,
      cam_source: g.facecam || null,
      cam_panel: g.facecam_panel || null,
      gameplay: g.gameplay || null,
      hud: Array.isArray(g.hud) ? g.hud.length : 0,
      caption_y: cut.caption_y,
      hook_y: cut.hook_center_y ?? null,
      split: g.facecam_panel && !['circle', 'square'].includes(g.cam_style) ? g.facecam_panel[3] / 1920 : 0,
    } : { found: false }),
  }
}

module.exports = { plan, buildGraph, camStyle, clipInfo }
