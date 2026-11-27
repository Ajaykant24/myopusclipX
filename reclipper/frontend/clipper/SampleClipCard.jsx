// A drawn (not real) 9:16 clip poster. Used on the landing page as a labelled SAMPLE, and on the demo project.
// To use real footage later: put /public/landing/<id>.mp4 (+ <id>.jpg poster) and set `video` in landingClips.js.
import { useState } from 'react'
import Icon from './icons'

const PALETTE = {
  stream: ['#1b0b2e', '#ff5a1f', '#ffb23e'],
  podcast: ['#1a0f0a', '#c2410c', '#ffb23e'],
  vlog: ['#2a0f2f', '#ff3d2e', '#ffb23e'],
  meme: ['#241513', '#ff7a3d', '#fff6ec'],
  blur: ['#1b1030', '#ff5a1f', '#7c3aed'],
  twitch: ['#10112b', '#9146ff', '#ff5a1f'],
}

function Person({ x, y, s = 1, tone = '#ffdcc2', shirt = '#2b1a12', mic = false }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="62" rx="34" ry="30" fill={shirt} />
      <rect x="-9" y="26" width="18" height="16" rx="6" fill={tone} />
      <circle cx="0" cy="12" r="22" fill={tone} />
      <path d="M-22 8c2-18 18-24 30-18 8 3 14 10 14 18-8-8-18-10-26-8-8 1-14 4-18 8z" fill="#1a0f0a" />
      {mic ? <><rect x="-5" y="40" width="10" height="20" rx="5" fill="#0d0907" /><path d="M0 60v14" stroke="#0d0907" strokeWidth="3" /></> : null}
    </g>
  )
}

