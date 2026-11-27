// A real example of a format: the newest clip on the account that was made in it, drawn as its own 9:16 card (layout, text, facecam split).
import { useEffect, useState } from 'react'
import { RepurposeProjectCard } from '../../Projects'
import { clipFormat, isAutoClip } from '../../formats'
import { fetchProjectLibrary, setServerDefaultLogo } from '../../lib/client'

// create-page format id -> the editor's format id
const FORMAT_OF = { meme: 'meme', blur: 'reddit', twitch: 'twitch', speaker: 'speaker', split2: 'split2', auto: 'auto' }
let libraryPromise = null

function loadLibrary() {
  if (!libraryPromise) {
    libraryPromise = fetchProjectLibrary().then(data => { setServerDefaultLogo(data.default_logo); return data.projects }).catch(() => { libraryPromise = null; return [] })
  }
  return libraryPromise
}

// The newest project whose clip is in `format` and still has its file.
export function newestProjectIn(projects, formatId) {
  const want = FORMAT_OF[formatId]
  const sorted = [...projects].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  return sorted.find(project => {
    const clip = project.clips?.[0]
    return clip?.clip_url && clip?.thumb_url && (want === 'auto' ? isAutoClip(clip) : clipFormat(clip.editor_payload || {}, clip) === want && !isAutoClip(clip))
  }) || null
}

export default function FormatExample({ formatId, fallback, onFound }) {
  const [project, setProject] = useState(undefined)
  useEffect(() => {
    let cancelled = false
    loadLibrary().then(projects => { if (!cancelled) { const found = newestProjectIn(projects, formatId); setProject(found); onFound?.(Boolean(found)) } })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formatId])
  if (!project) return fallback
  return <RepurposeProjectCard project={project} previewOnly prewarmReady={false} onEdit={() => {}} />
}
