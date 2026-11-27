// Minimal async concurrency limiter with priority.
//
// Used by cpu_budget.js for the shared CPU-slot pool that every ffmpeg pass,
// Whisper run and export render draws from. Left alone, each of those grabs the
// whole box: under a batch that pushed load past 2x the core count.
//
// Priority matters as much as the cap. Plain FIFO hands slots out in REQUEST
// order, so a freshly uploaded clip's first pass cuts ahead of an older clip's
// final pass. With a fixed number of cores that does not slow the batch down —
// CPU work is conserved — but it makes every clip finish at the END of the batch
// instead of one after another, which reads as "10 minutes per clip". Serving
// the lowest priority number first (the oldest clip) drains the batch in order,
// so the first clip appears quickly and the rest follow steadily.
function createLimiter(maxConcurrent) {
  const limit = Math.max(1, maxConcurrent)
  let running = 0
  const waiting = []

  const next = () => {
    if (running >= limit || !waiting.length) return
    // Lowest priority number wins; ties break by arrival order, so equal-priority
    // callers still behave exactly like the FIFO this replaced.
    let bestIndex = 0
    for (let index = 1; index < waiting.length; index += 1) {
      if (waiting[index].priority < waiting[bestIndex].priority) bestIndex = index
    }
    running += 1
    const [{ start }] = waiting.splice(bestIndex, 1)
    start()
  }

  // Resolves once a slot is free, and never rejects — callers await it, do their
  // work, then must call the returned release() in a finally block. `priority`
  // is any number; lower goes first. Omitted means "no preference", which sorts
  // behind everything that does have one.
  function acquire(priority = Number.MAX_SAFE_INTEGER) {
    return new Promise(resolve => {
      const start = () => resolve(() => {
        running -= 1
        next()
      })
      waiting.push({ start, priority })
      next()
    })
  }
  acquire.pending = () => waiting.length
  return acquire
}

module.exports = { createLimiter }
