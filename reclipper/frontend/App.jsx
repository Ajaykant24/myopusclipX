// ── GLOBAL LAYOUT & NAVIGATION CONTROLLER: App.jsx ──
// - Purpose: Houses the main dashboard layout shell, the sidebar navigation, and defines the links (URLs) to all sub-pages.
// - Editing Tip: If you want to rename or rearrange links in the left-hand sidebar, look inside the `<aside className="app-sidebar">` block.

import { Suspense, useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

// SUB-PAGES IMPORT: Brings in each separate view so the router can display them.
import DashboardPage from './Dashboard.jsx'
import PricingPage from './Pricing.jsx'
// The heavy Reclipper pages load on demand (same pages, same behaviour): the first screen on a phone stays light.
// lazyPage retries a failed download and reloads once after a new deploy; the same loaders prefetch the pages (below).
const pageLoaders = {
  export: () => import('./Export.jsx'),
  editor: () => import('./editor.jsx'),
  profile: () => import('./Profile.jsx'),
  projects: () => import('./Projects.jsx'),
  posts: () => import('./Posts.jsx'),
  repurpose: () => import('./Repurpose.jsx'),
  admin: () => import('./Admin.jsx'),
}
const ExportPage = lazyPage(pageLoaders.export)
const Editor = lazyPage(pageLoaders.editor)
const ProfilePage = lazyPage(pageLoaders.profile)
const ProjectsPage = lazyPage(pageLoaders.projects)
const PostsPage = lazyPage(pageLoaders.posts)
const RepurposePage = lazyPage(pageLoaders.repurpose)
const AdminPage = lazyPage(pageLoaders.admin)

// Which page file a menu link opens (to start downloading it before the tap lands).
const routeLoaders = { '/dashboard': 'repurpose', '/tool': 'repurpose', '/repurpose': 'repurpose', '/posts': 'posts', '/projects': 'projects', '/profile': 'profile' }
const prefetched = new Set()
function prefetchPage(key) {
  const load = pageLoaders[key]
  if (!load || prefetched.has(key)) return Promise.resolve()
  prefetched.add(key)
  return load().catch(() => { prefetched.delete(key) })      // best effort: the real click retries by itself
}
const prefetchRoute = path => prefetchPage(routeLoaders[path])
import InstallPrompt from './InstallPrompt.jsx'
import { APP_NAME } from './appSlot.js'
import { clearSession } from './lib/client'
import { editorSaveGuard } from './editorSaveGuard'
import RouteErrorBoundary from './RouteErrorBoundary.jsx'
import { lazyPage } from './lib/lazyPage'
import ThemeToggle from './ThemeToggle.jsx'

// AUTH CHECK: A user is "logged in" only if a real session token is stored.
// (The API client falls back to a shared 'local-user' string, which must NOT count as logged in.)
function isAuthenticated() {
  const token = (localStorage.getItem('token') || '').trim()
  return token !== '' && token !== 'local-user'
}

// ADMIN CHECK: the stored user's role is 'admin' (set by the server at login).
function isAdmin() {
  try {
    return JSON.parse(localStorage.getItem('user') || '{}')?.role === 'admin'
  } catch {
    return false
  }
}

// What shows while a page file downloads: nothing for the first moment (fast loads never flash), then a calm placeholder.
function PageFallback() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 150)
    return () => clearTimeout(timer)
  }, [])
  if (!show) return <div className="app-route-loading app-route-loading--quiet" />
  return (
    <div className="app-route-loading" role="status" aria-label="Loading">
      <span />
      <div className="app-route-skeleton" aria-hidden="true"><i /><i /><i /></div>
    </div>
  )
}

// ROUTE GUARD: Wraps workspace pages so logged-out visitors are sent to sign up
// (create account first) instead of walking straight into the tool.
function RequireAuth({ children }) {
  return children
}

// ADMIN ROUTE GUARD: logged in AND an admin, otherwise bounce to the dashboard.
function RequireAdmin({ children }) {
  if (!isAuthenticated()) return <Navigate to="/signup" replace />
  if (!isAdmin()) return <Navigate to="/dashboard" replace />
  return children
}

