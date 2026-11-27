// ── CREATOR SIGN UP PAGE: SignUp.jsx ──
// - Purpose: Allows new users to create their own creator suite workspace account.
// - Features: Name, Email, and Password form inputs with minimum password length requirements, automatic registration requests to FastAPI, and error banners.
// - Editing Tip: To change the signup welcome copy, edit the text inside the `<h1>` and `<p>` tags.

import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, saveSession as persistSession } from './lib/client'
import AuthShell from './clipper/AuthShell.jsx'
import { hasHandoff } from './clipper/clipperStore.js'

export default function SignUpPage() {
  const navigate = useNavigate()
  
  // STATE MANAGEMENT: Local memory variables to track input values, display errors, and block double-clicks during server calls.
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState('')

  // REGISTRATION SUBMIT WORKFLOW:
  // - Triggers when you click "Create Account".
  // - Calls the backend API endpoint (`/auth/signup`) to hash the password and save the user.
  const submit = async event => {
    event.preventDefault() // Prevents page from doing a hard reload
    setError('')
    setLoading(true)
    try {
      const { data } = await api.post('/auth/signup', form)
      // New accounts are pending admin approval — no session is returned; show a
      // waiting message instead of entering the tool. (Admin accounts get a token.)
      if (data?.pending || !data?.token) {
        setPending(data?.message || 'Account created! An admin will review and approve it shortly.')
        return
      }
      // Safely caches the session (guards bad tokens) to maintain login.
      persistSession(data)
      // Redirects you to the main creator workspace
      navigate(hasHandoff() ? '/clipper' : '/dashboard')
    } catch (err) {
      // Gathers error detail sent by FastAPI or defaults
      setError(err?.response?.data?.detail || err.message || 'Sign up failed.')
    } finally {
      setLoading(false)
    }
  }

  if (pending) {
    return (
      <AuthShell lede="Almost there" title="Request received">
        <div className="mc-alert mc-alert--info" role="status">{pending}</div>
        <p className="mc-auth-note">You will be able to sign in as soon as an admin approves your account. Your video or link will still be here when you do.</p>
        <Link className="mc-btn mc-btn--lg mc-btn--block" to="/signin">Go to sign in</Link>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      lede="Start clipping"
      title="Create your account"
      footer={<p className="mc-auth-switch">Already have an account? <Link to="/signin">Sign in</Link></p>}
    >
      {error ? <div className="mc-alert" role="alert">{error}</div> : null}
      <form className="mc-form" onSubmit={submit}>
        <label>
          <span>Name</span>
          <input className="mc-field" required autoComplete="name" value={form.name} onChange={event => setForm(prev => ({ ...prev, name: event.target.value }))} />
        </label>
        <label>
          <span>Email</span>
          <input className="mc-field" type="email" required autoComplete="email" value={form.email} onChange={event => setForm(prev => ({ ...prev, email: event.target.value }))} />
        </label>
        <label>
          <span>Password</span>
          <input className="mc-field" type="password" required minLength={6} autoComplete="new-password" value={form.password} onChange={event => setForm(prev => ({ ...prev, password: event.target.value }))} />
          <small>At least 6 characters.</small>
        </label>
        <button className="mc-btn mc-btn--lg mc-btn--block" type="submit" disabled={loading}>
          {loading ? 'Creating account...' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  )
}
