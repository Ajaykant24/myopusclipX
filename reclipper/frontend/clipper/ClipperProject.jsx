// One Clipper project: all of its clips, with Download and Edit on each (Edit opens the Reclipper editor in the project's format).
import '@fontsource-variable/bricolage-grotesque/index.css'
import './mc.css'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Icon from './icons'
import { ClipCard, ClipExtras, STATUS, formatElapsed, formatLabel, summaryLine } from './clipUi'
import { RepurposeProjectCard, pickFresherEdits } from '../Projects'
import { fetchProjectLibrary, scopedKey, setServerDefaultLogo } from '../lib/client'
import { cancelJob, fetchJob, isActiveJob, removeJob } from './clipperStore'
import { formatTime } from './timeUtil'

export default function ClipperProject() {
  const { jobId } = useParams()
  const navigate = useNavigate()
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  // The clips as Reclipper holds them (their edits, text, format): the 9:16 cards are drawn from these, exactly like Reclipper's Projects.
  const [library, setLibrary] = useState(null)
  const [downloaded, setDownloaded] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem(scopedKey('downloadedClips')) || '[]')) } catch { return new Set() } })
  const markDownloaded = clipId => setDownloaded(prev => {
    if (prev.has(clipId)) return prev
    const next = new Set(prev).add(clipId)
    try { localStorage.setItem(scopedKey('downloadedClips'), JSON.stringify([...next])) } catch { /* storage blocked */ }
    return next
  })
  const loadLibrary = useCallback(async () => {
    try {
      const data = await fetchProjectLibrary()
      setServerDefaultLogo(data.default_logo)
      setLibrary(data.projects)
    } catch { /* the plain clip cards below still work */ }
  }, [])
  // Refetch when this page is shown again (back from the editor) so saved edits appear on the cards.
  useEffect(() => {
    loadLibrary()
    const onShow = () => { if (document.visibilityState !== 'hidden') loadLibrary() }
    document.addEventListener('visibilitychange', onShow)
    window.addEventListener('focus', onShow)
    return () => { document.removeEventListener('visibilitychange', onShow); window.removeEventListener('focus', onShow) }
  }, [loadLibrary, job?.status])

  const load = useCallback(async () => {
    try { setJob(await fetchJob(jobId)); setError('') } catch (e) {
      if (e?.response?.status === 404) setMissing(true); else setError('Could not load this project. Check your connection.')
    }
  }, [jobId])
  useEffect(() => { load() }, [load])
  const active = job ? isActiveJob(job) : false
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(load, 4000)
    return () => clearInterval(timer)
  }, [active, load])

  const back = '/projects?tab=clipper'
  if (missing) {
    return (
      <div className="mc-root mc-app"><div className="mc-bg" /><div className="mc-grain" />
        <section className="mc-empty"><h2>Project not found.</h2><p>It may have been deleted, or its clips expired after 7 days.</p><Link to={back} className="mc-btn">Back to projects</Link></section>
      </div>
    )
  }
  if (!job) return <div className="mc-root mc-app"><div className="mc-bg" /><p className="mc-hint">{error || 'Loading…'}</p></div>

  const status = STATUS[job.status] || STATUS.queued
  const summary = job.summary
  const projectsById = new Map((library || []).map(project => [project.project_id, project]))
  // Edit opens the Reclipper editor with the newest edits this device knows of (the same pick the card draws from).
  const openEditor = (project, rawClip) => {
    if (!rawClip?.clip_id) return
    const fresh = pickFresherEdits(rawClip)
    const clip = Object.keys(fresh).length ? { ...rawClip, editor_payload: fresh } : rawClip
    const list = (job.clips || []).map(item => projectsById.get(item.project_id)?.clips?.[0]).filter(Boolean).map(item => (item.clip_id === clip.clip_id ? clip : item))
    try {
      localStorage.setItem('editClip', JSON.stringify(clip))
      localStorage.setItem('editClipList', JSON.stringify(list))
      localStorage.setItem('editClipProjectId', project.project_id)
    } catch { /* the route state below carries the clip regardless */ }
    navigate(`/editor/${clip.clip_id}`, { state: { clip, clipList: list, projectId: project.project_id, returnTo: `/clipper/projects/${job.id}`, bgType: clip.background_type || 'black', bgColor: clip.background_color || '#111827', blurOpacity: clip.blur_opacity ?? 0.5 } })
  }
  const openPlainEditor = async clip => {
    const project = projectsById.get(clip.project_id)
    if (project?.clips?.[0]) openEditor(project, project.clips[0]); else setError('This clip is not available any more.')
  }
  const remove = async () => { try { await removeJob(job.id); navigate(back, { replace: true }) } catch (e) { setError(e?.response?.data?.detail || 'Could not delete the project.') } }

  return (
    <div className="mc-root mc-app mc-projects">
      <div className="mc-bg" /><div className="mc-grain" />
      <header className="mc-app-head">
        <div>
          <Link to={back} className="mc-link-btn"><Icon name="arrowLeft" size={15} />All projects</Link>
          <h1 className="mc-project-title">{job.source?.name || 'Video'}</h1>
          <p>{job.range ? `${formatTime(job.range.start)} – ${formatTime(job.range.end)} of the video` : ''}{summaryLine(job.settings) ? ` · ${summaryLine(job.settings)}` : ''}</p>
        </div>
        <div className="mc-app-head-actions">
          <span className={`mc-badge mc-badge--${status.tone === 'ok' ? 'ok' : 'ember'}`}>{status.label}</span>
          {formatLabel(job.settings?.format) ? <span className="mc-badge"><Icon name="film" size={11} />Format: {formatLabel(job.settings.format)}</span> : null}
        </div>
      </header>

      {error ? <div className="mc-alert mc-mb" role="alert">{error}</div> : null}

      {active ? (
        <section className="mc-group mc-job-status" role="status">
          <div className="mc-progress" aria-label="Progress"><i style={{ width: `${Math.max(job.progress, 4)}%` }} /></div>
          <div className="mc-job-line"><b>{job.message || 'Working on it'}</b><span>{job.progress}%</span></div>
          {job.elapsed_seconds ? <p className="mc-job-line">Running for {formatElapsed(job.elapsed_seconds)}. An hour of video can take a while on a small server.</p> : null}
          {job.stalled_minutes ? <p className="mc-warn mc-mb"><Icon name="info" size={16} />No news from the clip engine for {job.stalled_minutes} min. It may be stuck.</p> : null}
          <button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={async () => { try { await cancelJob(job.id); await load() } catch (e) { setError(e?.response?.data?.detail || 'Could not stop the project.') } }}><Icon name="x" size={16} />Stop this project</button>
          <p className="mc-job-line">You can close this page: it keeps going and the clips appear here.</p>
        </section>
      ) : null}

      {job.status === 'failed' ? <p className="mc-alert" role="alert">{job.error || 'This project failed.'}</p> : null}

      {job.status === 'done' ? (
        <>
          <div className="mc-judge mc-mb">
            {summary?.judged_by_ai ? <span className="mc-badge mc-badge--ok">AI checked {summary.checked} moment{summary.checked === 1 ? '' : 's'} · {summary.passed} worth posting</span> : <span className="mc-badge">Not checked by AI</span>}
            {summary?.video_type ? <span className="mc-badge">{summary.video_type}</span> : null}
          </div>
          {(summary?.warnings || []).map(warning => <p key={warning} className="mc-warn mc-mb"><Icon name="info" size={16} />{warning}</p>)}
          {job.clips.length ? (
            <div className="mc-proj-clips mc-proj-clips--real">
              {job.clips.map(clip => {
                const project = projectsById.get(clip.project_id)
                const libClip = project?.clips?.[0]
                // The 9:16 card (preview with the edits, Download = the edited export) when Reclipper still holds the clip; otherwise the plain card.
                if (!clip.available || !libClip) return <ClipCard key={clip.clip_id} clip={clip} onEdit={openPlainEditor} />
                return (
                  <div className="mc-proj-clip2" key={clip.clip_id}>
                    <RepurposeProjectCard
                      project={project}
                      prewarmIndex={clip.rank - 1}
                      prewarmReady={library !== null}
                      onEdit={openEditor}
                      isDownloaded={downloaded.has(libClip.clip_id)}
                      markDownloaded={() => markDownloaded(libClip.clip_id)}
                      forceRedownloadAllowed
                    />
                    {libClip.clipper?.fallback_from === 'twitch' ? (
                      <p className="mc-hint mc-mb"><Icon name="info" size={16} />This clip has no streamer camera, so it uses the Reddit layout instead of Twitch.</p>
                    ) : null}
                    {libClip.twitch?.found === false && !libClip.editor_payload?.editedAt ? (
                      <p className="mc-warn mc-mb"><Icon name="info" size={16} />Facecam not found in this clip. Tap Edit, choose "Camera area" and drag the box over the streamer.</p>
                    ) : null}
                    <ClipExtras clip={clip} />
                  </div>
                )
              })}
            </div>
          ) : <p className="mc-hint"><Icon name="info" size={16} />No clips came out of this part of the video.</p>}
          {(job.rejected || []).length ? (
            <details className="mc-skipped mc-mt">
              <summary>Moments we skipped and why ({job.rejected.length})</summary>
              <ul>{job.rejected.map((item, index) => <li key={index}><b>{item.timestamp}</b><span>{item.reason}{item.what ? `: ${item.what}` : ''}</span></li>)}</ul>
            </details>
          ) : null}
        </>
      ) : null}

      <footer className="mc-project-foot">
        {confirm ? (
          <><span>Delete this project and its clips?</span><button type="button" className="mc-btn mc-btn--sm" onClick={remove}>Delete</button><button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => setConfirm(false)}>Keep</button></>
        ) : <button type="button" className="mc-link-btn" onClick={() => setConfirm(true)} disabled={job.status === 'importing'}><Icon name="trash" size={15} />Delete project</button>}
      </footer>
    </div>
  )
}
