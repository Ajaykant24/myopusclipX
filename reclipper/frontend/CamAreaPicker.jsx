// R150: pick the Twitch camera area (and the gameplay area) on the FULL source frame, so the streamer can see exactly what the
// top panel will show and keep the chat out of it. Two rectangles: the camera (orange, locked to the top panel's shape, drag it
// or its corner) and the gameplay (blue, drag it or its corner to zoom). The editor's stage keeps showing the live result.
import { useCallback, useEffect, useRef, useState } from 'react'
import { sanitizeTwitch } from './twitchLayout.js'
import { camRect, splitAspects, framePoint, gameRect, moveCamBox, moveGame, panelRects, resizeBoxToAspect, resizeCamBox, resizeGame } from './camAreaMath.js'
import { sanitizeSplit } from './splitLayout.js'

const HANDLE = 26

function Rect({ rect, color, label, onDragStart, onResizeStart }) {
  return (
    <div
      onPointerDown={onDragStart}
      style={{
        position: 'absolute', left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%`,
        border: `2px solid ${color}`, boxShadow: `0 0 0 1px rgba(0,0,0,.55), inset 0 0 0 1px rgba(0,0,0,.35)`, background: `${color}22`,
        touchAction: 'none', cursor: 'move', boxSizing: 'border-box',
      }}
    >
      <span style={{ position: 'absolute', left: 4, top: 2, fontSize: 11, fontWeight: 700, color: '#fff', textShadow: '0 1px 2px #000', pointerEvents: 'none' }}>{label}</span>
      <div
        onPointerDown={onResizeStart}
        aria-label={`Resize ${label}`}
        style={{ position: 'absolute', right: -2, bottom: -2, width: HANDLE, height: HANDLE, background: color, border: '2px solid #fff', borderRadius: 6, touchAction: 'none', cursor: 'nwse-resize' }}
      />
    </div>
  )
}

// mode 'duo' (Podcast split): `twitch` carries the split settings ({ a, b, swap }); the two rectangles are the TOP and BOTTOM panels,
// and onChange receives { top, bottom } boxes ([x, y, w, h]).
export default function CamAreaPicker({ twitch, onChange, onReset, srcW, srcH, videoUrl, posterUrl, startTime = 0, notFound = false, mode = 'twitch', canvasId }) {
  const frameRef = useRef(null)
  const videoRef = useRef(null)
  const dragRef = useRef(null)
  const [ready, setReady] = useState(false)
  const duo = mode === 'duo'
  const settings = duo ? sanitizeSplit(twitch) : sanitizeTwitch(twitch)
  const panels = duo ? panelRects(settings, srcW, srcH, canvasId) : null
  const cam = duo ? panels.top : camRect(settings, srcW, srcH, canvasId)
  const game = duo ? panels.bottom : gameRect(settings, srcW, srcH, canvasId)
  const pip = !duo && (settings.variant === 'circle' || settings.variant === 'rounded')
  const side = !duo && settings.variant === 'side'

  useEffect(() => {
    const video = videoRef.current
    if (!video) return undefined
    const seek = () => { try { video.currentTime = Math.max(0, startTime) } catch { /* not seekable yet */ } setReady(true) }
    video.addEventListener('loadedmetadata', seek)
    return () => video.removeEventListener('loadedmetadata', seek)
  }, [startTime, videoUrl])

  const begin = useCallback((event, kind) => {
    event.preventDefault()
    event.stopPropagation()
    const frame = frameRef.current
    if (!frame) return
    const target = event.currentTarget
    try { target.setPointerCapture?.(event.pointerId) } catch { /* unsupported */ }
    const rect = frame.getBoundingClientRect()
    const start = framePoint(event.clientX, event.clientY, rect)
    dragRef.current = { kind, start, base: settings, pointerId: event.pointerId }
    const move = ev => {
      if (ev.pointerId !== dragRef.current?.pointerId) return
      const now = framePoint(ev.clientX, ev.clientY, frame.getBoundingClientRect())
      const { base } = dragRef.current
      const dx = now.fx - start.fx
      const dy = now.fy - start.fy
      if (duo) {
        const rects = panelRects(base, srcW, srcH, canvasId)
        const aspects = splitAspects(canvasId)
        const boxOf = r => [r.x, r.y, r.w, r.h]
        const top = boxOf(rects.top)
        const bottom = boxOf(rects.bottom)
        if (kind === 'cam-move') onChange({ top: moveCamBox(top, dx, dy), bottom })
        else if (kind === 'cam-size') onChange({ top: resizeBoxToAspect(top, now.fx, now.fy, aspects.a, srcW, srcH), bottom })
        else if (kind === 'game-move') onChange({ top, bottom: moveCamBox(bottom, dx, dy) })
        else if (kind === 'game-size') onChange({ top, bottom: resizeBoxToAspect(bottom, now.fx, now.fy, aspects.b, srcW, srcH) })
        return
      }
      if (kind === 'cam-move') onChange({ ...base, camBox: moveCamBox(base.camBox, dx, dy) })
      else if (kind === 'cam-size') onChange({ ...base, camBox: resizeCamBox(base.camBox, now.fx, now.fy, base.split, srcW, srcH, base.variant || 'stack', canvasId) })
      else if (kind === 'game-move') onChange(moveGame(base, dx, dy, srcW, srcH, canvasId))
      else if (kind === 'game-size') onChange(resizeGame(base, now.fx, now.fy, srcW, srcH, canvasId))
    }
    const up = () => {
      dragRef.current = null
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
  }, [settings, onChange, srcW, srcH, duo, canvasId])

  return (
    <div className="editor-field" data-testid="cam-area-picker">
      <span className="text-label">Camera area (full frame)</span>
      {notFound ? <span className="subtle" style={{ fontSize: 12, color: '#ffb23e' }}>Facecam not found: drag the orange box over the streamer.</span> : (
        <span className="subtle" style={{ fontSize: 12 }}>{duo ? 'Drag the orange box over the person in the first panel (top, or left on a wide screen), the blue one over the person in the second panel. Drag a corner to resize.' : "Drag the orange box over the streamer's camera (keep the chat out), the blue one over the gameplay. Drag a corner to resize."}</span>
      )}
      <div ref={frameRef} style={{ position: 'relative', width: '100%', aspectRatio: `${srcW} / ${srcH}`, background: '#000', borderRadius: 10, overflow: 'hidden', userSelect: 'none', touchAction: 'none' }}>
        {videoUrl ? (
          <video ref={videoRef} src={videoUrl} poster={posterUrl || undefined} muted playsInline preload="auto" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }} />
        ) : posterUrl ? <img src={posterUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }} /> : null}
        {!ready && !posterUrl ? <span className="subtle" style={{ position: 'absolute', left: 8, top: 8, fontSize: 12 }}>Loading the frame…</span> : null}
        <Rect rect={game} color="#3aa0ff" label={duo ? 'Second panel' : pip ? 'Gameplay (behind)' : side ? 'Gameplay (right)' : 'Gameplay (bottom)'} onDragStart={event => begin(event, 'game-move')} onResizeStart={event => begin(event, 'game-size')} />
        <Rect rect={cam} color="#ff7a1f" label={duo ? 'First panel' : pip ? 'Camera (on top)' : side ? 'Camera (left)' : 'Camera (top)'} onDragStart={event => begin(event, 'cam-move')} onResizeStart={event => begin(event, 'cam-size')} />
      </div>
      <div className="row-wrap" style={{ marginTop: 8 }}>
        <button type="button" className="btn btn-glass btn-sm" onClick={onReset}>{duo ? 'Reset to the detected faces' : 'Reset to the detected facecam'}</button>
        {duo ? null : <button type="button" className="btn btn-glass btn-sm" onClick={() => onChange({ ...settings, focusY: 0.5, gameZoom: 1 })}>Reset gameplay</button>}
      </div>
    </div>
  )
}
