// The admin "Update Server" button (R144): the API leaves a request for the updater container and reports its status; without the
// updater it keeps its old behaviour. The updater's own script is tested by updater/test/run_test.sh.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-test-'))
process.env.STORAGE_DIR = STORAGE
process.env.REPO_DIR = path.join(STORAGE, 'no-repo-here')       // the legacy path must fail at git pull, never exit the process

let app, base
const api = (method, route, token = 'admin') => fetch(`${base}${route}`, { method, headers: { authorization: `Bearer ${token}` } })
  .then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }))
const updaterDir = () => path.join(STORAGE, 'updater')

test('set up', async () => {
  fs.mkdirSync(path.join(STORAGE, 'data'), { recursive: true })
  fs.writeFileSync(path.join(STORAGE, 'data', 'users.json'), JSON.stringify([
    { id: 'admin', email: 'kantajay381@gmail.com', name: 'Admin', role: 'admin', status: 'approved', plan: 'Pro', settings: {} },
    { id: 'user_b', email: 'b@x.co', name: 'B', role: 'user', status: 'approved', plan: 'Pro', settings: {} },
  ]))
  const main = require('../main')
  app = main.app.listen(0)
  await new Promise(resolve => app.on('listening', resolve))
  base = `http://127.0.0.1:${app.address().port}`
})

test('only an admin can deploy or read the status', async () => {
  assert.equal((await api('POST', '/admin/deploy', 'user_b')).status, 403)
  assert.equal((await api('GET', '/admin/deploy/status', 'user_b')).status, 403)
  assert.equal((await api('GET', '/admin/version', 'user_b')).status, 403)
})

test('without the updater: reported as missing, and the old pull-and-restart path is used', async () => {
  const report = await api('GET', '/admin/deploy/status')
  assert.equal(report.status, 200)
  assert.equal(report.json.updater, 'missing')
  const deploy = await api('POST', '/admin/deploy')
  assert.equal(deploy.status, 500)                  // the old path ran git and failed (no repo here): it never asked an updater
  assert.equal(deploy.json.step, 'git pull')
  assert.equal(fs.existsSync(path.join(updaterDir(), 'request.json')), false)
})

test('with the updater alive: a request is left for it, once', async () => {
  fs.mkdirSync(updaterDir(), { recursive: true })
  fs.writeFileSync(path.join(updaterDir(), 'heartbeat'), String(Math.floor(Date.now() / 1000)))
  assert.equal((await api('GET', '/admin/deploy/status')).json.updater, 'alive')
  const deploy = await api('POST', '/admin/deploy')
  assert.equal(deploy.status, 200)
  assert.equal(deploy.json.mode, 'updater')
  const request = JSON.parse(fs.readFileSync(path.join(updaterDir(), 'request.json'), 'utf8'))
  assert.equal(request.id, deploy.json.id)
  assert.match(request.id, /^[a-f0-9]{12}$/)

  // the updater is running it: a second press is refused
  fs.rmSync(path.join(updaterDir(), 'request.json'))
  fs.writeFileSync(path.join(updaterDir(), 'status.json'), JSON.stringify({ id: request.id, state: 'running', started: new Date().toISOString(), steps: [{ key: 'pull', label: 'Getting the latest code', state: 'running', note: '' }] }))
  fs.writeFileSync(path.join(updaterDir(), 'log.txt'), 'line one\nline two\n')
  const again = await api('POST', '/admin/deploy')
  assert.equal(again.status, 409)
  const report = await api('GET', '/admin/deploy/status')
  assert.equal(report.json.status.state, 'running')
  assert.deepEqual(report.json.log, ['line one', 'line two'])
})

test('a finished or stuck status does not block a new update; a stale heartbeat means missing', async () => {
  fs.writeFileSync(path.join(updaterDir(), 'status.json'), JSON.stringify({ id: 'old', state: 'running', started: new Date(Date.now() - 3 * 3600 * 1000).toISOString(), steps: [] }))
  assert.equal((await api('POST', '/admin/deploy')).status, 200)             // a "running" status older than 40 minutes is stuck, not running
  fs.rmSync(path.join(updaterDir(), 'request.json'), { force: true })
  fs.writeFileSync(path.join(updaterDir(), 'heartbeat'), String(Math.floor(Date.now() / 1000) - 600))
  assert.equal((await api('GET', '/admin/deploy/status')).json.updater, 'missing')
})

test('tear down', async () => {
  app.close()
  setTimeout(() => process.exit(0), 100).unref()
})
