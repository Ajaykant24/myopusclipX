// Safe lazy pages (R138). Every page is its own JS file; after a new deploy an open tab still asks for the OLD file names,
// which no longer exist, and a failed download used to blank the whole app. Here a failed download is retried (a flaky phone
// network), and when the file is really gone the app reloads ONCE to pick up the new build instead of staying white.
import { lazy } from 'react'

const RELOAD_KEY = 'rc_chunk_reload_at'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export const isChunkError = error => /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Loading chunk|Loading CSS chunk/i.test(String(error?.message || error || ''))

// Reloads the page once per minute at most (never a reload loop), and never while the phone is offline (a reload would show the
// browser's own offline page). Returns true when a reload was started.
export function reloadOnceForNewBuild(now = Date.now(), reload = () => window.location.reload()) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0)
    if (last && now - last < 60000) return false
    sessionStorage.setItem(RELOAD_KEY, String(now))
  } catch { return false }
  reload()
  return true
}

export function clearReloadGuard() {
  try { sessionStorage.removeItem(RELOAD_KEY) } catch { /* storage blocked */ }
}

// Runs the import; when the file cannot be downloaded the app reloads once (see above). The browser remembers a failed module
// download for as long as the page stays open, so asking again in the same page does not help: retries defaults to 1 and a
// reload is the real retry. Resolves to { pending: true } when it started the reload.
export async function loadWithRetry(load, { retries = 1, wait = sleep, reload = reloadOnceForNewBuild } = {}) {
  let last = null
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const module = await load()
      clearReloadGuard()
      return { module }
    } catch (error) {
      last = error
      if (!isChunkError(error)) throw error
      if (attempt < retries - 1) await wait(500 * 2 ** attempt)
    }
  }
  if (reload()) return { pending: true }
  throw last
}

// load = () => import('./Page.jsx'); the same loader is used to prefetch the page.
export function lazyPage(load, options) {
  return lazy(async () => {
    const result = await loadWithRetry(load, options)
    return result.pending ? new Promise(() => {}) : result.module     // reloading: keep the loader up until the page restarts
  })
}
