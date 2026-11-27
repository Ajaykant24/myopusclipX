// The API's side of the admin panel's "Update Server" button (R144). The real work is done by the updater container
// (reclipper/updater/run.sh), which is the only thing allowed to control Docker: this file only leaves it a request and reads back
// its status, through a shared folder (STORAGE_DIR/updater). Nothing from the web request reaches a command.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const lazy = () => require('./main')
const dir = () => process.env.UPDATER_DIR || path.join(path.dirname(lazy().DATA_DIR), 'updater')
const file = name => path.join(dir(), name)

const HEARTBEAT_FRESH_SECONDS = 60
const RUNNING_STALE_MS = 40 * 60 * 1000

function readJson(name) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')) } catch { return null }
}

// True while the updater container is running (it touches `heartbeat` every few seconds).
function alive(now = Date.now()) {
  try {
    const seconds = Number(String(fs.readFileSync(file('heartbeat'), 'utf8')).trim())
    return Number.isFinite(seconds) && now / 1000 - seconds < HEARTBEAT_FRESH_SECONDS
  } catch { return false }
}

function status() {
  const current = readJson('status.json')
  return current && typeof current === 'object' ? current : null
}

function running(now = Date.now()) {
  const current = status()
  if (!current || current.state !== 'running') return false
  const started = Date.parse(current.started || '')
  return !Number.isFinite(started) || now - started < RUNNING_STALE_MS
}

function logTail(lines = 30) {
  try { return fs.readFileSync(file('log.txt'), 'utf8').split('\n').filter(Boolean).slice(-lines) } catch { return [] }
}

// Leaves a request for the updater. Returns { id } or throws { status: 409 } when an update is already running.
function request() {
  if (running()) { const error = new Error('An update is already running.'); error.status = 409; throw error }
  fs.mkdirSync(dir(), { recursive: true })
  const id = crypto.randomBytes(6).toString('hex')
  const tmp = file(`request.json.${id}`)
  fs.writeFileSync(tmp, JSON.stringify({ id, at: new Date().toISOString() }))
  fs.renameSync(tmp, file('request.json'))        // atomic: the updater never sees half a file
  return { id }
}

// What the admin page shows: the updater's state, the status of the latest update and a few log lines.
function report() {
  return { updater: alive() ? 'alive' : 'missing', status: status(), log: logTail() }
}

module.exports = { alive, status, running, request, report, logTail, dir }
