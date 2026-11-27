// Light / Dark / Auto switch (R147). 'segmented' = three labelled buttons (sidebar, Profile); 'icon' = one round button that cycles
// Auto -> Light -> Dark (the small top bars). The choice is remembered by theme.js; Auto follows the device.
import { THEME_MODES, useTheme } from './theme'

const LABELS = { auto: 'Auto', light: 'Light', dark: 'Dark' }

function Icon({ mode, size = 16 }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  if (mode === 'light') {
    return (
      <svg {...common}><circle cx="12" cy="12" r="4.2" />{[0, 45, 90, 135, 180, 225, 270, 315].map(angle => (
        <line key={angle} x1="12" y1="2.6" x2="12" y2="5" transform={`rotate(${angle} 12 12)`} />
      ))}</svg>
    )
  }
  if (mode === 'dark') return <svg {...common}><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z" /></svg>
  return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none" /></svg>
}

export default function ThemeToggle({ variant = 'segmented', className = '' }) {
  const [mode, setMode, theme] = useTheme()
  if (variant === 'icon') {
    const next = THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length]
    return (
      <button type="button" className={`theme-icon-btn ${className}`} onClick={() => setMode(next)} title={`Theme: ${LABELS[mode]}${mode === 'auto' ? ` (${LABELS[theme]} now)` : ''}. Tap for ${LABELS[next]}.`} aria-label={`Theme: ${LABELS[mode]}. Switch to ${LABELS[next]}`}>
        <Icon mode={mode} size={18} />
      </button>
    )
  }
  return (
    <div className={`theme-seg ${className}`} role="radiogroup" aria-label="Theme">
      {THEME_MODES.map(item => (
        <button key={item} type="button" role="radio" aria-checked={mode === item} className={mode === item ? 'is-on' : ''} onClick={() => setMode(item)} title={`${LABELS[item]} theme`}>
          <Icon mode={item} />
          <span>{LABELS[item]}</span>
        </button>
      ))}
    </div>
  )
}
