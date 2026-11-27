// ── CPU budget for the heavy child processes (ffmpeg, Whisper) ──
//
// ffmpeg and Whisper each default to using every core on the machine. Left
// alone, two pipelines plus an export put 12+ threads on 6 cores: measured load
// average hit 14.48 (~2.4x oversubscribed) and everything ran correspondingly
// slower. So the box hands out a fixed number of CPU slots, and each process
// that holds one sizes its own thread count from how many slots are in use.
//
// The budget is worked out from what is ACTUALLY running, not from the
// worst case. A fixed cap sized for the busiest moment is badly wrong the rest
// of the time: capping at 2 threads meant a single clip — the common case — used
// 2 of 6 cores and left four idle, making it roughly three times slower than
// with no cap at all. Dividing the cores among live jobs keeps the protection
// when the box is busy and gives a lone job the whole machine.
const os = require('os')
const { AsyncLocalStorage } = require('async_hooks')
const { createLimiter } = require('./concurrency')

const CPU_COUNT = Math.max(1, os.cpus()?.length || 1)

// How many CPU-heavy steps run at once, across everything: generation passes,
// Whisper, and export renders all draw from this one pool.
//
// This replaced a cap on whole PIPELINES. That cap counted a clip as busy even
// while it sat waiting on a Gemini reply with the cores completely idle, so a
// batch of five had three clips blocked behind two that weren't computing
// anything — and the wait grew a lot when the overlay prompt did. Gating the
// actual CPU steps instead lets every clip start immediately and lets all their
// network waits overlap, while the cores stay just as protected.
//
// Sized so each slot still gets a usable thread count. At CPU_COUNT/2 slots the
// divisor below lands on 2 threads per encode, and x264 at 2 threads is well
// below where it scales — that alone made generation roughly 3x slower. A third
// of the cores gives 3 threads per slot here and keeps the total at the core
// count. Do not raise it without reading the phase timings on the card first: if
// Whisper dominates, more concurrency only oversubscribes the cores and every
// clip takes longer.
// CPU_SLOTS env var lets an operator test a different value on this specific
// box without a code change — falls back to the formula above when unset.
// Same caution applies either way: don't raise it without checking phase
// timings first (see the comment block above).
const CPU_SLOTS = Math.max(2, Number(process.env.CPU_SLOTS) || Math.floor(CPU_COUNT / 3))

// Split so a generation job can never be fully starved by download traffic.
// Every export (a Download click, an editor Export) uses priority 0
// (acquireExportSlot below), and the shared-pool limiter always grants the
// lowest-priority WAITING request with no aging — generation priorities only
// start at 1 and climb, so priority 0 always wins a freed shared slot over
// any generation job, however long it's waited. GENERATION_RESERVED_SLOTS is
// carved OUT of CPU_SLOTS (not added on top, or this reopens the
// oversubscription CPU_SLOTS exists to prevent) and export can never touch
// it — a generation job's worst wait is now bounded by other generation
// jobs ahead of it in that one pool, not by however much download traffic
// keeps arriving.
const GENERATION_RESERVED_SLOTS = Math.max(1, Math.min(CPU_SLOTS - 1,
  Number(process.env.GENERATION_RESERVED_SLOTS) || 1))
const CONTESTED_SLOTS = Math.max(1, CPU_SLOTS - GENERATION_RESERVED_SLOTS)

const acquireGenerationReserved = createLimiter(GENERATION_RESERVED_SLOTS)
const acquireContested = createLimiter(CONTESTED_SLOTS)

// The clip a piece of work belongs to, carried implicitly.
//
// Priority has to reach every acquire site — the ffmpeg passes, Whisper, the
// frame extraction — and those sit behind detectAndCrop, composeCanvas, applyLogo
// and friends. Threading an extra argument through all of them would touch nine
// signatures for a value none of them care about, so it rides in async context
// instead: the router wraps each pipeline once, and everything it awaits, plus
// the AI chain it starts concurrently, inherits the number automatically.
const priorityStore = new AsyncLocalStorage()

