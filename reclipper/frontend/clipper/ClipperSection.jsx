// The "Clipper" side of the Projects page: one COMPACT card per project (a processed hour of a video). Click a card to
// open the project and see all its clips. Projects saved while the engine was off, and the labelled demo, sit here too.
import '@fontsource-variable/bricolage-grotesque/index.css'
import './mc.css'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import Icon from './icons'
import { STATUS, dayLabel, formatElapsed, formatLabel, summaryLine } from './clipUi'
import { cancelJob, createDemoProject, deleteProject, fetchJobs, isActiveJob, loadProjects, removeJob, useEngineStatus } from './clipperStore'
import { formatTime } from './timeUtil'
import { resolveUrl } from '../lib/client'

function Thumbs({ job }) {
  const urls = (job.clips || []).filter(clip => clip.available && clip.thumb_url).slice(0, 4).map(clip => resolveUrl(clip.thumb_url))
  if (urls.length) return <div className="mc-cp-thumbs">{urls.map(url => <img key={url} src={url} alt="" loading="lazy" />)}</div>
  const cover = job.source?.thumbnail
  return <div className="mc-cp-thumbs mc-cp-thumbs--empty">{cover ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="film" size={26} />}</div>
}

function JobTile({ job, onOpen, onDelete, onCancel }) {
  const [confirm, setConfirm] = useState(false)
  const [stopping, setStopping] = useState(false)
  const status = STATUS[job.status] || STATUS.queued
  const active = isActiveJob(job)
  const clipCount = (job.clips || []).length
  return (
    <article className="mc-cp" data-clipper-job={job.id}>
      <button type="button" className="mc-cp-open" onClick={() => onOpen(job)} aria-label={`Open ${job.source?.name || 'project'}`}>
        <Thumbs job={job} />
        <div className="mc-cp-head">
          <strong>{job.source?.name || 'Video'}</strong>
          <span className={`mc-badge mc-badge--${status.tone === 'ok' ? 'ok' : 'ember'}`}>{status.label}</span>
        </div>
        <p className="mc-cp-meta">
          {job.status === 'done' ? `${clipCount} clip${clipCount === 1 ? '' : 's'} · ` : ''}
          {job.range ? `${formatTime(job.range.start)}–${formatTime(job.range.end)} · ` : ''}{formatLabel(job.settings?.format) || summaryLine(job.settings)}
        </p>
        {active ? <div className="mc-progress" aria-label="Progress"><i style={{ width: `${Math.max(job.progress, 4)}%` }} /></div> : null}
        {active ? <p className="mc-cp-meta">{job.message || 'Working on it'} · {job.progress}%{job.elapsed_seconds ? ` · ${formatElapsed(job.elapsed_seconds)} so far` : ''}</p> : null}
        {active && job.stalled_minutes ? <p className="mc-cp-meta mc-cp-error">No news from the clip engine for {job.stalled_minutes} min. It may be stuck: you can stop this project and try again.</p> : null}
        {job.status === 'failed' ? <p className="mc-cp-meta mc-cp-error">{job.error || 'This project failed.'}</p> : null}
      </button>
      <div className="mc-cp-foot">
        {active ? (
          stopping ? <span>Stopping…</span> : <button type="button" className="mc-link-btn" onClick={async () => { setStopping(true); await onCancel(job.id) }}><Icon name="x" size={14} />Stop</button>
        ) : null}
        {confirm ? (
          <><span>Delete?</span><button type="button" className="mc-btn mc-btn--sm" onClick={() => onDelete(job.id)}>Delete</button><button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => setConfirm(false)}>Keep</button></>
        ) : <button type="button" className="mc-link-btn" onClick={() => setConfirm(true)} disabled={job.status === 'importing'}><Icon name="trash" size={14} />Delete</button>}
      </div>
    </article>
  )
}

