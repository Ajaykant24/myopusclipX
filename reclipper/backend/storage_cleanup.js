// Keeps the server's disk from filling up.
//
// The disk filled to 100% twice: every write then failed (ENOSPC), so clips couldn't be made,
// saved or downloaded, and nginx couldn't even buffer a request ("Cannot reach backend"). The
// 7-day project sweep (main.js sweepExpiredProjects) only removes files of projects it knows
// about, and three kinds of files were never removed at all:
//   - work folders in the container's temp dir: each finished clip kept a full copy of its
//     video there (for an unused /rerender), and failed or interrupted jobs left whole folders;
//   - download copies (export_<clip>_<hash>.mp4): one per clip for every change of settings or
//     app version, each kept until the clip's project expired, and pre-warm renders one per
//     clip on every Projects visit;
//   - files no project points to any more (left over from failed writes or older code).
// Everything here is safe to delete: temp files are scratch space, a download copy is rebuilt
// on the next Download, and nothing is ever kept past the 7-day retention anyway. Clips younger
// than 7 days are never touched.
const fs = require('fs')
const os = require('os')
const path = require('path')

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const GB = 1024 ** 3

// Prefixes of the temp folders/files the pipeline creates in os.tmpdir().
const TEMP_PREFIXES = ['repurpose_v2_', 'repurpose_', 'upload_', 'gemini_frames_', 'whisper-']
// No job runs anywhere near this long, so anything older was left behind.
const TEMP_MAX_AGE_MS = 6 * HOUR
// A download copy nobody has used for a day is rebuilt on its next Download.
const EXPORT_UNUSED_MS = DAY
// An older copy of a clip whose settings have since changed (a newer copy exists).
const EXPORT_SUPERSEDED_MS = HOUR
// When free space drops below this, download copies are removed oldest first until twice this
// is free, and background pre-warm stops making new ones.
const LOW_FREE_MIN_BYTES = 10 * GB
const LOW_FREE_SHARE = 0.05
// Below this a write can actually fail, so even download copies in use go.
const CRITICAL_FREE_BYTES = 3 * GB
// Download copies used this recently are kept while the disk is only low: when something outside
// the app is filling the disk (Docker images, logs), clearing them can't get back to the target,
// and used to delete the copy made a minute earlier before every download, so downloading the same
// clip again was a full render every time.
const RECENT_EXPORT_MS = 2 * HOUR

// export_<clip id>_<16 hex hash><version suffixes>.mp4 (main.js /export/preview).
const EXPORT_NAME = /^export_(.+)_[0-9a-f]{16}[a-z0-9]*\.mp4$/
// Leftovers of an export interrupted by a restart: the half-written video and the overlay PNG.
const EXPORT_LEFTOVER = /(\.tmp-[0-9a-f]+\.mp4|^[0-9a-f]{24}\.png)$/

function listDir(dir) {
  try { return fs.readdirSync(dir) } catch { return [] }
}

function statOf(file) {
  try { return fs.statSync(file) } catch { return null }
}

function sizeOf(target) {
  const stat = statOf(target)
  if (!stat) return 0
  if (!stat.isDirectory()) return stat.size
  return listDir(target).reduce((sum, name) => sum + sizeOf(path.join(target, name)), 0)
}

function removeAll(target, totals) {
  const bytes = sizeOf(target)
  try {
    fs.rmSync(target, { recursive: true, force: true })
    totals.files += 1
    totals.bytes += bytes
    return true
  } catch {
    return false
  }
}

function diskSpace(dir) {
  if (typeof fs.statfsSync !== 'function') return null
  try {
    const stats = fs.statfsSync(dir)
    return { free: stats.bavail * stats.bsize, total: stats.blocks * stats.bsize }
  } catch {
    return null
  }
}

function lowFreeBytes(space) {
  return Math.max(LOW_FREE_MIN_BYTES, space.total * LOW_FREE_SHARE)
}

