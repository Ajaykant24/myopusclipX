// Dual-handle range selector for the part of the video to process (never more than 1 hour).
// Pointer + keyboard accessible; handles are 44px touch targets.
import { useRef } from 'react'
import { MAX_PROJECT_SECONDS, clamp, formatTime, moveRange, parseTime } from '../timeUtil'
import Icon from '../icons'

export default function RangeTimeline({ total, start, end, current = null, onChange, disabled = false }) {
  const trackRef = useRef(null)
  const drag = useRef(null)
  const step = total > 7200 ? 5 : 1
  const pct = t => `${(clamp(t, 0, total) / total) * 100}%`

  const move = (which, value) => onChange(moveRange({ start, end }, which, value, total))
  const timeAt = clientX => {
    const rect = trackRef.current.getBoundingClientRect()
    return Math.round(((clientX - rect.left) / rect.width) * total / step) * step
  }
  const down = which => event => {
    if (disabled) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = which
  }
  const moveEvt = event => { if (drag.current) move(drag.current, timeAt(event.clientX)) }
  const up = () => { drag.current = null }
  const key = which => event => {
    const big = event.shiftKey ? 60 : 5
    const delta = { ArrowLeft: -big, ArrowDown: -big, ArrowRight: big, ArrowUp: big }[event.key]
    if (!delta) return
    event.preventDefault()
    move(which, (which === 'start' ? start : end) + delta)
  }
  const commitText = (which, text) => {
    const t = parseTime(text)
    if (t != null) move(which, t)
  }

  const ticks = []
  const tickEvery = total > 7200 ? 1800 : total > 1800 ? 600 : 300
  for (let t = 0; t <= total; t += tickEvery) ticks.push(t)
  const length = end - start

  return (
    <div className={`mc-tl${disabled ? ' is-disabled' : ''}`}>
      <div className="mc-tl-head">
        <div><span>Start</span><TimeInput value={start} onCommit={text => commitText('start', text)} disabled={disabled} label="Start time" /></div>
        <div className="mc-tl-len"><b className={length >= MAX_PROJECT_SECONDS ? 'is-max' : ''}>{formatTime(length)}</b><small>of 1:00:00 max</small></div>
        <div><span>End</span><TimeInput value={end} onCommit={text => commitText('end', text)} disabled={disabled} label="End time" /></div>
      </div>
      <div className="mc-tl-track" ref={trackRef} onPointerMove={moveEvt} onPointerUp={up} onPointerCancel={up}>
        <div className="mc-tl-bar" />
        <div className="mc-tl-sel" style={{ left: pct(start), width: `${((end - start) / total) * 100}%` }} />
        {current != null ? <i className="mc-tl-now" style={{ left: pct(current) }} /> : null}
        {['start', 'end'].map(which => (
          <button key={which} type="button" role="slider" aria-label={which === 'start' ? 'Start of the part to clip' : 'End of the part to clip'}
            aria-valuemin={0} aria-valuemax={total} aria-valuenow={which === 'start' ? start : end} aria-valuetext={formatTime(which === 'start' ? start : end)}
            className={`mc-tl-handle mc-tl-handle--${which}`} style={{ left: pct(which === 'start' ? start : end) }}
            onPointerDown={down(which)} onKeyDown={key(which)} disabled={disabled}>
            <Icon name={which === 'start' ? 'chevronDown' : 'chevronDown'} size={14} strokeWidth={3} />
          </button>
        ))}
      </div>
      <div className="mc-tl-ruler" aria-hidden="true">
        {ticks.map(t => <span key={t} style={{ left: pct(t) }}>{formatTime(t)}</span>)}
      </div>
    </div>
  )
}

function TimeInput({ value, onCommit, disabled, label }) {
  return (
    <input className="mc-tl-time" defaultValue={formatTime(value)} key={value} aria-label={label} inputMode="numeric" disabled={disabled}
      onBlur={e => onCommit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
  )
}
