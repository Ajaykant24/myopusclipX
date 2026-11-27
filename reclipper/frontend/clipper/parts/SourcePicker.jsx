// Step 1 and 2 of the Clipper: choose the source (link or file) and preview it.
import { useRef, useState } from 'react'
import Icon from '../icons'
import { PLATFORMS } from '../linkParse'
import { MAX_UPLOAD_BYTES, formatBytes, formatTime } from '../timeUtil'

export function SourceTabs({ tab, onTab, link, onLink, parsed, file, onFile, error, setError }) {
  const fileRef = useRef(null)
  const [drag, setDrag] = useState(false)
  const take = picked => {
    if (!picked) return
    if (!/^video\//.test(picked.type) && !/\.(mp4|mov|webm|mkv)$/i.test(picked.name)) { setError('Choose a video file (mp4, mov, webm or mkv).'); return }
    if (picked.size > MAX_UPLOAD_BYTES) { setError(`That file is ${formatBytes(picked.size)}. The limit is 2 GB.`); return }
    setError(''); onFile(picked)
  }
  return (
    <div className="mc-src">
      <div className="mc-tabs" role="tablist" aria-label="Video source">
        <button type="button" role="tab" aria-selected={tab === 'link'} className={tab === 'link' ? 'is-on' : ''} onClick={() => onTab('link')}><Icon name="link" size={17} />Paste a link</button>
        <button type="button" role="tab" aria-selected={tab === 'upload'} className={tab === 'upload' ? 'is-on' : ''} onClick={() => onTab('upload')}><Icon name="upload" size={17} />Upload a video</button>
      </div>

      {tab === 'link' ? (
        <div className="mc-src-body">
          <label className="mc-src-link">
            <Icon name="link" size={20} />
            <input value={link} onChange={e => { onLink(e.target.value); setError('') }} inputMode="url" autoComplete="off" spellCheck="false" placeholder="https://" aria-label="Video link" />
            {link ? <button type="button" onClick={() => onLink('')} aria-label="Clear link"><Icon name="x" size={15} /></button> : null}
          </label>
          {link.trim() && !parsed?.ok ? <p className="mc-src-err" role="alert">{parsed?.reason}</p> : null}
          <p className="mc-src-platforms">
            {Object.entries(PLATFORMS).map(([key, p]) => <span key={key} className={parsed?.ok && parsed.platform === key ? 'is-hit' : ''}><i style={{ background: p.hue }} />{p.label}</span>)}
          </p>
        </div>
      ) : (
        <div className="mc-src-body">
          <button type="button" className={`mc-drop${drag ? ' is-drag' : ''}${file ? ' has-file' : ''}`} onClick={() => fileRef.current?.click()}
            onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); take(e.dataTransfer.files?.[0]) }}>
            <span className="mc-drop-ico"><Icon name={file ? 'film' : 'upload'} size={26} /></span>
            {file ? <><b>{file.name}</b><small>{formatBytes(file.size)} · tap to choose another</small></> : <><b>Drop a video here, or tap to choose</b><small>MP4, MOV, WEBM or MKV · up to 2 GB</small></>}
          </button>
          <input ref={fileRef} type="file" hidden accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv" onChange={e => take(e.target.files?.[0])} />
        </div>
      )}
      {error ? <p className="mc-src-err" role="alert">{error}</p> : null}
    </div>
  )
}

// What the visitor sees of their video before choosing a part of it.
export function Preview({ tab, file, objectUrl, parsed, onMeta, onTime, videoRef, lengthText, onLengthText, totalKnown, resolved, probing = false, probeError = '', connected = false }) {
  const [embedOpen, setEmbedOpen] = useState(false)
  if (tab === 'upload') {
    if (!file || !objectUrl) return <div className="mc-preview mc-preview--empty"><Icon name="film" size={30} /><p>Your video preview appears here.</p></div>
    return (
      <div className="mc-preview">
        <video ref={videoRef} src={objectUrl} controls playsInline preload="metadata" onLoadedMetadata={e => onMeta(e.currentTarget.duration)} onTimeUpdate={e => onTime(e.currentTarget.currentTime)} onSeeked={e => onTime(e.currentTarget.currentTime)} />
        <p className="mc-preview-cap"><b>{file.name}</b>{totalKnown ? <span><Icon name="clock" size={13} />{formatTime(totalKnown)} long</span> : null}</p>
      </div>
    )
  }
  if (!parsed?.ok) return <div className="mc-preview mc-preview--empty"><Icon name="link" size={30} /><p>Paste a link and the video appears here.</p></div>
  const p = PLATFORMS[parsed.platform]
  return (
    <div className="mc-preview">
      <div className="mc-linkcard" style={{ '--hue': p.hue }}>
        {parsed.platform === 'youtube' ? (
          embedOpen ? <iframe title="YouTube preview" src={`${parsed.embed}${parsed.embed.includes('?') ? '&' : '?'}autoplay=1`} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
            : <button type="button" className="mc-linkcard-thumb" onClick={() => setEmbedOpen(true)} aria-label="Play preview"><img src={parsed.thumbnail} alt="" loading="lazy" /><span><Icon name="play" size={26} /></span></button>
        ) : (
          <div className="mc-linkcard-art"><span className="mc-linkcard-badge" style={{ background: p.hue }}>{p.label}</span>{resolved?.thumbnail ? <img src={resolved.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="video" size={44} />}</div>
        )}
      </div>
      <p className="mc-preview-cap"><b>{resolved?.title || parsed.label}</b><span>{p.label}{parsed.channel ? ` · ${parsed.channel}` : ''}</span></p>
      {parsed.note ? <p className="mc-note"><Icon name="info" size={14} />{parsed.note}</p> : null}
      {connected ? (
        <p className={`mc-probe${probeError ? ' is-error' : ''}`} role="status">
          {probing ? 'Reading the link…' : probeError ? probeError : resolved?.duration ? <><Icon name="clock" size={14} />{formatTime(resolved.duration)} long, read from the link.</> : null}
        </p>
      ) : (
        <label className="mc-length-in">
          <span>How long is this video?</span>
          <input className="mc-field" value={lengthText} onChange={e => onLengthText(e.target.value)} inputMode="numeric" placeholder="1:45:00" aria-label="Video length (hours:minutes:seconds)" />
          <small>{totalKnown ? `${formatTime(totalKnown)} entered.` : 'Type it as hours:minutes:seconds, for example 2:30:00.'} The clip engine is not connected, so it cannot read the length from the link.</small>
        </label>
      )}
    </div>
  )
}
