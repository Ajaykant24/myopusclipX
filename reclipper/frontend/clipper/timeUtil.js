// Time and limit helpers shared by the Clipper pages (no backend involved).

export const MAX_PROJECT_SECONDS = 60 * 60 // only one hour of a video is processed per project
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024 // 2 GB
export const MIN_RANGE_SECONDS = 10

export function formatTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = n => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

// "1:02:03", "62:03", "3723", "1h2m3s" -> seconds, or null when it can't be read.
export function parseTime(text) {
  const raw = String(text ?? '').trim().toLowerCase()
  if (!raw) return null
  const hms = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(raw)
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] || 0) * 3600 + Number(hms[2] || 0) * 60 + Number(hms[3] || 0)
  if (!/^\d+(:\d{1,2}){0,2}$/.test(raw)) return null
  const parts = raw.split(':').map(Number)
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0] * 3600 + parts[1] * 60 + parts[2]
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

// A long video becomes consecutive one-hour windows: 2.5 h -> [0-1:00:00, 1:00:00-2:00:00, 2:00:00-2:30:00].
// A tail shorter than MIN_RANGE_SECONDS is dropped (nothing useful in it).
export function planSplits(totalSeconds, windowSeconds = MAX_PROJECT_SECONDS) {
  const total = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const parts = []
  for (let start = 0; start < total; start += windowSeconds) {
    const end = Math.min(total, start + windowSeconds)
    if (end - start >= MIN_RANGE_SECONDS) parts.push({ start, end })
  }
  return parts
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

// Moves one end of the selected window. The window never goes over 1 hour or under the minimum: the other end follows.
export function moveRange({ start, end }, which, value, total) {
  let s = start
  let e = end
  if (which === 'start') {
    s = clamp(value, 0, e - MIN_RANGE_SECONDS)
    if (e - s > MAX_PROJECT_SECONDS) e = s + MAX_PROJECT_SECONDS
  } else {
    e = clamp(value, s + MIN_RANGE_SECONDS, total)
    if (e - s > MAX_PROJECT_SECONDS) s = e - MAX_PROJECT_SECONDS
  }
  return { start: Math.max(0, Math.round(s)), end: Math.min(total, Math.round(e)) }
}
