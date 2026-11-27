// ── CREATOR SIGN IN PAGE: SignIn.jsx ──
// - Purpose: Allows existing users to login to their workspace.
// - Features: Glassmorphism inputs (Email, Password), inline error boxes, submit spinner triggers.
// - Editing Tip: To change the login prompt text, edit the `<h1>` and `<p>` strings inside the card.

import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, saveSession as persistSession } from './lib/client'
import AuthShell from './clipper/AuthShell.jsx'
import { hasHandoff } from './clipper/clipperStore.js'

export default function SignInPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  // STATE MANAGEMENT: Local memory variables to track inputs, error states, and loading spinners.
  const [form, setForm] = useState({ email: '', password: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  // Set by the rolling inactivity auto-logout (lib/client.js) when it redirects
  // here after ~6 days of no activity, so the sign-out doesn't feel unexplained.
  const sessionExpired = searchParams.get('expired') === '1'

  // SESSION CACHER: Safely stores the session token + user (guards bad tokens),
  // then redirects you to /dashboard.
  const saveSession = session => {
    persistSession(session)
    // A link or file pasted on the landing page goes straight into the Clipper tool.
    navigate(hasHandoff() ? '/clipper' : '/dashboard')
  }

  // STANDARD FORM SUBMIT CALLBACK:
  // - Triggers when you click "Sign In".
  // - Sends an API request (`/auth/signin`) to the FastAPI backend.
  const submit = async event => {
    event.preventDefault() // Prevents page from doing a hard reload
    setError('')
    setLoading(true)
    try {
      const { data } = await api.post('/auth/signin', form)
      saveSession(data)
    } catch (err) {
      // Captures error message sent by FastAPI backend or displays fallback message
      setError(err?.response?.data?.detail || err.message || 'Sign in failed.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      lede="Welcome back"
      title="Sign in to Meme Clipper"
      footer={<p className="mc-auth-switch">No account yet? <Link to="/signup">Create one</Link></p>}
    >
      {/* Shown only when redirected here by the rolling inactivity auto-logout. */}
      {sessionExpired && !error ? (
        <div className="mc-alert mc-alert--info">You were signed out after a few days of inactivity. Sign in again to continue.</div>
      ) : null}
      {error ? <div className="mc-alert" role="alert">{error}</div> : null}

      <form className="mc-form" onSubmit={submit}>
        <label>
          <span>Email</span>
          <input className="mc-field" type="email" required autoComplete="email" value={form.email} onChange={event => setForm(prev => ({ ...prev, email: event.target.value }))} />
        </label>
        <label>
          <span>Password</span>
          <input className="mc-field" type="password" required autoComplete="current-password" value={form.password} onChange={event => setForm(prev => ({ ...prev, password: event.target.value }))} />
        </label>
        <button className="mc-btn mc-btn--lg mc-btn--block" type="submit" disabled={loading}>
          {loading ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </AuthShell>
  )
}
