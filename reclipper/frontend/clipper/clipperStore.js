// Everything the Clipper pages need from the server (the clip engine behind /api/clipper) plus a small LOCAL fallback.
// When the engine is not connected (the API says so in /api/clipper/status) a project is only SAVED on this device,
// never "processed", and the pages say so.
import { useEffect, useState } from 'react'
import { api, scopedKey } from '../lib/client'
import { uploadInChunks } from './chunkUpload'

// ── engine status ─────────────────────────────────────────────────────────────────────────────
const DEFAULT_STATUS = { loading: true, connected: false, configured: false, gemini: false, active: 0, queued: 0, limits: { max_seconds: 3600, max_upload_bytes: 2 * 1024 ** 3 } }

export async function fetchEngineStatus() {
  try {
    const { data } = await api.get('/api/clipper/status')
    return { ...DEFAULT_STATUS, ...data, loading: false }
  } catch {
    return { ...DEFAULT_STATUS, loading: false, failed: true }   // no answer at all: the network, not "the engine is off"
  }
}

// The status, refreshed every 20 s while a Clipper page is open.
export function useEngineStatus() {
  const [status, setStatus] = useState(DEFAULT_STATUS)
  useEffect(() => {
    let alive = true
    // A request that gets no answer (the phone lost its network) keeps the last known status: it must not look like
    // "the engine is not connected", which used to cancel a running upload.
    const load = () => fetchEngineStatus().then(value => { if (alive) setStatus(prev => (value.failed && prev.connected ? { ...prev, offline: true } : { ...value, offline: Boolean(value.failed) })) })
    load()
    const timer = setInterval(load, 20000)
    window.addEventListener('online', load)
    return () => { alive = false; clearInterval(timer); window.removeEventListener('online', load) }
  }, [])
  return status
}

const detailOf = error => error?.response?.data?.detail || error?.message || 'Something went wrong. Try again.'

export async function probeLink(url, signal) {
  try {
    const { data } = await api.post('/api/clipper/probe', { url }, { signal })
    return { ok: true, info: data }
  } catch (error) {
    if (error?.code === 'ERR_CANCELED') return { ok: false, canceled: true }
    return { ok: false, reason: detailOf(error), unavailable: error?.response?.status === 503 }
  }
}

// Sends the video to the server in 8 MB pieces, four at a time, each retried (R135): fast and resumable on a phone connection.
// onProgress gets (0-100, { speed, eta }). A server without the chunk routes gets the old single request.
export async function uploadVideo(file, onProgress, signal) {
  const chunked = {
    start: async body => (await api.post('/api/clipper/uploads', body, { signal })).data,
    put: (id, index, blob, { signal: abort, onBytes }) => api.put(`/api/clipper/uploads/${id}/chunks/${index}`, blob, {
      signal: abort, timeout: 0, headers: { 'Content-Type': 'application/octet-stream' }, onUploadProgress: event => onBytes?.(event.loaded || 0),
    }),
    complete: async id => (await api.post(`/api/clipper/uploads/${id}/complete`, {}, { signal, timeout: 0 })).data,
  }
  try {
    const upload = await uploadInChunks({ file, api: chunked, onProgress, signal })
    onProgress?.(100, {})
    return { ok: true, upload }
  } catch (error) {
    if (error?.code === 'ERR_CANCELED' || error?.canceled) return { ok: false, canceled: true }
    // An older server has no chunk routes (404 on the first call): use the single request.
    if (error?.response?.status === 404 && /\/uploads/.test(String(error?.config?.url || ''))) return uploadVideoSingle(file, onProgress, signal)
    return { ok: false, reason: detailOf(error) }
  }
}

async function uploadVideoSingle(file, onProgress, signal) {
  const form = new FormData()
  form.append('file', file, file.name)
  try {
    const { data } = await api.post('/api/clipper/upload', form, {
      signal, timeout: 0, maxBodyLength: Infinity, maxContentLength: Infinity,
      onUploadProgress: event => { if (event.total) onProgress?.(Math.min(99, Math.round((event.loaded / event.total) * 100)), {}) },
    })
    onProgress?.(100, {})
    return { ok: true, upload: data }
  } catch (error) {
    if (error?.code === 'ERR_CANCELED') return { ok: false, canceled: true }
    return { ok: false, reason: detailOf(error) }
  }
}

export async function createJob(payload) {
  try {
    const { data } = await api.post('/api/clipper/jobs', payload)
    return { ok: true, job: data }
  } catch (error) {
    return { ok: false, reason: detailOf(error) }
  }
}

export async function fetchJobs() {
  const { data } = await api.get('/api/clipper/jobs')
  return data.jobs || []
}

export async function fetchJob(id) {
  const { data } = await api.get(`/api/clipper/jobs/${id}`)
  return data
}

// Stops a waiting or running project (the engine stops within seconds and the project shows as stopped).
export async function cancelJob(id) {
  const { data } = await api.post(`/api/clipper/jobs/${id}/cancel`)
  return data
}

export async function removeJob(id) {
  await api.delete(`/api/clipper/jobs/${id}`)
}

export const isActiveJob = job => job.status === 'queued' || job.status === 'running' || job.status === 'importing'

// ── Hand-off from the landing page ────────────────────────────────────────────────────────────
// A visitor pastes a link or drops a file on the landing page, then signs up / in; the Clipper page picks it up.
// A File can't be stored in localStorage, so it lives in memory across the in-app navigation (a hard reload loses it;
// the link survives in sessionStorage).
let handoffFile = null
const HANDOFF_LINK_KEY = 'mc_handoff_link'

