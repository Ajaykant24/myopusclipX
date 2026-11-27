// "Check before we start": nothing is created until the user presses the final button.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../icons'
import { LENGTHS, OUTPUT_FORMATS } from '../clipperStore'
import { formatTime } from '../timeUtil'

export default function ReviewModal({ summary, onClose, onStart, busy, connected, error }) {
  const ref = useRef(null)
  useEffect(() => {
    const previous = document.activeElement
    ref.current?.focus()
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; previous?.focus?.() }
  }, [onClose])
  const length = LENGTHS.find(l => l.id === summary.settings.length)
  const format = OUTPUT_FORMATS.find(f => f.id === summary.settings.format)
  const rows = [
    ['Video type', summary.settings.videoType || 'Not set (AI decides)'],
    ['Mood', summary.settings.moods.length ? summary.settings.moods.join(', ') : 'Not set'],
    ['Clip length', `${length?.label}${length?.id === 'auto' ? ' (7 s and up)' : ''}`],
    ['Format', format?.label],
    ['Your note', summary.settings.prompt.trim() || 'None'],
  ]
  // Rendered on <body> so it sits above the app's bottom bar and sidebar (they live in a lower stacking context).
  return createPortal(
    <div className="mc-root mc-portal"><div className="mc-modal" role="dialog" aria-modal="true" aria-labelledby="mc-review-title" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="mc-modal-card" ref={ref} tabIndex={-1}>
        <button type="button" className="mc-modal-x" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        <span className="mc-eyebrow">Check before we start</span>
        <h2 id="mc-review-title">{summary.ranges.length === 1 ? 'One project' : `${summary.ranges.length} projects`}</h2>
        <p className="mc-modal-src"><Icon name={summary.source.kind === 'upload' ? 'film' : 'link'} size={16} /><b>{summary.source.name}</b></p>
        <ol className="mc-review-ranges">
          {summary.ranges.map((r, i) => <li key={i}><b>Project {i + 1}</b><span>{formatTime(r.start)} – {formatTime(r.end)}</span><small>{formatTime(r.end - r.start)}</small></li>)}
        </ol>
        <dl className="mc-review-rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {!connected ? (
          <p className="mc-modal-note"><Icon name="info" size={16} />The clip engine is not connected yet, so this saves your project with these settings. Clips will be made once it is switched on.</p>
        ) : null}
        {error ? <p className="mc-alert" role="alert">{error}</p> : null}
        <div className="mc-modal-actions">
          <button type="button" className="mc-btn mc-btn--ghost" onClick={onClose} disabled={busy}>Back to edit</button>
          <button type="button" className="mc-btn" onClick={onStart} disabled={busy}>{busy ? 'Starting…' : connected ? 'Start generating' : 'Save project'}<Icon name="arrowRight" size={18} /></button>
        </div>
      </div>
    </div></div>,
    document.body,
  )
}
