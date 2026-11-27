// CLIPPER (tool 1): long video -> viral short clips. FRONT-END ONLY for now: it collects the source, the part of the
// video and the options, shows a review step, and saves the project locally (see clipperStore.js for the backend hook).
import '@fontsource-variable/bricolage-grotesque/index.css'
import './mc.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Icon from './icons'
import { loadDefaultCanvas, loadFormatLook, scopedKey } from '../lib/client'
import { parseSourceLink } from './linkParse'
import { fileKey, formatEta, formatSpeed, keepAwake } from './chunkUpload'
import { LENGTHS, OUTPUT_FORMATS, createJob, createProjects, probeLink, takeHandoff, uploadVideo, useEngineStatus } from './clipperStore'
import { MAX_PROJECT_SECONDS, MIN_RANGE_SECONDS, formatTime, moveRange, parseTime, planSplits } from './timeUtil'
import { Preview, SourceTabs } from './parts/SourcePicker'
import RangeTimeline from './parts/RangeTimeline'
import { CanvasChips, FormatCards, Group, LengthChips, MoodChips, TwitchLayoutChips, VideoTypeChips } from './parts/OptionGroups'
import ReviewModal from './parts/ReviewModal'

const PROMPT_IDEAS = ['The funniest moments', 'Strong opinions and arguments', 'Moments with a clear start and end', 'No intros, no sponsor reads']