export function Scene({ art = 'stream', id }) {
  const [a, b, c] = PALETTE[art] || PALETTE.stream
  const g = `g-${id}-${art}`
  const common = { width: '100%', height: '100%', viewBox: '0 0 180 320', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': true }
  if (art === 'podcast') {
    return (
      <svg {...common}>
        <defs>
          <radialGradient id={g} cx="50%" cy="38%" r="70%"><stop offset="0" stopColor={c} stopOpacity=".55" /><stop offset=".45" stopColor={b} stopOpacity=".6" /><stop offset="1" stopColor={a} /></radialGradient>
        </defs>
        <rect width="180" height="320" fill={`url(#${g})`} />
        <circle cx="90" cy="70" r="38" fill={c} opacity=".28" /><circle cx="90" cy="70" r="18" fill={c} opacity=".55" />
        <rect x="14" y="120" width="152" height="6" rx="3" fill="#0d0907" opacity=".5" />
        <Person x="52" y="150" s="1.15" tone="#f2c4a0" shirt="#3b1d10" mic /><Person x="128" y="150" s="1.15" tone="#d9a47c" shirt="#1e1f3a" mic />
        <rect x="0" y="262" width="180" height="58" fill="#0d0907" opacity=".55" />
        {Array.from({ length: 22 }).map((_, i) => <rect key={i} x={8 + i * 7.6} y={290 - (6 + ((i * 37) % 26))} width="3.6" height={12 + ((i * 37) % 52)} rx="1.8" fill={i % 5 === 0 ? c : b} opacity=".9" />)}
      </svg>
    )
  }
  if (art === 'vlog') {
    return (
      <svg {...common}>
        <defs><linearGradient id={g} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a1747" /><stop offset=".45" stopColor={b} /><stop offset=".7" stopColor={c} /><stop offset="1" stopColor="#1a0f0a" /></linearGradient></defs>
        <rect width="180" height="320" fill={`url(#${g})`} />
        <circle cx="120" cy="150" r="34" fill="#fff6ec" opacity=".9" /><circle cx="120" cy="150" r="52" fill="#fff6ec" opacity=".14" />
        <path d="M0 190 40 170 70 188 110 165 150 186 180 172V320H0z" fill="#1a0f0a" opacity=".85" />
        <path d="M60 320 88 196h4l28 124z" fill="#2b1a12" /><path d="M88 214v14M89 244v18M90 280v28" stroke="#ffb23e" strokeWidth="3" strokeLinecap="round" />
        <g transform="translate(52 238)"><ellipse cx="0" cy="40" rx="22" ry="26" fill="#0d0907" /><circle cx="0" cy="8" r="13" fill="#0d0907" /><rect x="10" y="-2" width="14" height="24" rx="4" fill="#f2c4a0" transform="rotate(24 10 -2)" /></g>
        <path d="M150 90v70" stroke="#0d0907" strokeWidth="3" /><circle cx="150" cy="86" r="6" fill="#ffb23e" />
      </svg>
    )
  }
  if (art === 'meme') {
    return (
      <svg {...common}>
        <defs><radialGradient id={g} cx="50%" cy="45%" r="70%"><stop offset="0" stopColor="#ffd9b8" /><stop offset=".5" stopColor={b} /><stop offset="1" stopColor={a} /></radialGradient></defs>
        <rect width="180" height="320" fill={`url(#${g})`} />
        <circle cx="90" cy="170" r="58" fill="#ffd36b" stroke="#0d0907" strokeWidth="4" />
        <rect x="46" y="150" width="88" height="22" rx="8" fill="#0d0907" /><rect x="52" y="154" width="34" height="9" rx="3" fill="#ff5a1f" opacity=".85" /><rect x="94" y="154" width="34" height="9" rx="3" fill="#ff5a1f" opacity=".85" />
        <path d="M60 196c12 18 48 18 60 0" fill="none" stroke="#0d0907" strokeWidth="5" strokeLinecap="round" />
        <path d="M34 262c10-26 36-26 46-4M110 258c10-22 34-22 42 6" fill="none" stroke="#0d0907" strokeWidth="5" strokeLinecap="round" opacity=".65" />
      </svg>
    )
  }
  if (art === 'blur') {
    return (
      <svg {...common}>
        <defs><linearGradient id={g} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffb23e" /><stop offset=".5" stopColor={b} /><stop offset="1" stopColor="#4c1d95" /></linearGradient></defs>
        <rect width="180" height="320" fill={`url(#${g})`} />
        <path d="M0 220 50 130 92 190 126 120 180 214V320H0z" fill="#1b1030" opacity=".7" /><circle cx="132" cy="84" r="26" fill="#fff6ec" opacity=".85" />
        <path d="M18 250h144" stroke="#fff6ec" strokeWidth="3" opacity=".4" strokeLinecap="round" />
      </svg>
    )
  }
  // stream / twitch: night city, neon, crosshair
  return (
    <svg {...common}>
      <defs><linearGradient id={g} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset=".62" stopColor={b} /><stop offset="1" stopColor={c} /></linearGradient></defs>
      <rect width="180" height="320" fill={`url(#${g})`} />
      <circle cx="136" cy="96" r="22" fill="#fff6ec" opacity=".85" />
      {[[0, 150, 26, 170], [24, 120, 22, 200], [46, 160, 20, 160], [66, 100, 26, 220], [92, 140, 22, 180], [114, 110, 24, 210], [138, 150, 20, 170], [158, 124, 22, 196]].map(([x, y, w, h], i) => (
        <g key={i}><rect x={x} y={y} width={w} height={h} fill="#0d0716" />{Array.from({ length: 9 }).map((_, k) => <rect key={k} x={x + 4 + (k % 2) * 9} y={y + 10 + Math.floor(k / 2) * 16} width="5" height="7" fill={k % 3 ? '#ffb23e' : '#46e6ff'} opacity={k % 4 === 0 ? 0.25 : 0.9} />)}</g>
      ))}
      <path d="M-4 292C40 250 120 244 190 270V320H-4z" fill="#0d0716" />
      <path d="M0 300C50 262 120 258 180 284" stroke="#ff5a1f" strokeWidth="3" fill="none" opacity=".9" /><path d="M0 310C60 276 130 274 180 296" stroke="#46e6ff" strokeWidth="2" fill="none" opacity=".7" />
      <g stroke="#fff6ec" strokeWidth="1.6" opacity=".85"><circle cx="90" cy="170" r="12" fill="none" /><path d="M90 150v12M90 178v12M70 170h12M98 170h12" /></g>
    </svg>
  )
}

function Facecam({ id }) {
  return (
    <svg viewBox="0 0 180 120" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs><linearGradient id={`fc-${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#23123b" /><stop offset="1" stopColor="#0d0716" /></linearGradient></defs>
      <rect width="180" height="120" fill={`url(#fc-${id})`} />
      <circle cx="140" cy="30" r="40" fill="#ff5a1f" opacity=".16" />
      <Person x="90" y="42" s="1.35" tone="#f2c4a0" shirt="#ff5a1f" />
      <path d="M62 38c0-26 18-38 28-38s28 12 28 38" fill="none" stroke="#0d0907" strokeWidth="5" strokeLinecap="round" transform="translate(0 6)" />
      <rect x="54" y="38" width="9" height="18" rx="4" fill="#0d0907" /><rect x="117" y="38" width="9" height="18" rx="4" fill="#0d0907" />
    </svg>
  )
}

export default function SampleClipCard({ clip, id = clip.id, className = '', label = 'SAMPLE', priority = false }) {
  const [videoFailed, setVideoFailed] = useState(false)
  const layout = clip.layout || 'blur'
  const art = clip.art || 'stream'
  const words = clip.sub || []
  const active = Math.min(words.length - 1, clip.active ?? 1)
  const showVideo = clip.video && !videoFailed
  return (
    <article className={`mc-clip mc-clip--${layout} ${className}`.trim()} data-art={art} data-theme="dark">
      <div className="mc-clip-frame">
        {layout === 'meme' ? (
          <>
            <div className="mc-clip-top mc-clip-top--meme"><span className="mc-clip-logo">MC</span><p>{clip.hook}</p></div>
            <div className="mc-clip-media"><Scene art={art} id={id} /></div>
          </>
        ) : null}
        {layout === 'blur' ? (
          <>
            <div className="mc-clip-bg" style={{ '--a': (PALETTE[art] || PALETTE.blur)[0], '--b': (PALETTE[art] || PALETTE.blur)[1], '--c': (PALETTE[art] || PALETTE.blur)[2] }} />
            <p className="mc-clip-hook">{renderHook(clip.hook, clip.key)}</p>
            <div className="mc-clip-window">{showVideo ? <video src={clip.video} poster={clip.poster} muted loop playsInline autoPlay preload={priority ? 'auto' : 'none'} onError={() => setVideoFailed(true)} /> : <Scene art={art} id={id} />}</div>
          </>
        ) : null}
        {layout === 'split2' ? (
          <>
            <div className="mc-clip-media" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '49.5%' }}><Facecam id={`${id}-a`} /></div>
            <div className="mc-clip-media" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '49.5%' }}><Facecam id={`${id}-b`} /></div>
          </>
        ) : null}
        {layout === 'speaker' ? (
          <div className="mc-clip-media" style={{ position: 'absolute', inset: 0 }}><Facecam id={id} /></div>
        ) : null}
        {layout === 'twitch' ? (
          <>
            <div className="mc-clip-game">{showVideo ? <video src={clip.video} poster={clip.poster} muted loop playsInline autoPlay preload="none" onError={() => setVideoFailed(true)} /> : <Scene art={art} id={id} />}</div>
            <div className="mc-clip-cam"><Facecam id={id} /><span className="mc-clip-live"><i /> LIVE</span></div>
          </>
        ) : null}
        <div className="mc-clip-sub" aria-hidden>
          {words.map((w, i) => <span key={`${w}-${i}`} className={i === active ? 'is-active' : ''}>{w}</span>)}
        </div>
        <div className="mc-clip-chips">
          {clip.source ? <span className="mc-clip-chip">{clip.source}</span> : null}
          {label ? <span className="mc-clip-chip mc-clip-chip--sample">{label}</span> : null}
        </div>
        <span className="mc-clip-dur"><Icon name="clock" size={11} />{clip.duration}</span>
      </div>
      <div className="mc-clip-meta">
        <strong>{clip.title}</strong>
        <small>{clip.note}</small>
      </div>
    </article>
  )
}

function renderHook(hook = '', key = '') {
  if (!key) return hook
  const at = hook.toLowerCase().indexOf(key.toLowerCase())
  if (at < 0) return hook
  return <>{hook.slice(0, at)}<mark>{hook.slice(at, at + key.length)}</mark>{hook.slice(at + key.length)}</>
}
