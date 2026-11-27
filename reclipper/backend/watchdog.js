// Hang watchdog. If the main thread stops answering (a busy loop or a long sync job blocks the
// event loop, so no request is served, not even /health), a worker thread notices, records where
// the main thread is stuck and kills the process, so Docker (restart: unless-stopped) brings the
// API back in seconds instead of it staying frozen for hours.
//
// The stuck spot is read with the inspector: the worker connects to the main thread and pauses
// it, which works even inside a busy JS loop. The report goes straight to stderr (the worker's
// console would wait on the blocked main thread) and to hang-reports.log in the data folder:
//   docker logs reclipper-api 2>&1 | grep -A25 "HANG"
// Off with DISABLE_WATCHDOG=1.

const fs = require('fs')
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads')

const PING_MS = 5000
const STALL_MS = 60000
const REPORT_TIMEOUT_MS = 5000

function startWatchdog({ reportFile }) {
  if (process.env.DISABLE_WATCHDOG === '1') return null
  const worker = new Worker(__filename, { workerData: { watchdog: true, reportFile, stallMs: Number(process.env.WATCHDOG_STALL_MS) || STALL_MS } })
  worker.on('message', message => { if (message === 'ping') worker.postMessage('pong') })
  worker.on('error', error => console.warn('[watchdog] stopped:', error.message))
  worker.unref()
  return worker
}

function runWorker() {
  const { reportFile, stallMs } = workerData
  let lastPong = Date.now()
  let reporting = false
  parentPort.on('message', message => { if (message === 'pong') lastPong = Date.now() })

  const write = text => {
    try { fs.writeSync(2, text) } catch { /* no stderr */ }
    try { if (reportFile) fs.appendFileSync(reportFile, text) } catch { /* not writable */ }
  }
  const finish = lines => {
    write(`${lines.join('\n')}\n[watchdog] Restarting the API.\n`)
    process.kill(process.pid, 'SIGKILL')
  }

  const report = () => {
    reporting = true
    const seconds = Math.round((Date.now() - lastPong) / 1000)
    const header = `[watchdog] HANG ${new Date().toISOString()}: the API has not answered for ${seconds}s.`
    const timer = setTimeout(() => finish([header, '[watchdog] Could not read where it is stuck.']), REPORT_TIMEOUT_MS)
    try {
      const inspector = require('inspector')
      const session = new inspector.Session()
      session.connectToMainThread()
      // Frames name their script by id; enabling the debugger lists every script with its file.
      const files = new Map()
      session.on('Debugger.scriptParsed', ({ params }) => files.set(params.scriptId, params.url))
      session.on('Debugger.paused', ({ params }) => {
        clearTimeout(timer)
        const frames = (params.callFrames || []).slice(0, 20).map(frame => {
          const { lineNumber, columnNumber } = frame.location
          const file = String(frame.url || files.get(frame.location.scriptId) || '?').replace(/^file:\/\//, '')
          return `    at ${frame.functionName || '(anonymous)'} (${file}:${lineNumber + 1}:${columnNumber + 1})`
        })
        finish([header, '[watchdog] Stuck at:', ...frames])
      })
      session.post('Debugger.enable', () => session.post('Debugger.pause'))
    } catch (error) {
      clearTimeout(timer)
      finish([header, `[watchdog] Could not read where it is stuck: ${error.message}`])
    }
  }

  setInterval(() => {
    parentPort.postMessage('ping')
    if (!reporting && Date.now() - lastPong > stallMs) report()
  }, PING_MS)
}

if (!isMainThread && workerData?.watchdog) runWorker()

module.exports = { startWatchdog }
