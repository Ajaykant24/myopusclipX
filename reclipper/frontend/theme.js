// Light / Dark / Auto (R147). The choice ('auto' | 'light' | 'dark') is remembered on this device; 'auto' follows the device's own
// setting and updates live when it changes. The resolved theme is written to <html data-theme="light|dark"> (the CSS tokens in
// index.css switch on it), to color-scheme (native form controls, scrollbars) and to <meta name="theme-color"> (the phone's bar).
// index.html runs the same logic inline before the first paint, so there is no flash of the wrong theme.
import { useEffect, useState } from 'react'

export const THEME_KEY = 'mc_theme'
export const THEME_MODES = ['auto', 'light', 'dark']
const THEME_COLOR = { dark: '#0a0807', light: '#fbf6ef' }
const CHANGE_EVENT = 'mc-theme-change'

export function savedThemeMode() {
  try {
    const value = localStorage.getItem(THEME_KEY)
    return THEME_MODES.includes(value) ? value : 'auto'
  } catch { return 'auto' }
}

const systemPrefersLight = () => {
  try { return Boolean(window.matchMedia?.('(prefers-color-scheme: light)').matches) } catch { return false }
}

export function resolveTheme(mode = savedThemeMode()) {
  return mode === 'light' ? 'light' : mode === 'dark' ? 'dark' : (systemPrefersLight() ? 'light' : 'dark')
}

export function applyTheme(mode = savedThemeMode()) {
  const theme = resolveTheme(mode)
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  let meta = document.querySelector('meta[name="theme-color"]')
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta) }
  meta.content = THEME_COLOR[theme]
  return theme
}

export function setThemeMode(mode) {
  const next = THEME_MODES.includes(mode) ? mode : 'auto'
  try { localStorage.setItem(THEME_KEY, next) } catch { /* private window: it still applies for this visit */ }
  applyTheme(next)
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }))
}

// Called once at startup: applies the saved choice and follows the device while the choice is 'auto'.
export function initTheme() {
  applyTheme()
  try {
    const query = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = () => { if (savedThemeMode() === 'auto') applyTheme('auto') }
    if (query.addEventListener) query.addEventListener('change', onChange)
    else if (query.addListener) query.addListener(onChange)
  } catch { /* old browser: Auto still resolves once at startup */ }
  window.addEventListener('storage', event => { if (event.key === THEME_KEY) applyTheme() })
}

// [mode, setMode, resolvedTheme] for the toggle.
export function useTheme() {
  const [mode, setMode] = useState(savedThemeMode)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || resolveTheme())
  useEffect(() => {
    const sync = () => { setMode(savedThemeMode()); setTheme(document.documentElement.dataset.theme || resolveTheme()) }
    window.addEventListener(CHANGE_EVENT, sync)
    let query = null
    try { query = window.matchMedia('(prefers-color-scheme: light)'); query.addEventListener?.('change', sync) } catch { /* nothing to follow */ }
    return () => { window.removeEventListener(CHANGE_EVENT, sync); try { query?.removeEventListener?.('change', sync) } catch { /* gone */ } }
  }, [])
  return [mode, setThemeMode, theme]
}
