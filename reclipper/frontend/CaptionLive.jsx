// The editor's live subtitle preview (Round 122, lightened in Round 124): the same .ass file the download
// burns in (built by the server at 1080x1920), drawn by libass compiled to WebAssembly (JASSUB) on a canvas
// over the stage and timed from the stage video. So what the Subtitles tab shows is what the export draws.
//
// Light on phones: it only exists while the Subtitles tab is open (the editor passes `enabled`), starts after
// the video is ready and the page is idle, loads only the fonts the template uses, renders once per decoded
// video frame (none while paused), caps the render size, and shifts the clock a little to cancel the
// worker's delay so a word shows when it is spoken.
import { size as canvasSize } from './canvas'
import { useEffect, useRef, useState } from 'react'
import { api, API_BASE } from './lib/client'
import { captionKitPayload } from './captionKit'
import catalog from './captionTemplates.json'

const EMPTY_ASS = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`


// Frames are drawn this much "ahead" of the video's clock: the worker draws asynchronously, so without it a
// word lands a few frames after it is spoken.
const TIME_AHEAD = 0.03
// The canvas never renders taller than this (a phone's 3x pixel ratio would otherwise mean a 2000 px canvas).
const MAX_RENDER_HEIGHT = 960

// Fonts by the family name the .ass asks for, fetched only when a template needs one.
const AVAILABLE_FONTS = Object.fromEntries(Object.entries(catalog.fontFamilies).map(([family, file]) => [family.toLowerCase(), `/caption-fonts/${file}`]))

// The subtitle files already fetched on this page, by clip + look + size (+ the clip's redo counter): going back to a look, or to the editor's
// other tabs, shows it at once instead of asking the server again.
const assCache = new Map()

export default function CaptionLive({ videoRef, clipId, kit, enabled, videoReady = true, width, height, canvasId = '9:16', refresh = 0 }) {
  const canvasRef = useRef(null)
  const frameRef = useRef(canvasSize(canvasId))   // the subtitle frame = the clip's output size
  frameRef.current = canvasSize(canvasId)
  const jassubRef = useRef(null)
  const dirtyRef = useRef(true)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState('') // '' | 'loading' | message
  const [emoji, setEmoji] = useState([])        // the automatic emoji pictures of this look (1080 x 1920 coordinates)
  const [time, setTime] = useState(0)
  const [attempt, setAttempt] = useState(0)     // bumps after a failed request: the file is asked for again after a pause (it may just be the words still being made)
  const kitKey = JSON.stringify(captionKitPayload(kit))

  // The renderer: created when the tab is open and the video is ready, torn down when either stops being true.
  useEffect(() => {
    if (!enabled || !videoReady || !canvasRef.current) return undefined
    let cancelled = false
    let instance = null
    let stopLoop = () => {}
    const start = async () => {
      try {
        const { default: JASSUB } = await import('jassub')
        if (cancelled || !canvasRef.current) return
        instance = new JASSUB({
          canvas: canvasRef.current,
          subContent: EMPTY_ASS,
          availableFonts: AVAILABLE_FONTS,
          queryFonts: false,
          maxRenderHeight: MAX_RENDER_HEIGHT,
        })
        await instance.ready
        if (cancelled) { instance.destroy(); return }
        jassubRef.current = instance
        stopLoop = startFrameLoop(videoRef, jassubRef, dirtyRef, frameRef)
        setReady(true)
      } catch (error) {
        if (!cancelled) setStatus(`Live subtitle preview isn't available in this browser (${error?.message || 'error'}). The download still has the subtitles.`)
      }
    }
    // After the page has had a moment to load the clip.
    const idle = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(start, { timeout: 1500 })
      : window.setTimeout(start, 400)
    return () => {
      cancelled = true
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle)
      else window.clearTimeout(idle)
      stopLoop()
      jassubRef.current = null
      setReady(false)
      if (instance) { try { instance.destroy() } catch { /* already gone */ } }
    }
  }, [enabled, videoReady, videoRef])

  // The subtitle file for this clip and look: from the page's cache at once, else fetched (the first one without a pause, later looks after a
  // short one). A failed request is retried by itself after a growing pause, so a slow first transcription never leaves the video bare.
  useEffect(() => {
    if (!enabled || !ready || !clipId) return undefined
    let cancelled = false
    const key = `${clipId}|${canvasId}|${refresh}|${kitKey}`
    const show = async data => {
      if (cancelled || !jassubRef.current) return
      await jassubRef.current.renderer.setTrack(data.ass)
      setEmoji(Array.isArray(data.emoji) ? data.emoji : [])
      dirtyRef.current = true
      // The video may be paused (nothing then asks for a new picture): draw the subtitles of the current moment right away.
      const video = videoRef.current
      if (video && jassubRef.current) {
        dirtyRef.current = false
        jassubRef.current.manualRender({ mediaTime: (video.currentTime || 0) + TIME_AHEAD, width: frameRef.current.w, height: frameRef.current.h, expectedDisplayTime: performance.now() }, true)?.catch?.(() => {})
      }
      setStatus(data.words ? '' : 'No speech was found in this clip, so there are no subtitles to show.')
    }
    const cached = assCache.get(key)
    if (cached) { show(cached).catch(() => {}); return () => { cancelled = true } }
    const timer = setTimeout(async () => {
      setStatus('loading')
      try {
        const { data } = await api.post(`/clips/${clipId}/captions/ass`, { caption_kit: JSON.parse(kitKey), ...(canvasId === '9:16' ? {} : { canvas: canvasId }) }, { timeout: 120000 })
        if (data.words) assCache.set(key, data)          // an empty answer is asked again next time (the words may not be ready yet)
        await show(data)
      } catch (error) {
        if (cancelled) return
        setStatus(`${error?.response?.data?.detail || error?.message || 'Could not load the subtitles'} Trying again…`)
        retryTimer = setTimeout(() => { if (!cancelled) setAttempt(count => count + 1) }, Math.min(10000, 1500 * 2 ** Math.min(attempt, 3)))
      }
    }, attempt === 0 ? 120 : 0)
    let retryTimer = 0
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(retryTimer) }
  }, [enabled, ready, clipId, kitKey, canvasId, refresh, attempt])

  // The emoji pictures follow the video's time (about 15 times a second, only while there are any).
  useEffect(() => {
    if (!enabled || !emoji.length) return undefined
    const video = videoRef.current
    if (!video) return undefined
    const tick = () => setTime(video.currentTime)
    const timer = window.setInterval(tick, 66)
    tick()
    return () => window.clearInterval(timer)
  }, [enabled, emoji, videoRef])

  if (!enabled) return null
  const scale = width / canvasSize(canvasId).w
  return (
    <>
      {emoji.filter(item => time >= item.start && time <= item.end).map(item => {
        const rise = Math.max(0, 1 - (time - item.start) / 0.15) * item.size * 0.18
        const fade = Math.min(1, (time - item.start) / 0.1, (item.end - time) / 0.15)
        return (
          <img
            key={`${item.file}-${item.start}`}
            src={`${API_BASE}caption-emoji/${item.file}`}
            alt=""
            aria-hidden="true"
            style={{ position: 'absolute', left: (item.x - item.size / 2) * scale, top: (item.y - item.size / 2 + rise) * scale, width: item.size * scale, height: item.size * scale, opacity: Math.max(0, fade), pointerEvents: 'none', zIndex: 30 }}
          />
        )
      })}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: 'absolute', left: 0, top: 0, width, height, pointerEvents: 'none', zIndex: 30, borderRadius: 24 }}
      />
      {status ? (
        <div style={{ position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 31, fontSize: 11, lineHeight: 1.3, color: '#fff', background: 'rgba(0,0,0,0.6)', borderRadius: 8, padding: '6px 8px', pointerEvents: 'none' }}>
          {status === 'loading' ? 'Loading subtitles…' : status}
        </div>
      ) : null}
    </>
  )
}

