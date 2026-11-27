// Pieces shared by the Clipper project list (a compact card in Projects) and the project page (all clips).
import { useState } from 'react'
import Icon from './icons'
import { LENGTHS, OUTPUT_FORMATS } from './clipperStore'
import { formatTime } from './timeUtil'
import { fetchProjectLibrary, resolveUrl } from '../lib/client'

export const STATUS = {
  waiting_engine: { label: 'Waiting for the clip engine', tone: 'ember' },
  queued: { label: 'Starting', tone: 'ember' },
  running: { label: 'Working', tone: 'ember' },
  importing: { label: 'Finishing', tone: 'ember' },
  done: { label: 'Ready', tone: 'ok' },
  failed: { label: 'Failed', tone: 'danger' },
}
export const VERDICT = { post: ['Worth posting', 'ok'], maybe: ['Maybe', 'ember'], unchecked: ['Not checked by AI', ''] }

export function dayLabel(iso) {
  const d = new Date(iso)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

// "1 h 12 min" / "8 min" for how long a project has been running
export function formatElapsed(seconds) {
  const minutes = Math.max(0, Math.round((Number(seconds) || 0) / 60))
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min` : `${minutes} min`
}

export const formatLabel = id => OUTPUT_FORMATS.find(f => f.id === id)?.label || ''

export const summaryLine = settings => {
  const s = settings || {}
  const length = LENGTHS.find(l => l.id === s.length)?.label
  return [s.videoType === 'Other' ? s.customType || 'Other' : s.videoType, length, formatLabel(s.format)].filter(Boolean).join(' · ')
}

// Opens a clip in the same editor Reclipper uses. The editor reads the clip's own settings (its format, text, subtitles),
// so a clip opens the way it was made. `returnTo` is where the editor's back button goes.
export async function openInEditor(navigate, { clipId, projectIds = [], returnTo = '/projects?tab=clipper', setError }) {
  try {
    const library = await fetchProjectLibrary()
    const projects = library.projects || []
    const all = projectIds.length ? projectIds.map(id => projects.find(project => project.project_id === id)?.clips?.[0]).filter(Boolean) : []
    const clip = all.find(item => item.clip_id === clipId) || projects.flatMap(project => project.clips || []).find(item => item.clip_id === clipId)
    if (!clip) { setError?.('This clip is not available any more.'); return }
    const project = projects.find(item => item.clips?.some(c => c.clip_id === clipId))
    const list = all.length ? all : [clip]
    const payload = clip.editor_payload || {}
    try {
      localStorage.setItem('editClip', JSON.stringify(clip))
      localStorage.setItem('editClipList', JSON.stringify(list))
      localStorage.setItem('editClipProjectId', project?.project_id || '')
    } catch { /* storage blocked */ }
    navigate(`/editor/${clip.clip_id}`, { state: { clip, clipList: list, projectId: project?.project_id, returnTo, bgType: payload.bgType || clip.background_type, bgColor: payload.bgCustomColor || clip.background_color, blurOpacity: clip.blur_opacity } })
  } catch {
    setError?.('Could not open the editor. Try again.')
  }
}

export function CopyButton({ text }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" className="mc-btn mc-btn--ghost mc-btn--sm mc-copy" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1800) } catch { /* clipboard blocked */ }
    }}><Icon name={done ? 'check' : 'link'} size={15} />{done ? 'Copied' : 'Copy caption'}</button>
  )
}

// The Clipper-only facts under a clip's 9:16 card: verdict, length, where it is in the video, why it was picked.
export function ClipExtras({ clip }) {
  const [label, tone] = VERDICT[clip.verdict] || VERDICT.unchecked
  const text = clip.caption || ''
  return (
    <div className="mc-clip-extras">
      <div className="mc-clip-badges">
        <span className={`mc-badge${tone ? ` mc-badge--${tone}` : ''}`}>{label}</span>
        {clip.category ? <span className="mc-badge">{clip.category}</span> : null}
        <span className="mc-badge"><Icon name="clock" size={11} />{formatTime(clip.duration)}</span>
      </div>
      {clip.video_start != null ? <small className="mc-clip-when">{formatTime(clip.video_start)} – {formatTime(clip.video_end)} in the video</small> : null}
      {clip.why || clip.why_it_works || (clip.reasons || []).length ? (
        <details className="mc-clip-more">
          <summary>Why this clip</summary>
          {clip.why ? <p>{clip.why}</p> : null}
          {clip.why_it_works ? <p>{clip.why_it_works}</p> : null}
          {(clip.reasons || []).length ? <p>Signals: {clip.reasons.join(', ')}.</p> : null}
          {text ? <CopyButton text={text} /> : null}
        </details>
      ) : null}
    </div>
  )
}

export function ClipCard({ clip, onEdit }) {
  if (!clip.available) return <div className="mc-expired">Clip {clip.rank} has expired. Clips are kept for 7 days.</div>
  const [label, tone] = VERDICT[clip.verdict] || VERDICT.unchecked
  const text = clip.caption || ''
  return (
    <div className="mc-proj-clip">
      <video src={resolveUrl(clip.clip_url)} poster={resolveUrl(clip.thumb_url)} controls playsInline preload="none" className="mc-clip-video" />
      <div className="mc-clip-badges">
        <span className={`mc-badge${tone ? ` mc-badge--${tone}` : ''}`}>{label}</span>
        {clip.category ? <span className="mc-badge">{clip.category}</span> : null}
        <span className="mc-badge"><Icon name="clock" size={11} />{formatTime(clip.duration)}</span>
      </div>
      <strong className="mc-clip-hooktext">{clip.hook || clip.title}</strong>
      {clip.video_start != null ? <small className="mc-clip-when">{formatTime(clip.video_start)} – {formatTime(clip.video_end)} in the video</small> : null}
      {clip.why || clip.why_it_works || (clip.reasons || []).length ? (
        <details className="mc-clip-more">
          <summary>Why this clip</summary>
          {clip.why ? <p>{clip.why}</p> : null}
          {clip.why_it_works ? <p>{clip.why_it_works}</p> : null}
          {(clip.reasons || []).length ? <p>Signals: {clip.reasons.join(', ')}.</p> : null}
          {text ? <CopyButton text={text} /> : null}
        </details>
      ) : null}
      <div className="mc-proj-clip-actions">
        <a className="mc-btn mc-btn--sm" href={resolveUrl(clip.clip_url)} download><Icon name="download" size={16} />Download</a>
        <button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => onEdit(clip)}><Icon name="edit" size={16} />Edit</button>
      </div>
    </div>
  )
}