// Run fn with every CPU slot it acquires (however deeply) tagged as belonging to
// this clip. Lower numbers are served first, so pass an increasing sequence.
//
// Also counts the generation as live until it settles, so background-only work
// (export pre-warm) can tell a generation is mid-flight even while it sits in a
// Gemini network wait holding no slot — see isIdleForBackgroundWork below.
let activeGenerations = 0
function runWithPriority(priority, fn) {
  activeGenerations += 1
  let result
  try {
    result = priorityStore.run(priority, fn)
  } catch (error) {
    activeGenerations -= 1
    throw error
  }
  return Promise.resolve(result).finally(() => { activeGenerations -= 1 })
}

// Heavy processes in flight. Kept as a plain counter rather than anything
// fancier because every mutation happens on the single Node thread, so it
// cannot race.
let activeHeavyJobs = 0

// Await a CPU slot, then call the returned function when the work is done —
// always from a `finally`, or the pool leaks a slot and eventually wedges.
//
// `priority` is the clip's sequence number: lower wins, so an older clip's later
// pass beats a newer clip's first one and a batch drains oldest-first instead of
// every clip finishing together at the end. Work with no clip behind it (an
// export) omits it and simply sorts last.
//
// Never call this from inside code that already holds a slot: the second
// acquire waits for a slot the first one is holding, and that job deadlocks
// forever. Today the only two acquire sites are runFfmpeg (repurpose_pipeline)
// and the Whisper spawn (transcriber), which never nest, plus the export render
// in main.js, which builds and spawns its own ffmpeg rather than going through
// runFfmpeg.
function acquireCpuSlot(priority = priorityStore.getStore()) {
  return new Promise(resolve => {
    let granted = false
    const take = releaseSlot => {
      // The other pool also granted — hand it straight back.
      if (granted) { releaseSlot(); return }
      granted = true
      activeHeavyJobs += 1
      let released = false
      resolve(function releaseCpuSlot() {
        if (released) return
        released = true
        activeHeavyJobs = Math.max(0, activeHeavyJobs - 1)
        releaseSlot()
      })
    }
    acquireGenerationReserved(priority).then(take)
    acquireContested(priority).then(take)
  })
}

// A lane only real exports (a Download click, an editor Export) can use. Priority
// 0 alone didn't stop a click waiting: priority only orders the queue, and with
// both shared slots held by 45-100s Whisper runs the click still waited for one
// to finish before encoding a single frame. An export takes whichever of this
// lane or a shared slot frees first, so it starts at once even while two
// generations run, and several clicks can still spread across free shared slots.
// It counts in activeHeavyJobs, so heavyJobThreads() still splits the cores
// across everything actually running.
const EXPORT_SLOTS = Math.max(1, Number(process.env.EXPORT_SLOTS) || 1)
const acquireExportLane = createLimiter(EXPORT_SLOTS)

function acquireExportSlot() {
  return new Promise(resolve => {
    let granted = false
    const take = releaseSlot => {
      // The other request also got a slot — hand it straight back.
      if (granted) { releaseSlot(); return }
      granted = true
      activeHeavyJobs += 1
      let released = false
      resolve(function releaseExportSlot() {
        if (released) return
        released = true
        activeHeavyJobs = Math.max(0, activeHeavyJobs - 1)
        releaseSlot()
      })
    }
    acquireExportLane(0).then(take)
    acquireContested(0).then(take)
  })
}

// Threads for a heavy process about to start. Call it after taking a slot, so
// the caller counts itself: with one clip running this hands over the whole box,
// and it only tightens when other work is actually live.
function heavyJobThreads() {
  return Math.max(1, Math.floor(CPU_COUNT / Math.max(1, activeHeavyJobs)))
}

// True only when nothing at all needs the CPU: no generation in progress (even
// one parked on a network call), no slot held, nobody queued. Priority can't
// protect generation from background work on its own — it only orders the
// waiting queue, and a running encode is never preempted — so background work
// has to stay out entirely unless the box is genuinely idle.
function isIdleForBackgroundWork() {
  return activeGenerations === 0 && activeHeavyJobs === 0
    && acquireGenerationReserved.pending() === 0 && acquireContested.pending() === 0
    && acquireExportLane.pending() === 0
}

module.exports = { CPU_COUNT, CPU_SLOTS, acquireCpuSlot, acquireExportSlot, heavyJobThreads, runWithPriority, isIdleForBackgroundWork }