export function setHandoff({ file = null, link = '' } = {}) {
  handoffFile = file
  try { if (link) sessionStorage.setItem(HANDOFF_LINK_KEY, link); else sessionStorage.removeItem(HANDOFF_LINK_KEY) } catch { /* private mode */ }
}
export function peekHandoff() {
  let link = ''
  try { link = sessionStorage.getItem(HANDOFF_LINK_KEY) || '' } catch { /* private mode */ }
  return { file: handoffFile, link }
}
export function takeHandoff() {
  const value = peekHandoff()
  setHandoff({})
  return value
}
export function hasHandoff() {
  const { file, link } = peekHandoff()
  return Boolean(file || link)
}

// ── Projects (local only for now) ─────────────────────────────────────────────────────────────
const PROJECTS_KEY = () => scopedKey('clipper_projects_v1')

export function loadProjects() {
  try {
    const list = JSON.parse(localStorage.getItem(PROJECTS_KEY()) || '[]')
    return Array.isArray(list) ? list : []
  } catch { return [] }
}
function saveProjects(list) {
  try { localStorage.setItem(PROJECTS_KEY(), JSON.stringify(list.slice(0, 60))) } catch { /* storage full or blocked */ }
}

const uid = () => `cp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`

// draft = { source, ranges: [{start,end}], settings }. One project per range (a long video becomes several projects).
export function createProjects(draft) {
  const now = new Date().toISOString()
  const made = draft.ranges.map((range, index) => ({
    id: uid(),
    title: `${draft.source.name || 'Video'}${draft.ranges.length > 1 ? ` · part ${index + 1}` : ''}`,
    created_at: now,
    status: 'waiting_engine',
    source: draft.source,
    range,
    settings: draft.settings,
    clips: [],
  }))
  saveProjects([...made, ...loadProjects()])
  return made
}

export function deleteProject(id) {
  saveProjects(loadProjects().filter(project => project.id !== id))
}

// A clearly labelled DEMO project (drawn sample clips, no files) so the project screen can be reviewed.
export function createDemoProject() {
  const demo = {
    id: uid(),
    demo: true,
    title: 'Demo project · long podcast episode',
    created_at: new Date().toISOString(),
    status: 'done',
    source: { kind: 'demo', name: 'Demo episode', platform: '', duration: 3600 },
    range: { start: 0, end: 3600 },
    settings: { videoType: 'Podcast', moods: ['Funny'], prompt: '', length: '30-60', format: 'blur' },
    clips: [
      { id: 'd1', art: 'podcast', title: 'The take nobody expected', start: 412, end: 449, layout: 'blur' },
      { id: 'd2', art: 'podcast', title: 'Where it all went wrong', start: 1260, end: 1301, layout: 'blur' },
      { id: 'd3', art: 'vlog', title: 'A story in 38 seconds', start: 1980, end: 2018, layout: 'meme' },
      { id: 'd4', art: 'stream', title: 'The reaction', start: 2711, end: 2745, layout: 'twitch' },
      { id: 'd5', art: 'meme', title: 'Caption on top, scene below', start: 3120, end: 3147, layout: 'meme' },
      { id: 'd6', art: 'blur', title: 'Hook above the video', start: 3380, end: 3427, layout: 'blur' },
    ],
  }
  saveProjects([demo, ...loadProjects()])
  return demo
}

export function projectStats() {
  const projects = loadProjects().filter(project => !project.demo)
  return {
    projects: projects.length,
    waiting: projects.filter(project => project.status === 'waiting_engine' || project.status === 'queued').length,
    clips: projects.reduce((total, project) => total + (project.clips?.length || 0), 0),
  }
}

export const VIDEO_TYPES = ['Podcast', 'Stream / gaming', 'Vlog', 'Interview', 'Music', 'Commercial / ad', 'Tutorial', 'Sports', 'Movie / TV', 'Other']
export const MOODS = ['Funny', 'Sarcastic', 'Serious', 'Exciting', 'Emotional', 'Shocking', 'Wholesome', 'Dramatic']
export const LENGTHS = [
  { id: 'auto', label: 'Auto', hint: 'AI picks, 7 s and up' },
  { id: '7-30', label: '7–30 s', hint: 'Quick hits' },
  { id: '30-60', label: '30–60 s', hint: 'The sweet spot' },
  { id: '60-90', label: '60–90 s', hint: 'Full moments' },
]
// The output size (frontend/canvas.js): every format except Meme (always 9:16) takes any size (R160).
export const OUTPUT_CANVASES = [
  { id: '9:16', label: '9:16', hint: 'Reels, TikTok, Shorts' },
  { id: '4:5', label: '4:5', hint: 'Instagram feed' },
  { id: '3:4', label: '3:4', hint: 'Tall feed post' },
  { id: '1:1', label: '1:1', hint: 'Square' },
  { id: '16:9', label: '16:9', hint: 'Wide' },
]
export const OUTPUT_FORMATS = [
  { id: 'meme', label: 'Meme', hint: 'Logo, text on top, video below' },
  { id: 'blur', label: 'Blur + hook', hint: 'Full-width video on a blurred background, big hook above' },
  { id: 'twitch', label: 'Twitch-style', hint: 'Facecam on top, gameplay below. A clip with no camera uses the Reddit layout' },
  { id: 'speaker', label: 'Speaker follow', hint: 'Tall video that follows the speaker\'s face' },
  { id: 'split2', label: 'Podcast split', hint: 'Two people stacked, one panel each' },
]
