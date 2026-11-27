// Resumable, parallel chunk upload that does not give up (R135 + R136). Pure logic (the server calls are passed in) so it can be tested
// without a browser. The video is sent in small pieces, several at once. A dropped connection repeats one piece, and a network that is
// down for minutes is simply waited out: the upload carries on by itself when the connection is back.

export const fileKey = file => `${file.name}|${file.size}|${file.lastModified || 0}`

const sleepFor = ms => new Promise(resolve => setTimeout(resolve, ms))
const isCancel = error => error?.code === 'ERR_CANCELED' || error?.name === 'AbortError' || error?.canceled === true
const statusOf = error => error?.response?.status ?? error?.status ?? 0
const onlineNow = () => typeof navigator === 'undefined' || navigator.onLine !== false

// Resolves when the browser says the network is back (or the page is shown again), or after a few seconds anyway (the flag can be wrong).
function untilOnlineDefault(signal) {
  return new Promise(resolve => {
    if (typeof window === 'undefined') { setTimeout(resolve, 3000); return }
    let timer = null
    const finish = () => {
      clearTimeout(timer)
      window.removeEventListener('online', finish)
      document.removeEventListener('visibilitychange', onVisible)
      signal?.removeEventListener?.('abort', finish)
      resolve()
    }
    const onVisible = () => { if (document.visibilityState === 'visible') finish() }
    window.addEventListener('online', finish)
    document.addEventListener('visibilitychange', onVisible)
    signal?.addEventListener?.('abort', finish)
    timer = setTimeout(finish, 15000)
  })
}

