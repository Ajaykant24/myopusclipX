// The Meme Clipper dashboard (home after login): both tools, real numbers, recent projects.
import '@fontsource-variable/bricolage-grotesque/index.css'
import './mc.css'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from './icons'
import SampleClipCard from './SampleClipCard'
import { LANDING_CLIPS } from './landingClips'
import { fetchJobs, isActiveJob, loadProjects, projectStats } from './clipperStore'
import { api, fetchProjectLibrary } from '../lib/client'

function Stat({ label, value, note, loading }) {
  return (
    <div className="mc-stat">
      <small>{label}</small>
      <b>{loading ? <i className="mc-skel" /> : value}</b>
      {note ? <span>{note}</span> : null}
    </div>
  )
}

export default function PlatformDashboard() {
  const user = useMemo(() => { try { return JSON.parse(localStorage.getItem('user') || '{}') } catch { return {} } }, [])
  const [library, setLibrary] = useState([])
  const [jobs, setJobs] = useState([])
  const [loading, setLoading] = useState(true)
  const [clipperJobs, setClipperJobs] = useState([])
  const localStats = useMemo(() => projectStats(), [])
  const localRecent = useMemo(() => loadProjects().filter(p => !p.demo).slice(0, 3), [])
  const clipper = {
    projects: clipperJobs.length + localStats.projects,
    clips: clipperJobs.reduce((n, job) => n + (job.clips?.length || 0), 0),
    active: clipperJobs.filter(isActiveJob).length,
    waiting: localStats.waiting,
  }
  const clipperRecent = [...clipperJobs.map(job => ({ id: job.id, title: job.source?.name || 'Video', created_at: job.created_at, note: job.status === 'done' ? `${job.clips?.length || 0} clips` : job.status })), ...localRecent.map(p => ({ id: p.id, title: p.title, created_at: p.created_at, note: 'saved, waiting for the engine' }))]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 3)

  useEffect(() => {
    Promise.all([
      fetchProjectLibrary().then(data => setLibrary(data.projects || [])).catch(() => {}),
      api.get('/api/v2/repurpose/jobs').then(({ data }) => setJobs(data.jobs || [])).catch(() => {}),
      fetchJobs().then(setClipperJobs).catch(() => {}),
    ]).finally(() => setLoading(false))
  }, [])

  const reClips = library.reduce((n, p) => n + (p.clips?.length || 0), 0)
  const active = jobs.filter(j => !['done', 'failed', 'interrupted'].includes(j.status)).length
  const recent = library.slice(0, 3)
  const hour = new Date().getHours()
  const greeting = hour < 5 ? 'Late night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="mc-root mc-app mc-dash">
      <div className="mc-bg" /><div className="mc-grain" />
      <header className="mc-app-head">
        <div>
          <span className="mc-eyebrow">Dashboard</span>
          <h1>{greeting}, {user.name || 'creator'}.</h1>
          <p>Two tools, one workspace. Start a new project or pick up where you left off.</p>
        </div>
      </header>

      <section className="mc-dash-tools">
        <Link to="/clipper" className="mc-dtool mc-dtool--clipper">
          <span className="mc-badge mc-badge--ember">Tool 1 · New</span>
          <h2>Clipper</h2>
          <p>Long video → many short clips. Paste a YouTube, Twitch, Kick, Drive or Dropbox link, or upload up to 2 GB.</p>
          <span className="mc-dtool-cta">New project<Icon name="arrowRight" size={18} /></span>
          <div className="mc-dtool-art" aria-hidden="true"><SampleClipCard clip={LANDING_CLIPS[1]} id="dt1" label="" /><SampleClipCard clip={LANDING_CLIPS[0]} id="dt2" label="" /></div>
        </Link>
        <article className="mc-dtool mc-dtool--re">
          <span className="mc-badge">Tool 2</span>
          <h2>Reclipper</h2>
          <p>One video → a post-ready short with hooks, captions and the full editor. Meme image posts too.</p>
          <div className="mc-dtool-links">
            <Link to="/tool" className="mc-btn"><Icon name="plus" size={18} />Create a clip</Link>
            <Link to="/posts" className="mc-btn mc-btn--ghost">Make a post</Link>
            <Link to="/projects" className="mc-btn mc-btn--ghost">Projects</Link>
            <Link to="/reclipper" className="mc-link-btn">Reclipper home<Icon name="arrowRight" size={15} /></Link>
          </div>
        </article>
      </section>

      <section className="mc-stats" aria-label="Your numbers">
        <Stat label="Reclipper clips" value={reClips} note="in your library" loading={loading} />
        <Stat label="Reclipper projects" value={library.length} loading={loading} />
        <Stat label="Rendering now" value={active} note="Reclipper jobs" loading={loading} />
        <Stat label="Clipper clips" value={clipper.clips} note={`${clipper.projects} project${clipper.projects === 1 ? '' : 's'}${clipper.active ? ` · ${clipper.active} working` : ''}${clipper.waiting ? ` · ${clipper.waiting} waiting for the engine` : ''}`} loading={loading} />
      </section>

      <section className="mc-dash-cols">
        <div className="mc-panel">
          <header className="mc-panel-head"><h3>Long to short (Clipper)</h3><Link to="/projects?tab=clipper">All</Link></header>
          {clipperRecent.length ? <ul className="mc-list">{clipperRecent.map(p => <li key={p.id}><Icon name="film" size={18} /><span><b>{p.title}</b><small>{new Date(p.created_at).toLocaleDateString()} · {p.note}</small></span></li>)}</ul>
            : <p className="mc-empty-line">No Clipper projects yet. <Link to="/clipper">Start one</Link></p>}
        </div>
        <div className="mc-panel">
          <header className="mc-panel-head"><h3>Reclipper projects</h3><Link to="/projects">All</Link></header>
          {loading ? <i className="mc-skel mc-skel--block" /> : recent.length ? <ul className="mc-list">{recent.map(p => <li key={p.project_id}><Icon name="folder" size={18} /><span><b>{p.clips?.[0]?.hook || p.title || 'Reclipper clip'}</b><small>{new Date(p.created_at).toLocaleDateString()}</small></span></li>)}</ul>
            : <p className="mc-empty-line">No Reclipper projects yet. <Link to="/tool">Create a clip</Link></p>}
        </div>
      </section>

      <section className="mc-panel mc-howto">
        <h3>How it works</h3>
        <ol>
          <li><b>Add a video.</b> Paste a link or upload a file in Clipper.</li>
          <li><b>Choose the part and the style.</b> Up to 1 hour per project, with the type, mood, length and format.</li>
          <li><b>Review, then generate.</b> Nothing starts until you press the final button.</li>
          <li><b>Edit or download.</b> Each clip opens in the editor.</li>
        </ol>
      </section>
    </div>
  )
}
