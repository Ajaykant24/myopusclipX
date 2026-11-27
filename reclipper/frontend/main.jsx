// ── REACT STARTUP ENTRY SCRIPT: main.jsx ──
// - Purpose: Tells React to take control of the blank <div id="root"> element in index.html and inject the <App /> component.
// - Editing Tip: This file rarely needs edits. It configures the browser routing and imports the global styling sheet.

// Which Reclipper app this is (Reclipper 2–5 keep their own login): must run before anything
// reads storage.
import { APP_BASE } from './appSlot.js'
import React from 'react'
import { createRoot } from 'react-dom/client'
// ROUTING WRAPPER: Enables moving between different pages (like /dashboard, /tool, /profile) without reloading the page.
import { BrowserRouter } from 'react-router-dom'
// ROOT COMPONENT: App.jsx acts as the mainframe shell holding all the sub-pages together.
import App from './App.jsx'
// SELF-HOSTED FONTS: bundled with the app instead of fetched from Google servers.
// Faster first paint, identical rendering on every network, no raw icon-name flash.
// (Icons use a 45KB subset font — see @font-face in index.css + public/fonts/.)
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inter/800.css'
// Display font for headings — gives the brand its own voice next to Inter body text.
import '@fontsource/space-grotesk/500.css'
import '@fontsource/space-grotesk/700.css'
// GLOBAL STYLESHEET: index.css contains all layout designs, glassmorphism borders, fonts, colors, and responsive sizes.
import './index.css'
// Meme Clipper display face, for every page's headings (R147).
import '@fontsource-variable/bricolage-grotesque/index.css'
import { initTheme } from './theme.js'
initTheme()
import { tryRestoreSession, isAuthenticated, ensureAccountSettingsSynced } from './lib/client'

// MOUNTING: Finds the "root" div in your index.html and inserts our interactive web application inside it.
function mount() {
  createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      {/* BROWSER ROUTER: Keeps the address bar URL in sync with what React is showing on screen. */}
      {/* Reclipper 2–5 live under /r2/ … /r5/ (appSlot.js); every page stays under it. */}
      <BrowserRouter basename={APP_BASE || '/reclipper-app'}>
        {/* APP SHELL: Loads the sidebar, main navigation, and all pages structure. */}
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  )
}

// If this device already has a valid session, tryRestoreSession resolves
// immediately (no network call) and mounting proceeds with no visible delay.
// Only when logged out does it make one quick check against the backend's
// long-lived login cookie before mounting, so a session that survived on the
// server (even though localStorage got cleared/evicted) is restored silently
// instead of bouncing the user to sign-in.
// The first screen never waits more than 2.5 s for the session check (a slow network used to leave a blank page); the check keeps
// running, and a visit to the landing page that turns out to be logged in is sent to the dashboard when it finishes.
let mounted = false
const restoring = tryRestoreSession().catch(() => {})
const stoppedWaiting = new Promise(resolve => setTimeout(resolve, 2500))
Promise.race([restoring, stoppedWaiting]).finally(() => {
  mount()
  mounted = true
})
restoring.finally(() => {
  // tryRestoreSession's own fast path skips the network entirely when this device already has a valid token — correct for
  // session validity, but that means saveSession() (which pulls cross-device settings) never re-runs on a plain reopen of an
  // already-logged-in app. Checked here instead — once per app boot, never on in-app route navigation.
  if (isAuthenticated()) ensureAccountSettingsSynced()
  if (mounted && isAuthenticated() && window.location.pathname === `${APP_BASE || ''}/`) window.location.replace(`${APP_BASE || ''}/dashboard`)
})

// PWA: register the service worker so the app is installable to the home screen.
// Network-first (see public/sw.js) so deploys always show immediately — no stale cache.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

// Warm up the bundled overlay-text font (see @font-face in index.css) as early
// as possible, so canvas-based overlay previews (Projects cards) already have
// it loaded by the time they first render, instead of only fetching it lazily
// when an HTML element happens to use it.
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.load('400 32px "SFProDisplayWeb"').catch(() => {})
}
