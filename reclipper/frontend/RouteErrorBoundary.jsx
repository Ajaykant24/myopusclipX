// A page that fails to draw must not blank the whole app (R138): the menus stay, and there is a way out.
import { Component } from 'react'
import { APP_BASE } from './appSlot.js'
import { isChunkError, reloadOnceForNewBuild } from './lib/lazyPage'

export default class RouteErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    console.error('[page error]', error)
    if (isChunkError(error)) reloadOnceForNewBuild()
  }

  componentDidUpdate(previous) {
    // Going to another page tries again.
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    const message = String(this.state.error?.message || this.state.error || '').slice(0, 160)
    return (
      <div className="app-route-error" role="alert">
        <h2>This page had a problem</h2>
        <p>{isChunkError(this.state.error) ? 'The app was updated while it was open. Reload to get the new version.' : 'Something went wrong while showing this page. Your work on the server is safe.'}</p>
        <div className="app-route-error-actions">
          <button type="button" className="btn btn-solid-white" onClick={() => window.location.reload()}>Reload</button>
          <a className="btn btn-glass" href={`${APP_BASE}/dashboard`}>Go to dashboard</a>
        </div>
        {message ? <small>{message}</small> : null}
      </div>
    )
  }
}