// One render per decoded video frame (requestVideoFrameCallback), a repaint when the video is sought, and
// nothing while the page is hidden. Falls back to a ~30 fps timer where rVFC isn't available.
function startFrameLoop(videoRef, jassubRef, dirtyRef, frameRef) {
  let stopped = false
  let handle = 0
  let usingRvfc = false
  const draw = (time, repaint) => {
    const instance = jassubRef.current
    if (!instance || document.hidden) return
    instance.manualRender({ mediaTime: (time || 0) + TIME_AHEAD, width: frameRef.current.w, height: frameRef.current.h, expectedDisplayTime: performance.now() }, repaint).catch(() => {})
  }
  const onVideoFrame = (_now, meta) => {
    if (stopped) return
    const video = videoRef.current
    if (video) {
      draw(meta?.mediaTime ?? video.currentTime, dirtyRef.current)
      dirtyRef.current = false
      handle = video.requestVideoFrameCallback(onVideoFrame)
    }
  }
  const video = videoRef.current
  const repaintNow = () => { const v = videoRef.current; if (v) { dirtyRef.current = false; draw(v.currentTime, true) } }
  if (video && typeof video.requestVideoFrameCallback === 'function') {
    usingRvfc = true
    handle = video.requestVideoFrameCallback(onVideoFrame)
    // A paused video makes no frames: repaint on seek and when a new subtitle track arrives.
    video.addEventListener('seeked', repaintNow)
    video.addEventListener('pause', repaintNow)
  }
  // Pick up a new subtitle track while the video is paused, and drive the fallback timer.
  const timer = window.setInterval(() => {
    if (stopped) return
    const v = videoRef.current
    if (!v) return
    if (dirtyRef.current) { dirtyRef.current = false; draw(v.currentTime, true) } else if (!usingRvfc && !v.paused) draw(v.currentTime, false)
  }, usingRvfc ? 200 : 33)
  return () => {
    stopped = true
    window.clearInterval(timer)
    const v = videoRef.current
    if (v && usingRvfc) {
      try { v.cancelVideoFrameCallback(handle) } catch { /* gone */ }
      v.removeEventListener('seeked', repaintNow)
      v.removeEventListener('pause', repaintNow)
    }
  }
}