// Keeps the phone's screen on while an upload runs (a sleeping phone pauses it). Returns a function that lets go. Best effort.
export function keepAwake() {
  let lock = null
  let released = false
  const take = async () => {
    try { if (!released && typeof navigator !== 'undefined' && navigator.wakeLock && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen') } catch { /* not allowed: fine */ }
  }
  const onVisible = () => { if (document.visibilityState === 'visible') take() }
  take()
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  return () => {
    released = true
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    try { lock?.release?.() } catch { /* already gone */ }
  }
}

export function formatSpeed(bytesPerSecond) {
  if (!bytesPerSecond || bytesPerSecond < 1024) return ''
  const mb = bytesPerSecond / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(mb >= 10 ? 0 : 1)} MB/s` : `${Math.round(bytesPerSecond / 1024)} KB/s`
}

export function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  if (seconds < 90) return 'less than a minute left'
  if (seconds < 3600) return `about ${Math.round(seconds / 60)} min left`
  return `about ${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min left`
}

// What can never be fixed by trying again (a login that ended, a file that is too big, a piece the server calls wrong).
// 404 is handled separately: the server forgot the upload, so it starts again once or twice.
function isDefinite(status) {
  return status >= 400 && status < 500 && status !== 404 && status !== 408 && status !== 425 && status !== 429
}

// api = { start({name,size,key}) -> {id,chunk_size,total,received[]}, put(id,index,blob,{signal,onBytes}), complete(id) -> result }
// onProgress(pct, { speed, eta, sent, total, waiting, offline }). Rejects only for definite problems or a cancel.
export async function uploadInChunks({
  file, api, onProgress, signal, parallel = 4, wait = sleepFor, now = Date.now,
  isOnline = onlineNow, untilOnline = untilOnlineDefault, stallMs = 20000, maxBackoffMs = 30000,
}) {
  const canceled = () => Object.assign(new Error('canceled'), { canceled: true })

  // One server call that is retried for as long as the problem is the network (or a busy server).
  const retrying = async (call, onWait) => {
    for (let tries = 0; ; tries += 1) {
      if (signal?.aborted) throw canceled()
      if (!isOnline()) { onWait?.(true); await untilOnline(signal); onWait?.(false); continue }
      try {
        return await call()
      } catch (error) {
        if (isCancel(error) || signal?.aborted) throw canceled()
        const status = statusOf(error)
        if (status === 404 || isDefinite(status)) throw error
        onWait?.(true)
        await wait(Math.min(maxBackoffMs, 1000 * 2 ** Math.min(tries, 5)))
        onWait?.(false)
      }
    }
  }

  const run = async restarts => {
    const session = await retrying(() => api.start({ name: file.name, size: file.size, key: fileKey(file) }), value => onProgress?.(0, { speed: 0, eta: NaN, sent: 0, total: file.size, waiting: value, offline: !isOnline() }))
    const chunkBytes = session.chunk_size
    const total = session.total
    const received = new Set(session.received || [])
    const lengthOf = index => (index === total - 1 ? file.size - index * chunkBytes : chunkBytes)
    const inFlight = new Map()
    const backingOff = new Set()
    let doneBytes = [...received].reduce((sum, index) => sum + lengthOf(index), 0)
    const samples = [{ t: now(), bytes: doneBytes }]
    let failure = null
    let limit = Math.max(1, parallel)           // pieces in flight at once: drops on a bad network, climbs back when it is clean
    const failures = []
    let lastFailureAt = 0
    let cleanSince = now()
    const running = new Set()

    const report = () => {
      const sent = doneBytes + [...inFlight.values()].reduce((sum, value) => sum + value, 0)
      const t = now()
      samples.push({ t, bytes: sent })
      while (samples.length > 2 && t - samples[0].t > 10000) samples.shift()
      const first = samples[0]
      const seconds = (t - first.t) / 1000
      const speed = seconds > 1 ? Math.max(0, (sent - first.bytes) / seconds) : 0
      const left = speed > 0 ? (file.size - sent) / speed : NaN
      const offline = !isOnline()
      const waiting = offline || (running.size > 0 && backingOff.size >= running.size)
      onProgress?.(Math.min(99, Math.round((sent / file.size) * 100)), { speed: waiting ? 0 : speed, eta: waiting ? NaN : left, sent, total: file.size, waiting, offline })
    }
    report()

    const noteFailure = () => {
      const t = now()
      lastFailureAt = t
      failures.push(t)
      while (failures.length && t - failures[0] > 30000) failures.shift()
      if (failures.length >= 2 && limit > 1) { limit = Math.max(1, Math.floor(limit / 2)); failures.length = 0 }
    }
    const noteSuccess = () => {
      const t = now()
      if (limit < parallel && t - lastFailureAt > 60000 && t - cleanSince > 60000) { limit += 1; cleanSince = t }
    }

    const sendPiece = async index => {
      const blob = file.slice(index * chunkBytes, index * chunkBytes + lengthOf(index))
      for (let tries = 0; !failure; tries += 1) {
        if (signal?.aborted) { failure = canceled(); return }
        if (!isOnline()) {
          backingOff.add(index); report()
          await untilOnline(signal)
          backingOff.delete(index)
          continue
        }
        // a piece that makes no progress for stallMs is cut off and repeated (a dead connection can hang for minutes)
        const guard = new AbortController()
        const onParentAbort = () => guard.abort()
        signal?.addEventListener?.('abort', onParentAbort)
        let stalled = false
        let timer = null
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; guard.abort() }, stallMs) }
        try {
          inFlight.set(index, 0)
          arm()
          await api.put(session.id, index, blob, { signal: guard.signal, onBytes: loaded => { arm(); inFlight.set(index, Math.min(loaded, lengthOf(index))); report() } })
          clearTimeout(timer)
          signal?.removeEventListener?.('abort', onParentAbort)
          inFlight.delete(index)
          doneBytes += lengthOf(index)
          received.add(index)
          noteSuccess()
          report()
          return
        } catch (error) {
          clearTimeout(timer)
          signal?.removeEventListener?.('abort', onParentAbort)
          inFlight.delete(index)
          if (signal?.aborted) { failure = failure || canceled(); return }
          if (isCancel(error) && !stalled) { failure = failure || error; return }
          const status = stalled ? 0 : statusOf(error)
          if (status === 404 || isDefinite(status)) { failure = failure || error; return }
          noteFailure()
          backingOff.add(index); report()
          await wait(Math.min(maxBackoffMs, 1000 * 2 ** Math.min(tries, 5)))
          backingOff.delete(index)
        }
      }
    }

    const queue = []
    for (let index = 0; index < total; index += 1) if (!received.has(index)) queue.push(index)

    while (!failure && (queue.length || running.size)) {
      while (!failure && queue.length && running.size < limit) {
        const piece = sendPiece(queue.shift())
        const tracked = piece.then(() => { running.delete(tracked) })
        running.add(tracked)
      }
      if (running.size) await Promise.race(running)
    }
    await Promise.all([...running])
    if (failure) {
      // The server lost the upload (restart, cleanup): start again with a fresh session.
      if (statusOf(failure) === 404 && restarts < 3) return run(restarts + 1)
      throw failure
    }
    try {
      return await retrying(() => api.complete(session.id), value => onProgress?.(99, { speed: 0, eta: NaN, sent: file.size, total: file.size, waiting: value, offline: !isOnline() }))
    } catch (error) {
      if (statusOf(error) === 404 && restarts < 3) return run(restarts + 1)
      throw error
    }
  }
  return run(0)
}