function LocalTile({ project, onDelete }) {
  const status = STATUS[project.status] || STATUS.waiting_engine
  return (
    <article className="mc-cp">
      <div className="mc-cp-open mc-cp-open--static">
        <div className="mc-cp-thumbs mc-cp-thumbs--empty"><Icon name="film" size={26} /></div>
        <div className="mc-cp-head"><strong>{project.title}</strong><span className="mc-badge mc-badge--ember">{project.demo ? 'Demo' : status.label}</span></div>
        <p className="mc-cp-meta">{formatTime(project.range.start)}–{formatTime(project.range.end)} · {summaryLine(project.settings)}</p>
        <p className="mc-cp-meta">{project.demo ? 'Drawn sample project, no real clips.' : 'Saved while the clip engine was off. No clips were made.'}</p>
      </div>
      <div className="mc-cp-foot"><button type="button" className="mc-link-btn" onClick={() => onDelete(project.id)}><Icon name="trash" size={14} />Delete</button></div>
    </article>
  )
}

export default function ClipperSection({ search = '' }) {
  const navigate = useNavigate()
  const location = useLocation()
  const status = useEngineStatus()
  const [jobs, setJobs] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [local, setLocal] = useState(() => loadProjects())
  const [error, setError] = useState('')
  const created = location.state?.created
  const problem = location.state?.problem

  const load = useCallback(async () => {
    try { setJobs(await fetchJobs()); setError('') } catch { setError('Could not load your Clipper projects. Check your connection.') } finally { setLoaded(true) }
  }, [])
  useEffect(() => { load() }, [load])
  const anyActive = jobs.some(isActiveJob)
  useEffect(() => {
    if (!anyActive) return undefined
    const timer = setInterval(load, 4000)
    return () => clearInterval(timer)
  }, [anyActive, load])

  const query = search.trim().toLowerCase()
  const groups = useMemo(() => {
    const all = [
      ...jobs.map(job => ({ kind: 'job', id: job.id, at: job.created_at, job, name: job.source?.name || '' })),
      ...local.map(project => ({ kind: 'local', id: project.id, at: project.created_at, project, name: project.title })),
    ].filter(item => !query || item.name.toLowerCase().includes(query))
    all.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    const map = new Map()
    for (const item of all) { const key = dayLabel(item.at); map.set(key, [...(map.get(key) || []), item]) }
    return [...map.entries()]
  }, [jobs, local, query])

  const removeLocal = id => { deleteProject(id); setLocal(loadProjects()) }
  const stopServer = async id => {
    try { await cancelJob(id); await load() } catch (e) { setError(e?.response?.data?.detail || 'Could not stop the project.') }
  }
  const removeServer = async id => {
    try { await removeJob(id); await load() } catch (e) { setError(e?.response?.data?.detail || 'Could not delete the project.') }
  }
  const empty = loaded && !jobs.length && !local.length

  return (
    <div className="mc-root mc-embed">
      {created ? <div className="mc-alert mc-alert--info mc-mb" role="status">{created === 1 ? 'Project started.' : `${created} projects started.`}{problem ? ` The rest could not start: ${problem}` : ''}</div> : null}
      {error ? <div className="mc-alert mc-mb" role="alert">{error}</div> : null}
      {!status.loading && !status.connected && loaded ? <div className="mc-notice mc-mb" role="status"><Icon name="info" size={18} /><p>The clip engine is not connected right now. Projects already made stay here; new ones are only saved.</p></div> : null}

      {empty ? (
        <section className="mc-empty">
          <h2>No Clipper projects yet.</h2>
          <p>Paste a link or upload a video and your first project shows up here.</p>
          <div className="mc-app-head-actions">
            <button type="button" className="mc-btn mc-btn--lg" onClick={() => navigate('/clipper')}>Start a project<Icon name="arrowRight" size={18} /></button>
            <button type="button" className="mc-btn mc-btn--ghost" onClick={() => { createDemoProject(); setLocal(loadProjects()) }}><Icon name="sparkle" size={18} />Preview a demo project</button>
          </div>
        </section>
      ) : groups.map(([label, list]) => (
        <section key={label} className="mc-proj-group">
          <h2 className="mc-proj-day">{label}</h2>
          <div className="mc-cp-grid">
            {list.map(item => item.kind === 'job'
              ? <JobTile key={item.id} job={item.job} onOpen={job => navigate(`/clipper/projects/${job.id}`)} onDelete={removeServer} onCancel={stopServer} />
              : <LocalTile key={item.id} project={item.project} onDelete={removeLocal} />)}
          </div>
        </section>
      ))}
    </div>
  )
}