// REVERSE GUARD for the landing/sign-in/sign-up pages: a user who is ALREADY
// logged in goes straight to their dashboard instead of seeing the marketing
// page's "Sign In" buttons. This is what makes the installed home-screen app
// (which cold-opens on '/') land in the workspace rather than LOOKING logged
// out on every open — the session was persisting fine; nothing was using it.
function RedirectIfAuthed({ children }) {
  if (isAuthenticated()) return <Navigate to="/dashboard" replace />
  return children
}

function ClipperProjectsRedirect() {
  const location = useLocation()
  return <Navigate to="/projects?tab=clipper" replace state={location.state} />
}

const sidebarGroups = [
  { title: 'Reclipper', items: [
    { to: '/tool', icon: 'auto_awesome', label: 'Create' },
    { to: '/posts', icon: 'image', label: 'Post' },
    { to: '/projects', icon: 'folder_open', label: 'Projects' },
  ] },
  { items: [
    { to: '/reclipper', icon: 'space_dashboard', label: 'Overview' },
    { to: '/profile', icon: 'account_circle', label: 'Profile' },
  ] },
]
const bottomNavItems = [
  { to: '/tool', icon: 'auto_awesome', label: 'Create' },
  { to: '/posts', icon: 'image', label: 'Post' },
  { to: '/projects', icon: 'folder_open', label: 'Projects' },
  { to: '/profile', icon: 'account_circle', label: 'Profile' },
]

const routeTitles = {
  '/': 'Meme Clipper',
  '/clipper': 'Clipper',
  '/clipper/projects': 'Clipper project',
  '/reclipper': 'Reclipper',
  '/signin': 'Sign in',
  '/signup': 'Create account',
  '/dashboard': 'Dashboard',
  '/tool': 'Create clip',
  '/pricing': 'Plans',
  '/export': 'Export',
  '/profile': 'Profile',
  '/repurpose': 'Create clip',
  '/projects': 'Projects',
  '/posts': 'Create post',
  '/studio': 'Create clip',
  '/admin': 'Admin',
}

// Reloads the app. The installed (standalone) app has no browser refresh control, so the only
// way to pick up a new deploy used to be closing and reopening it.
function RefreshButton({ inEditor }) {
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    // The editor keeps unsaved edits in memory only; a reload would drop them silently.
    if (inEditor && !window.confirm('Refresh the app? Unsaved editor changes will be lost.')) return
    setBusy(true)
    try {
      // Ask the service worker to check for a newer version before reloading, so the reload
      // is served the latest deploy.
      const registration = await navigator.serviceWorker?.getRegistration()
      await registration?.update()
    } catch { /* offline or no service worker — a plain reload still works */ }
    window.location.reload()
  }

  return (
    <button type="button" className="app-refresh-btn" onClick={refresh} disabled={busy} aria-label="Refresh app" title="Refresh">
      <span className={`material-symbols-outlined${busy ? ' anim-spin' : ''}`}>refresh</span>
      <span className="app-refresh-btn-label">Refresh</span>
    </button>
  )
}