export default function Clipper() {
  const navigate = useNavigate()
  const videoRef = useRef(null)
  const [tab, setTab] = useState('link')
  const [link, setLink] = useState('')
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [lengthText, setLengthText] = useState('')
  const [metaDuration, setMetaDuration] = useState(0)
  const [current, setCurrent] = useState(null)
  const [range, setRange] = useState({ start: 0, end: 0 })
  const [splitMode, setSplitMode] = useState('split')
  const [off, setOff] = useState(() => new Set())
  const [videoType, setVideoType] = useState('')
  const [customType, setCustomType] = useState('')
  const [moods, setMoods] = useState([])
  const [prompt, setPrompt] = useState('')
  const [who, setWho] = useState('')       // R161: who is in the video, as the clipper knows it: the text on screen may name them
  const [length, setLength] = useState('auto')
  const [format, setFormat] = useState('blur')
  const [canvas, setCanvas] = useState(() => loadFormatLook('reddit').canvas || loadDefaultCanvas())      // R168: the format's own default output size
  const [twitchLayout, setTwitchLayout] = useState('')     // R160: '' = the output size decides
  const [review, setReview] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resolved, setResolved] = useState(null)       // what the engine knows about the link: title, length, picture
  const [probeError, setProbeError] = useState('')
  const [probing, setProbing] = useState(false)
  const [upload, setUpload] = useState({ state: 'idle', pct: 0, ref: '', reason: '' })   // idle | sending | ready | failed
  const status = useEngineStatus()
  const connected = status.connected
  // Once the engine has been seen on this page, a network drop or a status hiccup must never cancel an upload that is running.
  const [engineSeen, setEngineSeen] = useState(false)
  useEffect(() => { if (connected) setEngineSeen(true) }, [connected])
  // An upload that stopped before the end (page closed, phone restarted): the server still has its pieces; choosing the same file continues it.
  const pendingKey = scopedKey('rc_clipper_pending_upload')
  const [pending, setPending] = useState(() => { try { const item = JSON.parse(localStorage.getItem(pendingKey) || 'null'); return item && Date.now() - item.at < 24 * 3600 * 1000 ? item : null } catch { return null } })

  // A link or file pasted on the landing page arrives here once.
  useEffect(() => {
    const handoff = takeHandoff()
    if (handoff.file) { setTab('upload'); setFile(handoff.file) } else if (handoff.link) { setTab('link'); setLink(handoff.link) }
  }, [])

  const objectUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])
  useEffect(() => () => { if (objectUrl) URL.revokeObjectURL(objectUrl) }, [objectUrl])

  const parsed = useMemo(() => (link.trim() ? parseSourceLink(link) : null), [link])
  // A pasted link is looked up by the engine (title, real length, picture) once the typing stops.
  useEffect(() => {
    setResolved(null); setProbeError('')
    if (!connected || !parsed?.ok) { setProbing(false); return undefined }
    const controller = new AbortController()
    setProbing(true)
    const timer = setTimeout(async () => {
      const result = await probeLink(parsed.normalized, controller.signal)
      if (result.canceled) return
      setProbing(false)
      if (result.ok) setResolved({ title: result.info.title, duration: Math.floor(result.info.duration || 0), thumbnail: result.info.thumbnail })
      else setProbeError(result.reason)
    }, 600)
    return () => { clearTimeout(timer); controller.abort() }
  }, [parsed, connected])

  // A chosen file starts uploading right away, so it is ready while the options are being picked. It keeps going through network
  // drops by itself (chunkUpload.js); only choosing another file or leaving the page stops it.
  useEffect(() => {
    if (!engineSeen || !file) { setUpload({ state: 'idle', pct: 0, ref: '', reason: '' }); return undefined }
    const controller = new AbortController()
    setUpload({ state: 'sending', pct: 0, ref: '', reason: '', waiting: false })
    let lastSaved = -1
    uploadVideo(file, (pct, info = {}) => {
      setUpload(prev => (prev.state === 'sending' ? { ...prev, pct, speed: info.speed || 0, eta: info.eta || 0, waiting: Boolean(info.waiting), offline: Boolean(info.offline) } : prev))
      if (pct !== lastSaved && pct % 2 === 0) { lastSaved = pct; try { localStorage.setItem(pendingKey, JSON.stringify({ key: fileKey(file), name: file.name, size: file.size, pct, at: Date.now() })) } catch { /* storage blocked */ } }
    }, controller.signal).then(result => {
      if (result.canceled) return
      if (result.ok) { try { localStorage.removeItem(pendingKey) } catch { /* storage blocked */ } setPending(null) }
      setUpload(result.ok ? { state: 'ready', pct: 100, ref: result.upload.ref, reason: '' } : { state: 'failed', pct: 0, ref: '', reason: result.reason })
    })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, engineSeen])

  // The phone's screen stays on while the video is being sent (a sleeping phone pauses the upload).
  useEffect(() => {
    if (upload.state !== 'sending') return undefined
    return keepAwake()
  }, [upload.state])

  const typedLength = parseTime(lengthText) || 0
  const total = tab === 'upload' ? Math.floor(metaDuration || 0) : (resolved?.duration || typedLength)
  const uploadOk = !connected || upload.state === 'ready'
  const sourceKnown = tab === 'upload' ? Boolean(file && total > 0) : Boolean(parsed?.ok && total >= MIN_RANGE_SECONDS && !probeError)

  // A new source or length starts from the first hour.
  useEffect(() => {
    if (total > 0) { setRange({ start: 0, end: Math.min(total, MAX_PROJECT_SECONDS) }); setOff(new Set()) }
  }, [total, tab, file])

  const parts = useMemo(() => planSplits(total), [total])
  const isLong = total > MAX_PROJECT_SECONDS
  const ranges = useMemo(() => {
    if (!sourceKnown) return []
    if (isLong && splitMode === 'split') return parts.filter((_, i) => !off.has(i))
    return range.end - range.start >= MIN_RANGE_SECONDS ? [range] : []
  }, [sourceKnown, isLong, splitMode, parts, off, range])

  const source = {
    kind: tab === 'upload' ? 'upload' : 'link',
    name: tab === 'upload' ? file?.name : (resolved?.title || parsed?.label || 'Video'),
    platform: tab === 'upload' ? '' : parsed?.platform || '',
    url: tab === 'upload' ? '' : parsed?.normalized || '',
    size: file?.size || 0,
    duration: total,
  }
  const settings = { videoType: videoType === 'Other' ? (customType.trim() || 'Other') : videoType, moods, prompt, who, length, format, canvas, twitchLayout }
  const lengthLabel = LENGTHS.find(l => l.id === length)?.label
  const formatLabel = OUTPUT_FORMATS.find(f => f.id === format)?.label
  const totalClip = ranges.reduce((sum, r) => sum + (r.end - r.start), 0)
  const ready = sourceKnown && ranges.length > 0 && (tab !== 'upload' || uploadOk)
  const why = !sourceKnown
    ? (tab === 'upload' ? 'Choose a video to continue' : probing ? 'Reading the link…' : probeError ? 'Fix the link to continue' : (parsed?.ok ? 'Enter how long the video is' : 'Paste a video link to continue'))
    : (!ranges.length ? 'Select at least one part' : (tab === 'upload' && !uploadOk ? (upload.state === 'failed' ? 'The upload failed' : `Uploading ${upload.pct}%`) : ''))

  const mark = which => setRange(r => moveRange(r, which, Math.round(videoRef.current?.currentTime || 0), total))
  const start = async () => {
    setReviewError('')
    if (!connected) {
      const made = createProjects({ source, ranges, settings })
      navigate('/projects?tab=clipper', { state: { created: made.length } })
      return
    }
    setBusy(true)
    let made = 0
    let problem = ''
    for (const range of ranges) {
      const result = await createJob({
        source: tab === 'upload' ? { ref: upload.ref } : { url: parsed.normalized },
        title: source.name, thumbnail: resolved?.thumbnail || '', duration: total, range,
        settings: { videoType, customType, moods, prompt, who, length, format, canvas, twitchLayout },
      })
      if (!result.ok) { problem = result.reason; break }
      made += 1
    }
    setBusy(false)
    if (made) navigate('/projects?tab=clipper', { state: { created: made, problem } })
    else setReviewError(problem || 'Could not start the project.')
  }

  return (
    <div className="mc-root mc-app mc-clipper">
      <div className="mc-bg" /><div className="mc-grain" />
      <header className="mc-app-head">
        <div>
          <span className="mc-badge mc-badge--ember"><Icon name="scissors" size={12} />Tool 1 · Clipper</span>
          <h1>Long video in. <span className="mc-hl">Viral clips</span> out.</h1>
          <p>Paste a link or upload a video, pick the part you want (up to 1 hour per project), tell us what you are after, and review before anything starts.</p>
        </div>
        <Link to="/projects?tab=clipper" className="mc-btn mc-btn--ghost"><Icon name="film" size={18} />Projects</Link>
      </header>

      {!status.loading && !connected ? (
        <div className="mc-notice mc-mb" role="status"><Icon name="info" size={18} /><p><b>The clip engine is not connected.</b> You can set everything up and save a project, but no clips are made until the engine is switched on.</p></div>
      ) : null}
      {connected && !status.gemini ? (
        <div className="mc-notice mc-mb" role="status"><Icon name="info" size={18} /><p>The AI check is off on this server, so clips are picked from sound and picture only and marked "not checked by AI".</p></div>
      ) : null}

      <div className="mc-clipper-grid">
        <div className="mc-col">
          <Group step="1" title="Where is the video?" hint="YouTube, Twitch, Kick, Google Drive, Dropbox, or a file up to 2 GB.">
            <SourceTabs tab={tab} onTab={t => { setTab(t); setError('') }} link={link} onLink={setLink} parsed={parsed} file={file} onFile={f => { setFile(f); setMetaDuration(0); setCurrent(null) }} error={error} setError={setError} />
          </Group>

          <Group step="2" title="Preview" hint="Check that this is the right video.">
            <Preview tab={tab} file={file} objectUrl={objectUrl} parsed={parsed} videoRef={videoRef} onMeta={d => setMetaDuration(Number.isFinite(d) ? d : 0)} onTime={setCurrent}
              lengthText={lengthText} onLengthText={setLengthText} totalKnown={total} resolved={resolved} probing={probing} probeError={probeError} connected={connected} />
            {tab === 'upload' && !file && pending ? (
              <p className="mc-hint mc-mb" role="status"><Icon name="info" size={15} />Unfinished upload: <b>{pending.name}</b> ({pending.pct}%). Choose the same file again and it continues from where it stopped.</p>
            ) : null}
            {tab === 'upload' && file && connected && upload.state !== 'idle' ? (
              <div className={`mc-upload mc-upload--${upload.state}`} role="status">
                {upload.state === 'sending' ? <><div className="mc-upload-bar"><i style={{ width: `${upload.pct}%` }} /></div>{upload.waiting ? <span>{upload.offline ? 'No connection.' : 'The connection is weak.'} Your upload continues by itself when it is back ({upload.pct}% done). Keep this page open.</span> : <span>Sending to the server… {upload.pct}%{formatSpeed(upload.speed) ? ` · ${formatSpeed(upload.speed)}` : ''}{formatEta(upload.eta) ? ` · ${formatEta(upload.eta)}` : ''}</span>}<small className="mc-hint">Keep this page open while it uploads. It carries on by itself after a network drop.</small>{file.size > 300 * 1024 * 1024 ? <small className="mc-hint">Tip: if this video is on YouTube, Drive or Dropbox, paste its link instead. The server downloads it far faster than a phone can upload.</small> : null}</> : null}
                {upload.state === 'ready' ? <span><Icon name="check" size={14} strokeWidth={3} />Uploaded. It is ready to use.</span> : null}
                {upload.state === 'failed' ? <span>{upload.reason} Choose the file again.</span> : null}
              </div>
            ) : null}
            {tab === 'upload' && file && total > 0 ? (
              <div className="mc-mark">
                <button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => mark('start')}>Start here <b>{formatTime(current ?? 0)}</b></button>
                <button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => mark('end')}>End here <b>{formatTime(current ?? 0)}</b></button>
              </div>
            ) : null}
          </Group>

          <Group step="3" title="Which part?" hint="Only 1 hour of a video is processed per project.">
            {!sourceKnown ? <p className="mc-hint"><Icon name="clock" size={16} />The timeline appears once the video and its length are known.</p> : (
              <>
                {isLong ? (
                  <div className="mc-split">
                    <div className="mc-notice"><Icon name="layers" size={18} /><p><b>This video is {formatTime(total)} long.</b> One project covers 1 hour, so it can become {parts.length} projects.</p></div>
                    <div className="mc-seg" role="radiogroup" aria-label="How to split the video">
                      <button type="button" role="radio" aria-checked={splitMode === 'split'} className={splitMode === 'split' ? 'is-on' : ''} onClick={() => setSplitMode('split')}>Every hour, {parts.length} projects</button>
                      <button type="button" role="radio" aria-checked={splitMode === 'window'} className={splitMode === 'window' ? 'is-on' : ''} onClick={() => setSplitMode('window')}>One 1-hour window</button>
                    </div>
                    {splitMode === 'split' ? (
                      <ul className="mc-parts">
                        {parts.map((p, i) => (
                          <li key={i}>
                            <label className={off.has(i) ? '' : 'is-on'}>
                              <input type="checkbox" checked={!off.has(i)} onChange={() => setOff(prev => { const next = new Set(prev); if (next.has(i)) next.delete(i); else next.add(i); return next })} />
                              <span className="mc-parts-box"><Icon name="check" size={14} strokeWidth={3} /></span>
                              <b>Project {i + 1}</b><span>{formatTime(p.start)} – {formatTime(p.end)}</span><small>{formatTime(p.end - p.start)}</small>
                            </label>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
                {!isLong || splitMode === 'window' ? <RangeTimeline total={total} start={range.start} end={range.end} current={tab === 'upload' ? current : null} onChange={setRange} /> : null}
              </>
            )}
          </Group>
        </div>

        <div className="mc-col">
          <Group step="4" title="What kind of video is it?" hint="So the clip finder knows what to listen for. A podcast is judged on what is said, a stream on what happens.">
            <VideoTypeChips value={videoType} custom={customType} onChange={setVideoType} onCustom={setCustomType} />
          </Group>
          <Group step="5" title="Mood of the clips" optional hint="Pick any that fit.">
            <MoodChips value={moods} onToggle={m => setMoods(prev => (prev.includes(m) ? prev.filter(x => x !== m) : [...prev, m]))} />
          </Group>
          <Group step="6" title="Tell us what you want" optional hint="What is the video about, and what clips are you after?">
            <textarea className="mc-field" value={prompt} onChange={e => setPrompt(e.target.value.slice(0, 600))} placeholder="Example: a 3-hour podcast about fitness. I want the surprising stories and the heated moments." aria-label="What clips do you want" />
            <div className="mc-ideas">{PROMPT_IDEAS.map(idea => <button key={idea} type="button" className="mc-chip" onClick={() => setPrompt(p => (p ? `${p.trim()} ${idea}.` : `${idea}.`).slice(0, 600))}>+ {idea}</button>)}<small>{prompt.length}/600</small></div>
          </Group>
          <Group step="6b" title="Who is in this video?" optional hint="Names the text on screen can use, like the streamer or the guests. The AI never works out who someone is from how they look.">
            <input className="mc-field" value={who} onChange={e => setWho(e.target.value.slice(0, 200))} placeholder="Example: IShowSpeed and Kai Cenat" aria-label="Who is in this video" />
          </Group>
          <Group step="7" title="How long should clips be?" hint="No choice means AI decides, with clips of at least 7 seconds.">
            <LengthChips value={length} onChange={setLength} />
          </Group>
          <Group step="8" title="Output format" hint="You can change the look of any clip later in the editor.">
            <FormatCards value={format} onChange={id => {
              // R168: switching format preselects that format's own default output size (and the Twitch layout); the clipper can still change both here
              setFormat(id)
              const look = loadFormatLook(id)
              if (id !== 'meme') setCanvas(look.canvas || loadDefaultCanvas())
              if (id === 'twitch') setTwitchLayout(look.saved.layout || '')
            }} />
            {format !== 'meme' ? <CanvasChips value={canvas} onChange={setCanvas} /> : null}
            {format === 'twitch' ? <TwitchLayoutChips value={twitchLayout} onChange={setTwitchLayout} /> : null}
          </Group>
        </div>
      </div>

      <div className="mc-actionbar" role="region" aria-label="Summary">
        <div className="mc-actionbar-info">
          {ready ? (
            <><b>{ranges.length} project{ranges.length === 1 ? '' : 's'} · {formatTime(totalClip)}</b><span>{settings.videoType || 'Any type'} · {lengthLabel} · {formatLabel}</span></>
          ) : <b className="is-dim">{why}</b>}
        </div>
        <button type="button" className="mc-btn mc-btn--lg" disabled={!ready} onClick={() => setReview(true)}>Review &amp; generate<Icon name="arrowRight" size={18} /></button>
      </div>

      {review ? <ReviewModal summary={{ source, ranges, settings }} onClose={() => { if (!busy) setReview(false) }} onStart={start} busy={busy} connected={connected} error={reviewError} /> : null}
    </div>
  )
}
