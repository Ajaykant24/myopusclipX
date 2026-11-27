// ── ADMIN PANEL: Admin.jsx ──
// Lets the admin approve or reject people who signed up. Only reachable by admin
// accounts (guarded in App.jsx). Pending users can't sign in until approved here.

import { useCallback, useEffect, useState } from 'react'
import { api } from './lib/client'

// Status badges map onto the shared .chip variants (index.css) — one palette app-wide.
const STATUS_CHIP = {
  pending: { label: 'Pending', cls: 'chip chip-warn' },
  approved: { label: 'Approved', cls: 'chip chip-ok' },
  rejected: { label: 'Rejected', cls: 'chip chip-danger' },
}

function formatDate(iso) {
  if (!iso) return ''
  try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '' }
}

export default function AdminPage() {
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [bulkResetState, setBulkResetState] = useState('idle') // idle | confirm | busy
  // Per-user password reset (id of the row currently showing the form, plus its input + busy state)
  const [resetTarget, setResetTarget] = useState('')
  const [resetPassword, setResetPassword] = useState('')
  const [resetBusy, setResetBusy] = useState(false)
  // Server self-update state (deploy without SSH). With the updater container installed one press updates the WHOLE application
  // (this server and the Long-to-Short engine) and the steps are followed live; without it the old pull-and-restart is used.
  const [serverVersion, setServerVersion] = useState('')
  const [updaterState, setUpdaterState] = useState('') // '' (unknown) | alive | missing
  const [engineInfo, setEngineInfo] = useState(null)
  const [deployState, setDeployState] = useState('idle') // idle | confirm | deploying | waiting | done | failed
  const [deployMsg, setDeployMsg] = useState('')
  const [deploySteps, setDeploySteps] = useState(null) // the updater's status: { state, steps, summary, error }
  const [deployLog, setDeployLog] = useState([])

  const fetchVersion = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/version')
      setServerVersion(data?.version || 'unknown')
      setUpdaterState(data?.updater || '')
      setEngineInfo(data?.engine || null)
    } catch { setServerVersion('') /* old backend without the endpoint */ }
  }, [])

  useEffect(() => { fetchVersion() }, [fetchVersion])

  const finished = state => ['done', 'done_with_warning', 'failed', 'rolled_back'].includes(state)

  // Follows the updater's status until the update with this id ends. The server restarts in the middle, so failed requests are normal.
  const followUpdate = useCallback(async id => {
    const deadline = Date.now() + 30 * 60 * 1000
    let down = false
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 2500))
      try {
        const { data } = await api.get('/admin/deploy/status', { timeout: 6000 })
        down = false
        const status = data?.status
        if (data?.log) setDeployLog(data.log)
        if (status && (!id || status.id === id)) {
          setDeploySteps(status)
          const running = (status.steps || []).find(step => step.state === 'running')
          setDeployMsg(running ? `${running.label}…${running.note ? ` (${running.note})` : ''}` : 'Working…')
          if (finished(status.state)) {
            setDeployState(status.state === 'done' ? 'done' : 'failed')
            setDeployMsg(status.state === 'done' ? 'Everything is updated.'
              : status.state === 'done_with_warning' ? (status.error || 'Updated, with a warning.')
                : status.state === 'rolled_back' ? (status.error || 'The update was rolled back.') : (status.error || 'The update failed.'))
            fetchVersion()
            return
          }
        }
      } catch {
        if (!down) { down = true; setDeployMsg('Waiting for the server to come back…') }
      }
    }
    setDeployState('failed')
    setDeployMsg('The update is taking longer than 30 minutes — check it when you can.')
  }, [fetchVersion])

  const updateServer = async () => {
    setDeployState('deploying')
    setDeploySteps(null)
    setDeployLog([])
    setDeployMsg('Starting the update…')
    try {
      const { data } = await api.post('/admin/deploy', {}, { timeout: 300000 })
      if (data?.mode === 'updater') {
        setDeployState('waiting')
        await followUpdate(data.id)
        return
      }
      // Old path (no updater installed): the server restarts itself right after answering — wait for it to come back.
      setDeployState('waiting')
      setDeployMsg('Server restarting with the new code…')
      const deadline = Date.now() + 90000
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 3000))
        try {
          await api.get('/health', { timeout: 4000 })
          setDeployState('done')
          setDeployMsg('Server updated and back online. (The Long-to-Short engine is not updated by this: install the updater once, see below.)')
          fetchVersion()
          return
        } catch { /* still restarting */ }
      }
      setDeployState('failed')
      setDeployMsg('Server did not come back within 90s — check it when you can.')
    } catch (err) {
      if (err?.response?.status === 404) {
        setDeployState('failed')
        setDeployMsg('This server does not have self-update yet — one manual deploy is needed first.')
      } else if (err?.response?.status === 409) {
        setDeployState('waiting')
        setDeployMsg('An update is already running — following it…')
        await followUpdate('')
      } else {
        setDeployState('failed')
        setDeployMsg(err?.response?.data?.detail || err?.response?.data?.step || err.message || 'Update failed.')
      }
    }
  }

  const load = useCallback(async () => {
    setError('')
    try {
      const { data } = await api.get('/admin/users')
      setUsers(data?.users || [])
    } catch (err) {
      setError(err?.response?.data?.detail || err.message || 'Could not load users.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const act = async (id, action) => {
    setBusyId(id)
    setError('')
    try {
      await api.post(`/admin/users/${id}/${action}`)
      await load()
    } catch (err) {
      setError(err?.response?.data?.detail || err.message || 'Action failed.')
    } finally {
      setBusyId('')
    }
  }

  // Puts every non-admin user back to Pending in one action — used to cut off
  // access for everyone at once and then re-approve only who's actually wanted.
  const bulkReset = async () => {
    setBulkResetState('busy')
    setError('')
    try {
      await api.post('/admin/users/bulk-reset')
      await load()
    } catch (err) {
      setError(err?.response?.data?.detail || err.message || 'Bulk reset failed.')
    } finally {
      setBulkResetState('idle')
    }
  }

  // Sets a clipper's password directly, so someone locked out gets back into
  // their EXISTING account (and its project history) instead of signing up again.
  const submitReset = async (id) => {
    if (resetPassword.length < 6) { setError('Password must be at least 6 characters.'); return }
    setResetBusy(true)
    setError('')
    try {
      await api.post(`/admin/users/${id}/reset-password`, { password: resetPassword })
      setResetTarget('')
      setResetPassword('')
    } catch (err) {
      setError(err?.response?.data?.detail || err.message || 'Reset failed.')
    } finally {
      setResetBusy(false)
    }
  }

  const pendingCount = users.filter(u => u.status === 'pending').length

  return (
    <div className="workspace-page proj-page mobile-page">
      <div className="workspace-hero">
        <div>
          <span className="eyebrow">Admin</span>
          <h1>Manage access</h1>
          <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0' }}>
            Approve or reject who can use the tool.{pendingCount ? ` ${pendingCount} waiting.` : ''}
          </p>
        </div>
        <button className="btn btn-glass" onClick={load} disabled={loading}>
          <span className="material-symbols-outlined" style={{ fontSize: 18 }}>refresh</span>
          Refresh
        </button>
      </div>

      {error ? <div className="error-box" style={{ marginBottom: 16 }}>{error}</div> : null}

      {/* ── SERVER PANEL: version + one-tap self-update (no SSH needed) ── */}
      <div className="surface" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '14px 16px', marginBottom: 18 }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="material-symbols-outlined" style={{ fontSize: 20, color: 'var(--teal)' }}>cloud_done</span>
            <strong style={{ fontSize: 14 }}>Backend server</strong>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            {serverVersion
              ? <>Running: <code style={{ fontSize: 11 }}>{serverVersion}</code></>
              : 'Self-update not installed yet — one manual deploy activates it.'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
            Website on this device: <code style={{ fontSize: 11 }}>{__APP_BUILD__}</code>
          </div>
          {engineInfo ? (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Long-to-Short engine: {engineInfo.connected ? `connected${engineInfo.active || engineInfo.queued ? ` · ${engineInfo.active || 0} running, ${engineInfo.queued || 0} waiting` : ' · idle'}` : 'not connected'}
            </div>
          ) : null}
          {updaterState === 'missing' ? (
            <div style={{ fontSize: 12, marginTop: 6, color: 'var(--warn, #f5a524)' }}>
              One-time setup so this button also updates the Long-to-Short engine: on the server run{' '}
              <code style={{ fontSize: 11 }}>cd ~/reclippernodejs &amp;&amp; git pull origin main &amp;&amp; bash reclipper/updater/setup.sh</code>
            </div>
          ) : updaterState === 'alive' ? (
            <div style={{ fontSize: 12, marginTop: 2, color: 'var(--text-secondary)' }}>Updater installed: this button updates the whole app.</div>
          ) : null}
          {deployMsg ? (
            <div style={{
              fontSize: 12, marginTop: 6, fontWeight: 600,
              color: deployState === 'failed' ? 'var(--danger)' : deployState === 'done' ? 'var(--ok)' : 'var(--accent)',
            }}>{deployMsg}</div>
          ) : null}
          {deploySteps?.steps?.length ? (
            <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {deploySteps.steps.map(step => (
                <li key={step.key} style={{ fontSize: 12, display: 'flex', alignItems: 'flex-start', gap: 6, color: step.state === 'pending' || step.state === 'skipped' ? 'var(--text-muted)' : 'var(--text-secondary)' }}>
                  <span className={`material-symbols-outlined${step.state === 'running' ? ' anim-spin' : ''}`} style={{ fontSize: 16, color: step.state === 'done' ? 'var(--ok)' : step.state === 'failed' ? 'var(--danger)' : step.state === 'running' ? 'var(--accent)' : undefined }}>
                    {step.state === 'done' ? 'check_circle' : step.state === 'failed' ? 'error' : step.state === 'running' ? 'progress_activity' : 'radio_button_unchecked'}
                  </span>
                  <span>{step.label}{step.note ? <span style={{ color: 'var(--text-muted)' }}> — {step.note}</span> : null}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {deploySteps?.summary?.length && finished(deploySteps.state) ? (
            <div style={{ fontSize: 12, marginTop: 8, color: 'var(--text-secondary)' }}>{deploySteps.summary.join(' ')}</div>
          ) : null}
          {deployState === 'failed' && deployLog.length ? (
            <details style={{ marginTop: 6 }}>
              <summary style={{ fontSize: 12, cursor: 'pointer' }}>Show details</summary>
              <pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', margin: '4px 0 0', maxHeight: 200, overflow: 'auto' }}>{deployLog.join('\n')}</pre>
            </details>
          ) : null}
        </div>
        {deployState === 'confirm' ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-glass btn-sm" onClick={() => setDeployState('idle')}>Cancel</button>
            <button className="btn btn-accent btn-sm" onClick={updateServer}>Yes, update now</button>
          </div>
        ) : (
          <button
            className="btn btn-accent btn-sm"
            disabled={!serverVersion || deployState === 'deploying' || deployState === 'waiting'}
            onClick={() => setDeployState('confirm')}
          >
            {(deployState === 'deploying' || deployState === 'waiting')
              ? <><span className="material-symbols-outlined anim-spin" style={{ fontSize: 16 }}>progress_activity</span> Updating…</>
              : <><span className="material-symbols-outlined" style={{ fontSize: 16 }}>cloud_upload</span> Update Server</>}
          </button>
        )}
      </div>

      {/* ── BULK RESET: cut off everyone's access at once, then re-approve individually ── */}
      <div className="surface" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '14px 16px', marginBottom: 18 }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <strong style={{ fontSize: 14 }}>Reset all users</strong>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            Puts every non-admin user back to Pending. They lose access immediately until you re-approve them individually.
          </div>
        </div>
        {bulkResetState === 'confirm' ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-glass btn-sm" onClick={() => setBulkResetState('idle')}>Cancel</button>
            <button className="btn btn-danger btn-sm" onClick={bulkReset}>Yes, reset everyone</button>
          </div>
        ) : (
          <button
            className="btn btn-danger btn-sm"
            disabled={bulkResetState === 'busy'}
            onClick={() => setBulkResetState('confirm')}
          >
            {bulkResetState === 'busy' ? 'Resetting…' : 'Reset all to Pending'}
          </button>
        )}
      </div>

      {loading ? (
        /* SKELETON ROWS: hold the list layout while users load — no bare "Loading…" text. */
        <div className="stack" style={{ gap: 10 }}>
          {[0, 1, 2].map(i => (
            <div key={i} className="surface" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px' }}>
              <div style={{ flex: 1 }}>
                <div className="skeleton" style={{ width: 140, height: 15, marginBottom: 8 }} />
                <div className="skeleton" style={{ width: 200, height: 12 }} />
              </div>
              <div className="skeleton" style={{ width: 84, height: 32, borderRadius: 10 }} />
            </div>
          ))}
        </div>
      ) : users.length === 0 ? (
        <div className="empty-state surface">
          <div className="empty-icon"><span className="material-symbols-outlined">group</span></div>
          <h3>No users yet</h3>
          <p>New signups will appear here waiting for your approval.</p>
        </div>
      ) : (
        <div className="stack stagger" style={{ gap: 10 }}>
          {users.map(user => {
            const chip = STATUS_CHIP[user.status] || STATUS_CHIP.pending
            const isAdmin = user.role === 'admin'
            return (
              <div key={user.id} className="surface" style={{
                display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                padding: '14px 16px',
              }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 15 }}>{user.name}</strong>
                    <span className={chip.cls}>{chip.label}</span>
                    {isAdmin ? <span className="chip chip-accent">Admin</span> : null}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>{user.email}</div>
                  {user.created_at ? (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Joined {formatDate(user.created_at)}</div>
                  ) : null}
                </div>

                {!isAdmin ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    {user.status !== 'approved' ? (
                      <button className="btn btn-solid-white btn-sm" disabled={busyId === user.id} onClick={() => act(user.id, 'approve')}>
                        Approve
                      </button>
                    ) : null}
                    {user.status !== 'rejected' ? (
                      <button className="btn btn-danger btn-sm" disabled={busyId === user.id} onClick={() => act(user.id, 'reject')}>
                        {user.status === 'approved' ? 'Revoke' : 'Reject'}
                      </button>
                    ) : null}
                    <button
                      className="btn btn-glass btn-sm"
                      onClick={() => {
                        setResetTarget(resetTarget === user.id ? '' : user.id)
                        setResetPassword('')
                        setError('')
                      }}
                    >
                      Reset password
                    </button>
                  </div>
                ) : null}

                {!isAdmin && resetTarget === user.id ? (
                  <div style={{ width: '100%', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
                    <input
                      type="password"
                      className="glass-input"
                      placeholder="New password (min 6 characters)"
                      value={resetPassword}
                      onChange={e => setResetPassword(e.target.value)}
                      style={{ flex: 1, minWidth: 180 }}
                      autoFocus
                    />
                    <button className="btn btn-glass btn-sm" onClick={() => { setResetTarget(''); setResetPassword('') }}>
                      Cancel
                    </button>
                    <button className="btn btn-accent btn-sm" disabled={resetBusy} onClick={() => submitReset(user.id)}>
                      {resetBusy ? 'Saving…' : 'Set password'}
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