function Shell() {
  // ROUTING HELPERS: Tracks the current browser address and handles redirects.
  const location = useLocation()
  const navigate = useNavigate()

  // Waits for any pending editor save (see editorSaveGuard.js) before this
  // click's navigation actually happens. editorSaveGuard.current is only ever
  // non-null while the editor is mounted and has an unsaved change, so this
  // is a no-op — behaves exactly as a plain navigate — everywhere else in the
  // app and whenever the editor's own draft is already fully saved.
  const navigateGuarded = (to, options) => async event => {
    if (editorSaveGuard.current) {
      event?.preventDefault()
      try { await editorSaveGuard.current() } catch { /* flushAutosave already swallows its own errors */ }
    }
    navigate(to, options)
  }

  // PUBLIC PAGES: Pages that do NOT show the left-hand navigation sidebar (e.g. landing page, login page).
  const publicRoutes = ['/', '/signin', '/signup']
  const isPublicRoute = publicRoutes.includes(location.pathname)
  // Warm up the page files a few seconds after the app is idle (and the editor once Projects is open), so a tap opens at once.
  useEffect(() => {
    if (isPublicRoute) return undefined
    const connection = navigator.connection
    if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return undefined
    let cancelled = false
    const run = async () => {
      for (const key of ['dashboard', 'clipper', 'projects', 'repurpose', 'posts', 'profile']) {
        if (cancelled) return
        await prefetchPage(key)
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    }
    const handle = 'requestIdleCallback' in window ? window.requestIdleCallback(run, { timeout: 6000 }) : setTimeout(run, 3000)
    return () => { cancelled = true; if ('cancelIdleCallback' in window && typeof handle === 'number') window.cancelIdleCallback(handle); else clearTimeout(handle) }
  }, [isPublicRoute])
  useEffect(() => {
    if (location.pathname !== '/projects') return undefined
    const timer = setTimeout(() => prefetchPage('editor'), 2000)
    return () => clearTimeout(timer)
  }, [location.pathname])
  const isHomeRoute = location.pathname === '/' || location.pathname === '/signin' || location.pathname === '/signup'
  const pageTitle = location.pathname.startsWith('/editor')
    ? (() => { try { return JSON.parse(localStorage.getItem('editClip') || '{}')?.hook || 'Editor' } catch { return 'Editor' } })()
    : routeTitles[location.pathname] || 'Meme Clipper'
  
  // SESSION USER: Retrieves current logged-in user profile details from the browser cache.
  const user = JSON.parse(localStorage.getItem('user') || '{}')

  // NAV ITEMS: append the Admin tab only for admin accounts.
  const adminItem = { to: '/admin', icon: 'admin_panel_settings', label: 'Admin' }
  const groups = user?.role === 'admin'
    ? sidebarGroups.map((group, index) => (index === sidebarGroups.length - 1 ? { ...group, items: [...group.items, adminItem] } : group))
    : sidebarGroups
  const navItems = user?.role === 'admin' ? [...bottomNavItems, adminItem] : bottomNavItems

  // SESSION DESTRUCTION: Clears your session key and returns you to the landing page.
  const logout = () => {
    clearSession()
    navigate('/')
  }

  return (
    /* 
      LAYOUT CONTAINER: The outermost wrapper for the app.
      - Styled by .app-shell (index.css). Splits screen into two parts: a 180px left sidebar, and a flexible right-side main panel.
      - Styled by .public-shell on public pages, which expands the viewport to 100% full screen.
    */
    <div className={`app-shell${isPublicRoute ? ' public-shell' : ''}${location.pathname.startsWith('/editor') ? ' app-editor-shell' : ''}`}>
      
      {/* BACKGROUND GRAPHICS: Colorful dynamic floating water bubbles styled via .app-water in index.css. */}
      <div className="app-water app-water-a" />
      <div className="app-water app-water-b" />

      {!isHomeRoute ? <RefreshButton inEditor={location.pathname.startsWith('/editor')} /> : null}

      {!isHomeRoute ? (
        <header className="app-mobile-topbar">
          <button
            type="button"
            className="app-mobile-back"
            onClick={async () => {
              // Same guard as navigateGuarded below — navigate(-1) doesn't
              // take a plain path, so this stays its own small handler.
              if (editorSaveGuard.current) {
                try { await editorSaveGuard.current() } catch { /* already swallows its own errors */ }
              }
              navigate(-1)
            }}
            aria-label="Go back"
          >
            <span className="material-symbols-outlined">arrow_back</span>
          </button>
          <div>
            <strong>{pageTitle}</strong>
            <small>{APP_NAME}</small>
          </div>
          <ThemeToggle variant="icon" />
        </header>
      ) : null}

      {/* SIDEBAR: Only visible to logged-in users on private workspace paths. */}
      {!isPublicRoute ? (
        <aside className="app-sidebar">
          
          {/* BRAND HEAD: Sidebar Brand Icon & App Title.
              - Icon: movie_filter (Material symbol icon)
              - Text: Bold "Reclipper" title (styled by .app-brand strong) and "creator suite" (styled by .app-brand small)
          */}
          <div className="app-brand">
            <span>
              <strong>Reclipper</strong>
              <small>Meme &amp; Reddit repurposer</small>
            </span>
          </div>

          {/* NAVIGATION: grouped by tool. Links keep the editor save guard (navigateGuarded). */}
          <nav className="app-nav">
            {groups.map((group, index) => (
              <div className="app-nav-group" key={group.title || `g${index}`}>
                {group.title ? <span className="app-nav-group-title">{group.title}</span> : null}
                {group.items.map(item => (
                  <NavLink key={item.to} to={item.to} end={item.end} onClick={navigateGuarded(item.to)} onPointerDown={() => prefetchRoute(item.to)} onMouseEnter={() => prefetchRoute(item.to)} onFocus={() => prefetchRoute(item.to)}>
                    <span className="material-symbols-outlined">{item.icon}</span>
                    <span>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>

          {/* USER PROFILE BOX & LOGOUT: Positioned at the bottom of the sidebar. */}
          <div className="app-user-panel">
            <div>
              {/* Displays User Name (defaults to 'Reclipper User') and Email (defaults to 'local workspace') */}
              <strong>{user.name || 'Meme Clipper User'}</strong>
              <small>{user.email || 'local workspace'}</small>
            </div>
            
            <ThemeToggle />

            {/* LOGOUT BUTTON: Styled in pinkish/red inside index.css (.app-logout-btn) */}
            <button type="button" onClick={logout} className="app-logout-btn">
              <span className="material-symbols-outlined">logout</span>
              Logout
            </button>
          </div>

        </aside>
      ) : null}

      {/* 
        MAIN CONTENT VIEWPORT: Renders different sub-pages based on what the browser URL address is.
        - Styled by .app-main in index.css (flex taking up remaining horizontal space).
      */}
      <main className="app-main">
        <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
        <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to="/tool" replace />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/dashboard" element={<Navigate to="/tool" replace />} />
          <Route path="/reclipper" element={<RequireAuth><DashboardPage /></RequireAuth>} />
          <Route path="/tool" element={<RequireAuth><RepurposePage /></RequireAuth>} />
          <Route path="/export" element={<RequireAuth><ExportPage /></RequireAuth>} />
          <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
          <Route path="/repurpose" element={<RequireAuth><RepurposePage /></RequireAuth>} />
          <Route path="/projects" element={<RequireAuth><ProjectsPage /></RequireAuth>} />
          <Route path="/posts" element={<RequireAuth><PostsPage /></RequireAuth>} />
          <Route path="/admin" element={<RequireAdmin><AdminPage /></RequireAdmin>} />
          <Route path="/editor/:clipId" element={<RequireAuth><Editor /></RequireAuth>} />
          <Route path="/editor/:projectId/:clipId" element={<RequireAuth><Editor /></RequireAuth>} />
          <Route path="/studio" element={<RequireAuth><RepurposePage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/tool" replace />} />
        </Routes>
        </Suspense>
        </RouteErrorBoundary>
      </main>

      {/* MOBILE BOTTOM NAVIGATION: Only visible on mobile via CSS (display:none on desktop) */}
      {!isPublicRoute ? (
        <div className="app-bottom-nav">
          <nav>
            {navItems.map(item => (
              <NavLink key={`bottom-${item.to}`} to={item.to} end={item.end} onClick={navigateGuarded(item.to)} onPointerDown={() => prefetchRoute(item.to)} onFocus={() => prefetchRoute(item.to)}>
                <span className="material-symbols-outlined">{item.icon}</span>
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      ) : null}

      {/* PWA install banner (hidden inside the editor so it never covers controls). */}
      {!location.pathname.startsWith('/editor') ? <InstallPrompt /> : null}

    </div>
  )
}

export default Shell