function createStorageCleanup({ clipsDir, oldFileDirs = [], retentionDays = 7, isActiveTemp = () => false, filesInUse = () => new Set() }) {
  const retentionMs = retentionDays * DAY

  function report(label, totals) {
    if (totals.files) console.log(`[storage] ${label}: removed ${totals.files} item(s), ${(totals.bytes / GB).toFixed(2)} GB freed`)
  }

  // Work folders and uploads left in the temp dir by finished, failed or interrupted jobs.
  function sweepTemp(now = Date.now()) {
    const totals = { files: 0, bytes: 0 }
    const tempDir = os.tmpdir()
    for (const name of listDir(tempDir)) {
      if (!TEMP_PREFIXES.some(prefix => name.startsWith(prefix))) continue
      if (isActiveTemp(name)) continue
      const full = path.join(tempDir, name)
      const stat = statOf(full)
      if (stat && now - stat.mtimeMs > TEMP_MAX_AGE_MS) removeAll(full, totals)
    }
    report('Temp leftovers', totals)
    return totals
  }

  function exportFiles() {
    const files = []
    for (const name of listDir(clipsDir)) {
      const match = EXPORT_NAME.exec(name)
      if (!match) continue
      const full = path.join(clipsDir, name)
      const stat = statOf(full)
      if (stat && stat.isFile()) files.push({ full, clip: match[1], used: stat.mtimeMs })
    }
    return files
  }

  // Download copies: unused for a day, or replaced by a newer copy of the same clip an hour
  // ago. A cache hit refreshes the file's time (touchExport), so copies in use stay.
  function sweepExports(now = Date.now()) {
    const totals = { files: 0, bytes: 0 }
    const files = exportFiles()
    const newest = new Map()
    for (const file of files) newest.set(file.clip, Math.max(newest.get(file.clip) || 0, file.used))
    for (const file of files) {
      const unused = now - file.used
      const superseded = file.used < newest.get(file.clip) && unused > EXPORT_SUPERSEDED_MS
      if (unused > EXPORT_UNUSED_MS || superseded) removeAll(file.full, totals)
    }
    for (const name of listDir(clipsDir)) {
      if (!EXPORT_LEFTOVER.test(name)) continue
      const full = path.join(clipsDir, name)
      const stat = statOf(full)
      if (stat && stat.isFile() && now - stat.mtimeMs > TEMP_MAX_AGE_MS) removeAll(full, totals)
    }
    report('Old download copies', totals)
    return totals
  }

  // The 7-day rule by file age, so files no project record points to (left by a failed write
  // or older code) can't stay forever. Projects themselves are expired by main.js, so a file a
  // project still points to is left to that.
  function sweepOldFiles(now = Date.now()) {
    const totals = { files: 0, bytes: 0 }
    const inUse = filesInUse()
    for (const dir of [clipsDir, ...oldFileDirs]) {
      for (const name of listDir(dir)) {
        if (dir === clipsDir && inUse.has(name)) continue
        const full = path.join(dir, name)
        const stat = statOf(full)
        if (stat && stat.isFile() && now - stat.mtimeMs > retentionMs) removeAll(full, totals)
      }
    }
    report(`Files older than ${retentionDays} days`, totals)
    return totals
  }

  function isDiskLow() {
    const space = diskSpace(clipsDir)
    return Boolean(space && space.free < lowFreeBytes(space))
  }

  // Safety net: if the disk still gets low, remove download copies (least recently used first)
  // until there's room again. They're only a cache, so nothing is lost.
  function ensureFreeSpace() {
    const space = diskSpace(clipsDir)
    if (!space) return
    const low = lowFreeBytes(space)
    if (space.free >= low) return
    const totals = { files: 0, bytes: 0 }
    const target = low * 2
    const critical = space.free < CRITICAL_FREE_BYTES
    const keepAfter = Date.now() - RECENT_EXPORT_MS
    for (const file of exportFiles().sort((a, b) => a.used - b.used)) {
      // Re-read the real free space each time: a file still being downloaded only frees its
      // space once the download finishes, so the sizes alone can't be trusted.
      const now = diskSpace(clipsDir)
      if (now && now.free >= target) break
      // Oldest first, so once the copies reach recently used ones, only a critical disk goes on.
      if (!critical && file.used > keepAfter) break
      removeAll(file.full, totals)
    }
    report('Low disk space', totals)
    const after = diskSpace(clipsDir)
    if (after && after.free < low) {
      console.warn(`[storage] Disk still low after clearing download copies: ${(after.free / GB).toFixed(1)} GB free of ${(after.total / GB).toFixed(0)} GB. Something outside the app's files is using the space (Docker images, system logs).`)
    }
  }

  // Marks a download copy as just used, so the sweeps keep it.
  function touchExport(file) {
    try {
      const now = new Date()
      fs.utimesSync(file, now, now)
    } catch { /* best effort */ }
  }

  function sweepAll() {
    try {
      sweepTemp()
      sweepExports()
      sweepOldFiles()
      ensureFreeSpace()
    } catch (error) {
      // Never let a cleanup problem take the API down.
      console.error('[storage] Cleanup failed (non-fatal):', error.message)
    }
  }

  return { sweepAll, sweepTemp, sweepExports, sweepOldFiles, ensureFreeSpace, isDiskLow, touchExport }
}

module.exports = { createStorageCleanup, TEMP_MAX_AGE_MS, EXPORT_UNUSED_MS, EXPORT_SUPERSEDED_MS, RECENT_EXPORT_MS, CRITICAL_FREE_BYTES }
