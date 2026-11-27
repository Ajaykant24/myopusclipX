// ── ACCOUNT PROFILE & SETTINGS BOARD: Profile.jsx ──
// - Purpose: Shows account credentials, billing plan metadata, logout button, and this
//   device's saved CLIP DEFAULTS (background, watermark, logo, subtitles, ratio).
// - Clip defaults: the exact same saved values the Create page and editor already read
//   (loadDefaultBg/loadDefaultWatermark/loadDefaultLogo/loadDefaultRatio/
//   loadDefaultCaptionsEnabled in lib/client.js) — this page is just a direct, explicit
//   place to set them, instead of only via a hold-to-save gesture buried in the Create
//   flow. Every control here commits on a single deliberate action (a click, a file
//   pick, or a "Save" button) rather than a debounce or a timer, so there's nothing to
//   race or half-apply.
// - Editing Tip: To change form labels or instructions, edit the text inside the `<h1>`, `<p>`, and section label fields below.

import { VARIATION_LEVELS } from './editPresets'
import { SELECTABLE_FORMATS, BACKGROUNDS, formatById } from './formats'
import { useEffect, useRef, useState } from 'react'
import { AUTOEDIT_PRESETS, fetchAutoEditStatus, loadAutoEditDefaults, saveAutoEditDefaults } from './lib/client'
import { KEY_WORD_COLORS } from './highlightWords'
import { useNavigate } from 'react-router-dom'
import ThemeToggle from './ThemeToggle.jsx'
import FormatDefaults from './FormatDefaults'
import { APP_NAME, APP_SLOT, APP_SLOT_COUNT, appSlotInstallUrl } from './appSlot.js'
import {
  api,
  clearSession,
  loadDefaultBg, saveDefaultBg, clearDefaultBg,
  loadDefaultWatermark, saveDefaultWatermark, clearDefaultWatermark, WATERMARK_ENABLED,
  loadDefaultLogo, saveDefaultLogo, clearDefaultLogo, MAX_DEFAULT_LOGO_BYTES, shrinkLogoDataUrl,
  loadDefaultRatio, saveDefaultRatio,
  loadDefaultCaptionsEnabled, saveDefaultCaptionsEnabled,
  loadDefaultSfxEnabled, saveDefaultSfxEnabled,
  loadDefaultBottomTextEnabled, saveDefaultBottomTextEnabled,
  loadDefaultRedWordsEnabled, saveDefaultRedWordsEnabled,
  loadDefaultKeyWordColor, saveDefaultKeyWordColor,
  loadDefaultVariation, saveDefaultVariation,
  loadDefaultFormat, saveDefaultFormat, loadDefaultCanvas, saveDefaultCanvas, loadRedditDefaults, saveRedditDefaults,
  loadDefaultTextSize, saveDefaultTextSize,
  loadDefaultDetectTextEnabled, saveDefaultDetectTextEnabled,
  loadDefaultProgressEnabled, saveDefaultProgressEnabled,
  loadDefaultProgressColor, saveDefaultProgressColor,
  PROGRESS_BAR_ENABLED,
  SOUND_EFFECTS_ENABLED,
  ensureAccountSettingsSynced, SETTINGS_SYNCED_EVENT, refreshDefaultLogoFromServer,
} from './lib/client'

// Matches Repurpose.jsx's BG_OPTS/BACKGROUND_SWATCHES so a default set here looks and
// behaves exactly like one set by long-pressing on the Create page.
const BG_OPTS = [
  { id: 'black',  label: 'Black' },
  { id: 'white',  label: 'White' },
  { id: 'blur',   label: 'Blur' },
  { id: 'custom', label: 'Custom' },
]

const BACKGROUND_SWATCHES = [
  { label: 'Black',    value: '#0f1116' },
  { label: 'White',    value: '#ffffff' },
  { label: 'Midnight', value: '#111827' },
  { label: 'Charcoal', value: '#22252c' },
  { label: 'Graphite', value: '#3b3f46' },
  { label: 'Lime',     value: '#a0d83e' },
  { label: 'Aqua',     value: '#5ce1e6' },
  { label: 'Orange',   value: '#ff9700' },
  { label: 'Red',      value: '#ff3b30' },
  { label: 'Blue',     value: '#2f80ed' },
]

const WATERMARK_COLORS = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6']

// Same set editor.jsx offers per-clip afterwards, so a default picked here is always
// something a clip can still be freely adjusted to later.
const RATIO_OPTIONS = [
  { id: 'original', label: 'Exact', hint: 'Smart crop only — pick any ratio later' },
  { id: '9:16', label: '9:16', hint: 'Vertical' },
  { id: '16:9', label: '16:9', hint: 'Widescreen' },
  { id: '1:1', label: '1:1', hint: 'Square' },
  { id: '4:5', label: '4:5', hint: 'Portrait' },
  { id: '3:4', label: '3:4', hint: 'Portrait' },
  { id: '3:2', label: '3:2', hint: 'Landscape' },
]

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export default function ProfilePage() {
  const navigate = useNavigate()

  // SESSION PROFILE: Gathers credentials from browser's local cache.
  const user = JSON.parse(localStorage.getItem('user') || '{}')

  // SESSION DESTRUCTION: Logs user out and routes them to homepage.
  const logout = () => {
    clearSession()
    navigate('/')
  }

  // ── CLIP DEFAULTS: all seeded from the exact values Create/editor already read ──
  const [bg, setBg] = useState(() => loadDefaultBg() || { type: 'black' })
  const [watermark, setWatermark] = useState(loadDefaultWatermark)
  const [logo, setLogo] = useState(loadDefaultLogo)
  const [ratio, setRatio] = useState(loadDefaultRatio)
  const [captionsEnabled, setCaptionsEnabled] = useState(loadDefaultCaptionsEnabled)
  const [sfxEnabled, setSfxEnabled] = useState(loadDefaultSfxEnabled)
  const [autoEditAvailable, setAutoEditAvailable] = useState(false)
  const [autoEdit, setAutoEdit] = useState(loadAutoEditDefaults)
  useEffect(() => { fetchAutoEditStatus().then(status => setAutoEditAvailable(Boolean(status?.enabled))) }, [])
  const [detectTextEnabled, setDetectTextEnabled] = useState(loadDefaultDetectTextEnabled)
  const [bottomTextEnabled, setBottomTextEnabled] = useState(loadDefaultBottomTextEnabled)
  const [redWordsEnabled, setRedWordsEnabled] = useState(loadDefaultRedWordsEnabled)
  const [keyWordColor, setKeyWordColor] = useState(loadDefaultKeyWordColor)
  const [variation, setVariation] = useState(loadDefaultVariation)
  const [defaultFormat, setDefaultFormat] = useState(loadDefaultFormat)
  const [defaultCanvas, setDefaultCanvas] = useState(loadDefaultCanvas)
  const [reddit, setReddit] = useState(loadRedditDefaults)
  const [textSize, setTextSize] = useState(loadDefaultTextSize)
  const [progressEnabled, setProgressEnabled] = useState(loadDefaultProgressEnabled)
  const [progressColor, setProgressColor] = useState(loadDefaultProgressColor)
  const [logoError, setLogoError] = useState('')
  const [savedMsg, setSavedMsg] = useState('')
  const logoInputRef = useRef(null)
  const flashTimerRef = useRef(null)

  useEffect(() => () => clearTimeout(flashTimerRef.current), [])

  // Re-read once the account's settings arrive from the server, in case this page
  // opened before they did (new device, or this browser lost its local copy).
  useEffect(() => {
    const refresh = () => {
      setLogo(loadDefaultLogo())
      setCaptionsEnabled(loadDefaultCaptionsEnabled())
      setSfxEnabled(loadDefaultSfxEnabled())
      setDetectTextEnabled(loadDefaultDetectTextEnabled())
      setBottomTextEnabled(loadDefaultBottomTextEnabled())
      setRedWordsEnabled(loadDefaultRedWordsEnabled())
      setKeyWordColor(loadDefaultKeyWordColor())
      setVariation(loadDefaultVariation())
      setDefaultFormat(loadDefaultFormat())
      setReddit(loadRedditDefaults())
      setTextSize(loadDefaultTextSize())
      setProgressEnabled(loadDefaultProgressEnabled())
      setProgressColor(loadDefaultProgressColor())
    }
    window.addEventListener(SETTINGS_SYNCED_EVENT, refresh)
    ensureAccountSettingsSynced().then(refresh)
    refreshDefaultLogoFromServer().then(refresh)
    return () => window.removeEventListener(SETTINGS_SYNCED_EVENT, refresh)
  }, [])

  const flash = message => {
    setSavedMsg(message)
    clearTimeout(flashTimerRef.current)
    flashTimerRef.current = setTimeout(() => setSavedMsg(''), 2200)
  }

  // Background — picking Black/White/Blur saves immediately (one click IS the whole
  // decision). Custom needs a color too, so it saves as soon as a swatch or the color
  // picker is touched, always with the LATEST color already in the payload.
  const applyBg = next => {
    setBg(next)
    saveDefaultBg(next)
    flash('Default background saved')
  }
  const selectBgType = id => {
    if (id === 'custom') { applyBg({ ...bg, type: 'custom', color: bg.color || '#111827' }); return }
    applyBg({ type: id })
  }
  const selectBgColor = color => applyBg({ ...bg, type: 'custom', color })

  // Watermark text — typing only updates local state; Save commits it, so a half-typed
  // brand name never becomes every new clip's default mid-keystroke.
  const saveWatermark = () => {
    saveDefaultWatermark(watermark)
    flash('Default watermark saved')
  }
  const removeWatermark = () => {
    const cleared = { text: '', color: '#ffffff', scale: 1 }
    setWatermark(cleared)
    clearDefaultWatermark()
    flash('Default watermark removed')
  }

  // Logo — picking a file validates + saves it in one step, same as background/ratio.
  const pickLogo = async event => {
    const file = event.target.files?.[0]
    event.target.value = '' // lets picking the exact same file again re-fire onChange
    if (!file) return
    setLogoError('')
    if (file.size > MAX_DEFAULT_LOGO_BYTES) {
      setLogoError('Logo is too large to save (max 2 MB)')
      return
    }
    try {
      const dataUrl = await shrinkLogoDataUrl(await readFileAsDataUrl(file))
      setLogo(dataUrl)
      setSavedMsg('Saving…')
      const result = await saveDefaultLogo(dataUrl)
      if (result.ok) flash('Default logo saved to your account')
      else { setSavedMsg(''); setLogoError(result.error) }
    } catch {
      setLogoError('Could not read that file')
    }
  }
  const removeLogo = () => {
    setLogo('')
    clearDefaultLogo()
    flash('Default logo removed')
  }

  // Ratio — a single click is the whole decision, same as background type.
  const selectRatio = id => {
    setRatio(id)
    saveDefaultRatio(id)
    flash('Default ratio saved')
  }

  // Subtitles — a single toggle is the whole decision. New clips follow the
  // account's copy on the server, so only confirm once the server has it.
  const toggleCaptions = async () => {
    const next = !captionsEnabled
    setCaptionsEnabled(next)
    setSavedMsg('Saving…')
    const result = await saveDefaultCaptionsEnabled(next)
    if (result.ok) {
      flash(next ? 'Subtitles ON for every new clip — saved to your account' : 'Subtitles OFF for every new clip — saved to your account')
    } else {
      setCaptionsEnabled(!next)
      setSavedMsg(result.error)
    }
  }

  // Auto-Edit defaults: saved to the account like the other switches (the editor's Auto-Edit tab changes one clip).
  const changeAutoEdit = async patch => {
    const previous = autoEdit
    setAutoEdit({ ...autoEdit, ...patch })
    const result = await saveAutoEditDefaults(patch)
    if (result.ok) flash('Auto-Edit settings saved to your account')
    else { setAutoEdit(previous); setSavedMsg(result.error) }
  }

  // Sound effects — same as subtitles: confirmed only once the server has it.
  const toggleSfx = async () => {
    const next = !sfxEnabled
    setSfxEnabled(next)
    setSavedMsg('Saving…')
    const result = await saveDefaultSfxEnabled(next)
    if (result.ok) {
      flash(next ? 'Sound effects ON for every new clip — saved to your account' : 'Sound effects OFF for every new clip — saved to your account')
    } else {
      setSfxEnabled(!next)
      setSavedMsg(result.error)
    }
  }

  // Auto-detecting the video's own text on screen on the Create page: same as the switches above.
  const toggleDetectText = async () => {
    const next = !detectTextEnabled
    setDetectTextEnabled(next)
    setSavedMsg('Saving…')
    const result = await saveDefaultDetectTextEnabled(next)
    if (result.ok) {
      flash(next ? 'Auto-detect text on screen ON for new uploads — saved to your account' : 'Auto-detect text on screen OFF for new uploads — saved to your account')
    } else {
      setDetectTextEnabled(!next)
      setSavedMsg(result.error)
    }
  }

  // Bottom text and the light edit look: same as the switches above.
  const toggleSetting = async (value, setValue, save, onText, offText) => {
    const next = !value
    setValue(next)
    setSavedMsg('Saving…')
    const result = await save(next)
    if (result.ok) {
      flash(`${next ? onText : offText} — saved to your account`)
    } else {
      setValue(!next)
      setSavedMsg(result.error)
    }
  }

  // Default format and the Reddit format's own look: saved at once, confirmed once the server has it.
  const chooseFormat = async id => {
    const previous = defaultFormat
    setDefaultFormat(id)
    setSavedMsg('Saving…')
    const result = await saveDefaultFormat(id)
    if (result.ok) flash(`Default format: ${formatById(id).name} — saved to your account`)
    else { setDefaultFormat(previous); setSavedMsg(result.error) }
  }
  const chooseCanvas = async id => {
    const previous = defaultCanvas
    setDefaultCanvas(id)
    setSavedMsg('Saving…')
    const result = await saveDefaultCanvas(id)
    if (result.ok) flash(`Default output size: ${id} — saved to your account`)
    else { setDefaultCanvas(previous); setSavedMsg(result.error) }
  }
  const chooseReddit = async patch => {
    const previous = reddit
    setReddit({ ...reddit, ...patch })
    setSavedMsg('Saving…')
    const result = await saveRedditDefaults(patch)
    if (result.ok) flash('Reddit defaults saved to your account')
    else { setReddit(previous); setSavedMsg(result.error) }
  }

  // Edit variation level: saved at once, confirmed once the server has it.
  const chooseVariation = async id => {
    const previous = variation
    setVariation(id)
    setSavedMsg('Saving…')
    const result = await saveDefaultVariation(id)
    if (result.ok) {
      flash(`Edit variation: ${(VARIATION_LEVELS.find(level => level.id === id) || VARIATION_LEVELS[1]).label} — saved to your account`)
    } else {
      setVariation(previous)
      setSavedMsg(result.error)
    }
  }

  // Key words' colour: saved at once, confirmed once the server has it.
  const chooseKeyWordColor = async id => {
    const previous = keyWordColor
    setKeyWordColor(id)
    setSavedMsg('Saving…')
    const result = await saveDefaultKeyWordColor(id)
    if (result.ok) {
      flash(`Key words: ${(KEY_WORD_COLORS.find(color => color.id === id) || KEY_WORD_COLORS[0]).label} — saved to your account`)
    } else {
      setKeyWordColor(previous)
      setSavedMsg(result.error)
    }
  }

  // Text size: saved when the slider is let go, confirmed once the server has it.
  const commitTextSize = async size => {
    setSavedMsg('Saving…')
    const result = await saveDefaultTextSize(size)
    if (result.ok) flash(`Text size ${size} for new clips — saved to your account`)
    else setSavedMsg(result.error)
  }

  // Highlighted key words and the progress bar: same as the switches above.
  const makeToggle = (value, setValue, save, label) => async () => {
    const next = !value
    setValue(next)
    setSavedMsg('Saving…')
    const result = await save(next)
    if (result.ok) {
      flash(`${label} ${next ? 'ON' : 'OFF'} for every new clip — saved to your account`)
    } else {
      setValue(!next)
      setSavedMsg(result.error)
    }
  }
  const toggleProgress = makeToggle(progressEnabled, setProgressEnabled, saveDefaultProgressEnabled, 'Progress bar')

  // Colours: saved once the pick settles (the custom picker reports every step of a drag).
  const colorTimersRef = useRef({})
  useEffect(() => () => Object.values(colorTimersRef.current).forEach(clearTimeout), [])
  const pickColor = (name, color, setValue, save, label) => {
    setValue(color.toUpperCase())
    clearTimeout(colorTimersRef.current[name])
    colorTimersRef.current[name] = setTimeout(async () => {
      setSavedMsg('Saving…')
      const result = await save(color)
      if (result.ok) flash(`${label} colour saved — used on every new clip`)
      else setSavedMsg(result.error)
    }, 500)
  }

  return (
    /*
      PAGE BASE LAYER: Workspace layout wrapper.
      - Styled by .workspace-page (index.css).
    */
    <div className="workspace-page mobile-page mobile-profile-page">

      {/* HEADER HERO BAR: Account page title and logout button */}
      <header className="workspace-hero mobile-page-hero">
        <div>
          <span className="eyebrow">Account</span>
          <h1>Workspace Profile</h1>
          <p>Manage session access, plan details, and creator workspace identity.</p>
        </div>

        {/* LOGOUT BUTTON: Red-accented button (.btn-danger in index.css). */}
        <button className="btn btn-danger" type="button" onClick={logout}>
          <span className="material-symbols-outlined">logout</span>
          Logout
        </button>
      </header>

      {/*
        PROFILE GRID: Displays account panels in columns on desktop.
        - Styled by .profile-grid and .premium-profile-grid in index.css.
      */}
      <section className="profile-grid premium-profile-grid mobile-card-stack">

        {/*
          PANEL 1: User Identity Details.
          - Avatar: A circle generated by pulling the first letter of user's name (or email) and capitalising it (.profile-avatar in index.css).
          - Details: Display name and email loaded from browser cache.
        */}
        <article className="profile-panel">
          {/* Circular letter avatar (picks first letter, defaults to 'R' for Reclipper) */}
          <div className="profile-avatar">{(user.name || user.email || 'R').slice(0, 1).toUpperCase()}</div>
          <div>
            <h2>{user.name || 'Meme Clipper User'}</h2>
            <p>{user.email || 'No email saved yet'}</p>
          </div>
        </article>

        {/*
          PANEL 2: Workspace access summary.
          - Shows the account's real plan when the server provides one; otherwise
            describes what this workspace includes (no fake "Pro" placeholder).
        */}
        <article className="profile-panel">
          <span className="eyebrow">{user.plan ? 'Current plan' : 'Workspace access'}</span>
          <h2>{user.plan || 'Creator workspace'}</h2>
          <p>AI overlays, Instagram captions, editor, projects, mobile preview, and export review.</p>
        </article>

        {/* APPEARANCE: Light / Dark / Auto for the whole app (remembered on this device). */}
        <article className="profile-panel" style={{ gridColumn: '1 / -1' }}>
          <span className="eyebrow">Appearance</span>
          <h2>Light, dark or follow my device</h2>
          <p style={{ marginBottom: 14 }}>
            Auto follows your phone or computer setting and switches by itself. Your choice is remembered on this device.
          </p>
          <div style={{ maxWidth: 360 }}><ThemeToggle /></div>
        </article>

        {/*
          PANEL 3: CLIP DEFAULTS — background, watermark, logo, subtitles, ratio.
          Full-width (spans both grid columns): every new clip starts with these,
          changeable here anytime and picked up by the very next upload.
        */}
        <article className="profile-panel" style={{ gridColumn: '1 / -1' }}>
          <span className="eyebrow">Clip defaults</span>
          <h2>Applied to every new clip</h2>
          <p style={{ marginBottom: 20 }}>
            Set once here; each new upload starts with these. Nothing here changes a clip
            already made — open it in the editor to adjust that one.
          </p>

          <div style={{
            minHeight: 20, marginBottom: 18, fontSize: 13, fontWeight: 600,
            color: !savedMsg ? 'transparent' : savedMsg.startsWith("Couldn't") ? 'var(--danger, #ff5a5a)' : 'var(--teal, #4ade80)',
            transition: 'color 0.15s',
          }}>
            {savedMsg || '—'}
          </div>

          <div style={{ display: 'grid', gap: 28 }}>

            {/* ── Background ── */}
            <section>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>Background</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {BG_OPTS.map(opt => {
                  const active = bg.type === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={active ? 'btn btn-accent' : 'btn btn-glass'}
                      onClick={() => selectBgType(opt.id)}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
              {bg.type === 'custom' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 14 }}>
                  {BACKGROUND_SWATCHES.map(sw => {
                    const active = (bg.color || '').toLowerCase() === sw.value.toLowerCase()
                    return (
                      <button
                        key={sw.value}
                        type="button"
                        title={sw.label}
                        aria-label={sw.label}
                        onClick={() => selectBgColor(sw.value)}
                        style={{
                          width: 32, height: 32, borderRadius: '50%', flexShrink: 0, cursor: 'pointer', padding: 0,
                          background: sw.value,
                          border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
                          boxShadow: active ? '0 0 0 3px var(--accent-glow)' : 'none',
                        }}
                      />
                    )
                  })}
                  <input
                    type="color"
                    aria-label="Custom background color"
                    value={/^#[0-9a-fA-F]{6}$/.test(bg.color || '') ? bg.color : '#111827'}
                    onChange={e => selectBgColor(e.target.value)}
                    style={{ width: 36, height: 32, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'none', cursor: 'pointer' }}
                  />
                </div>
              )}
            </section>

            {/* ── Watermark name — the full per-clip feature while WATERMARK_ENABLED is on (lib/client.js),
                otherwise just the account name ── */}
            {WATERMARK_ENABLED ? (
            <section>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>Watermark name</h3>
              <input
                type="text"
                value={watermark.text}
                onChange={e => setWatermark({ ...watermark, text: e.target.value })}
                placeholder="@yourbrand"
                maxLength={40}
                style={{
                  width: '100%', maxWidth: 320, padding: '9px 12px', borderRadius: 8,
                  border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)',
                  fontSize: 14, marginBottom: 12,
                }}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                {WATERMARK_COLORS.map(color => {
                  const active = watermark.color.toLowerCase() === color.toLowerCase()
                  return (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      onClick={() => setWatermark({ ...watermark, color })}
                      style={{
                        width: 28, height: 28, borderRadius: '50%', flexShrink: 0, cursor: 'pointer', padding: 0,
                        background: color,
                        border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
                        boxShadow: active ? '0 0 0 3px var(--accent-glow)' : 'none',
                      }}
                    />
                  )
                })}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-accent" onClick={saveWatermark}>Save watermark</button>
                {(watermark.text || loadDefaultWatermark().text) && (
                  <button type="button" className="btn btn-glass" onClick={removeWatermark}>Remove default</button>
                )}
              </div>
            </section>
            ) : (
            // The account name: drawn faint on every post (Post page) and Reel download, near the
            // bottom of the picture or video (accountWatermark.js). Same saved value as the Post page.
            <section>
              <h3 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 700 }}>Account name (watermark)</h3>
              <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--text-muted)' }}>
                Shown faint with a soft shadow near the bottom of your posts and Reels. Leave empty for none.
              </p>
              <input
                type="text"
                value={watermark.text}
                onChange={e => setWatermark({ ...watermark, text: e.target.value })}
                placeholder="@youraccount"
                maxLength={40}
                aria-label="Account name"
                style={{
                  width: '100%', maxWidth: 320, padding: '9px 12px', borderRadius: 8,
                  border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)',
                  fontSize: 14, marginBottom: 12,
                }}
              />
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-accent" onClick={saveWatermark}>Save account name</button>
                {(watermark.text || loadDefaultWatermark().text) && (
                  <button type="button" className="btn btn-glass" onClick={removeWatermark}>Remove</button>
                )}
              </div>
            </section>
            )}

            {/* ── Logo ── */}
            <section>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>Logo</h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                {logo ? (
                  <img
                    src={logo}
                    alt="Default logo"
                    style={{ width: 56, height: 56, objectFit: 'contain', border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }}
                  />
                ) : (
                  <div style={{
                    width: 56, height: 56, borderRadius: 8, border: '1px dashed var(--border)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 11,
                  }}>
                    None
                  </div>
                )}
                <div style={{ display: 'flex', gap: 10 }}>
                  <button type="button" className="btn btn-glass" onClick={() => logoInputRef.current?.click()}>
                    {logo ? 'Replace logo' : 'Upload logo'}
                  </button>
                  {logo && (
                    <button type="button" className="btn btn-glass" onClick={removeLogo}>Remove</button>
                  )}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={pickLogo}
                    style={{ display: 'none' }}
                  />
                </div>
              </div>
              <p style={{ marginTop: 10, fontSize: 12, color: logoError ? 'var(--danger, #ff5a5a)' : 'var(--text-muted)' }}>
                {logoError || 'Placed and sized automatically, same as picking it in the editor\'s Logo tab. Max 2 MB.'}
              </p>
            </section>

            {/* ── Text on screen: auto-detect the video's own text ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Text on screen</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                ON: when you pick a video, the AI reads the text already on it and fills the text box with a reworded version.
                OFF: the box stays empty, so the AI writes new text on screen. You can still tap Detect with AI on the Create page.
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={detectTextEnabled} onChange={toggleDetectText} />
                <span style={{ fontSize: 14 }}>Auto-detect the video's text on screen {detectTextEnabled ? 'ON' : 'OFF'} for new uploads</span>
              </label>
            </section>

            {/* ── Text size (top text and bottom text) ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Text size</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                Size of the text on screen and the bottom text for new Meme clips (16 by default), and for any format that has no size of its own under Format defaults below. A line fills the video's width before the next line starts. Each clip can change it in the editor.
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, maxWidth: 360 }}>
                <input type="range" className="range" min="14" max="30" value={textSize}
                  onChange={event => setTextSize(parseInt(event.target.value, 10))}
                  onPointerUp={event => commitTextSize(parseInt(event.currentTarget.value, 10))}
                  onKeyUp={event => commitTextSize(parseInt(event.currentTarget.value, 10))}
                  aria-label="Default text size" style={{ flex: 1 }} />
                <span style={{ fontSize: 14, fontWeight: 700, minWidth: 34 }}>{textSize}px</span>
              </div>
            </section>

            {/* ── Bottom text (second text on screen) ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Bottom text</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                A second text on screen under the video, written by the AI to go with the top text (like the best reply under the clip). It exists in the Meme format only: Reddit, Twitch, Speaker follow and Podcast split never have one. A bottom text you type on the Create page always wins. Each Meme clip can change it in the editor's Caption 2 tab. This switch is for Reclipper clips: long-to-short (Clipper) clips never get a bottom text by themselves, you add one in the editor.
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={bottomTextEnabled} onChange={() => toggleSetting(bottomTextEnabled, setBottomTextEnabled, saveDefaultBottomTextEnabled, 'AI bottom text ON for new clips', 'AI bottom text OFF for new clips')} />
                <span style={{ fontSize: 14 }}>AI bottom text {bottomTextEnabled ? 'ON' : 'OFF'} for new clips</span>
              </label>
            </section>

            {/* ── Coloured key words in the text on screen ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Key words</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                The 1–2 nouns that carry the text on screen (a name, a place, a thing) are coloured automatically, or none when there's no noun worth it, and picked again when the text is edited. This is the default for your clips; in the editor's Overlay tab each clip can turn it off or tap words to choose its own.
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={redWordsEnabled} onChange={() => toggleSetting(redWordsEnabled, setRedWordsEnabled, saveDefaultRedWordsEnabled, 'Coloured key words ON by default', 'Coloured key words OFF by default')} />
                <span style={{ fontSize: 14 }}>Coloured key words {redWordsEnabled ? 'ON' : 'OFF'} by default</span>
              </label>
              {/* Their colour, for every clip. */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {KEY_WORD_COLORS.map(color => (
                  <button
                    key={color.id}
                    type="button"
                    onClick={() => chooseKeyWordColor(color.id)}
                    aria-pressed={keyWordColor === color.id}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 8, cursor: 'pointer',
                      background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: keyWordColor === color.id ? 700 : 500,
                      border: keyWordColor === color.id ? `2px solid ${color.hex}` : '1px solid var(--border, rgba(255,255,255,0.15))',
                    }}
                  >
                    <span style={{ width: 14, height: 14, borderRadius: '50%', background: color.hex, display: 'inline-block' }} />
                    {color.label}
                  </button>
                ))}
              </div>
            </section>

            {/* ── Format ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Format</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                The layout new uploads start with. Each format keeps its own edits; you can pick a different one on the Create page for each upload.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {SELECTABLE_FORMATS.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={defaultFormat === item.id}
                    onClick={() => chooseFormat(item.id)}
                    style={{
                      background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: defaultFormat === item.id ? 700 : 500,
                      border: defaultFormat === item.id ? '2px solid var(--accent)' : '1px solid var(--border, rgba(255,255,255,0.15))',
                      borderRadius: 8, padding: '7px 16px', cursor: 'pointer',
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
              <p style={{ margin: '8px 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>{formatById(defaultFormat).hint} Meme keeps the background, text size and bottom text settings above and below.</p>

              <h4 style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 700 }}>Output size for new clips</h4>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                {['9:16', '1:1', '4:5', '3:4', '16:9'].map(id => (
                  <button key={id} type="button" aria-pressed={defaultCanvas === id} onClick={() => chooseCanvas(id)}
                    style={{ background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: defaultCanvas === id ? 700 : 500, border: defaultCanvas === id ? '2px solid var(--accent)' : '1px solid var(--border, rgba(255,255,255,0.15))', borderRadius: 8, padding: '6px 14px', cursor: 'pointer' }}>
                    {id}
                  </button>
                ))}
              </div>
              <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>The size of the finished video for Reddit and Speaker follow. Meme is always a full 9:16 picture. Each clip can change it in the editor, and it is separate from how the main video is cropped inside it.</p>

              <h4 style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 700 }}>Format defaults</h4>
              <FormatDefaults onFlash={flash} />
            </section>

            {/* ── Edit variation ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Edit variation</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                Small changes to the downloaded file (colour, grain, audio tone, file details) that never change what the video shows or says. Each clip can pick its own on the Create page or in the editor. They don't make reused footage original, and nothing guarantees an account is never flagged.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {VARIATION_LEVELS.map(level => (
                  <button
                    key={level.id}
                    type="button"
                    aria-pressed={variation === level.id}
                    onClick={() => chooseVariation(level.id)}
                    style={{
                      background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: variation === level.id ? 700 : 500,
                      border: variation === level.id ? '2px solid var(--accent)' : '1px solid var(--border, rgba(255,255,255,0.15))',
                      borderRadius: 8, padding: '7px 16px', cursor: 'pointer',
                    }}
                  >
                    {level.label}{level.id === 'low' ? ' (default)' : ''}
                  </button>
                ))}
              </div>
              <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                {(VARIATION_LEVELS.find(level => level.id === variation) || VARIATION_LEVELS[1]).hint}
              </p>
            </section>

            {/* ── Subtitles ── */}
            <section>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>Subtitles</h3>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={captionsEnabled} onChange={toggleCaptions} />
                <span style={{ fontSize: 14 }}>Auto-captions start {captionsEnabled ? 'ON' : 'OFF'} for new clips</span>
              </label>
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                Subtitles use the Caption Kit: 40 styles with the spoken word highlighted. Pick the style for each clip in the editor's Subtitles tab, and tap "Save as my default" there to start new clips with it.
              </p>
            </section>

            {/* ── Progress bar (hidden while PROGRESS_BAR_ENABLED is off; settings are kept) ── */}
            {PROGRESS_BAR_ENABLED ? <section>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>Progress bar</h3>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={progressEnabled} onChange={toggleProgress} />
                <span style={{ fontSize: 14 }}>Progress bar starts {progressEnabled ? 'ON' : 'OFF'} for new clips</span>
              </label>
              <ColorChoice
                label="Progress bar colour"
                value={progressColor}
                onPick={color => pickColor('progress', color, setProgressColor, saveDefaultProgressColor, 'Progress bar')}
              />
            </section> : null}

            {/* ── Auto-Edit (shown only while the server has it switched on) ── */}
            {autoEditAvailable ? <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Sound effects, music and zooms (Auto-Edit)</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                New clips get sound effects on the right words, background music under the voice, punch-in zooms, added when you download. You can change or switch it off per clip in the editor's Auto-Edit tab.
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content', marginBottom: 10 }}>
                <input type="checkbox" checked={autoEdit.enabled} onChange={() => changeAutoEdit({ enabled: !autoEdit.enabled })} />
                <span style={{ fontSize: 14 }}>Auto-Edit {autoEdit.enabled ? 'ON' : 'OFF'} for new clips</span>
              </label>
              <div className="row-wrap" style={{ marginBottom: 6 }}>
                {AUTOEDIT_PRESETS.map(item => (
                  <button key={item.id} type="button" className={`btn btn-sm ${autoEdit.preset === item.id ? 'btn-solid-white' : 'btn-glass'}`} onClick={() => changeAutoEdit({ preset: item.id })}>{item.label}</button>
                ))}
              </div>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>{(AUTOEDIT_PRESETS.find(item => item.id === autoEdit.preset) || AUTOEDIT_PRESETS[0]).hint}</p>
              <label style={{ display: 'block', marginBottom: 10 }}>
                <span style={{ fontSize: 13 }}>Intensity: {autoEdit.intensity}%</span>
                <input type="range" className="range" min="0" max="100" value={autoEdit.intensity} onChange={event => setAutoEdit({ ...autoEdit, intensity: parseInt(event.target.value, 10) })} onPointerUp={() => changeAutoEdit({ intensity: autoEdit.intensity })} onKeyUp={() => changeAutoEdit({ intensity: autoEdit.intensity })} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={autoEdit.music} onChange={() => changeAutoEdit({ music: !autoEdit.music })} />
                <span style={{ fontSize: 14 }}>Background music {autoEdit.music ? 'ON' : 'OFF'}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content', marginTop: 10 }}>
                <input type="checkbox" checked={Boolean(autoEdit.visuals)} onChange={() => changeAutoEdit({ visuals: !autoEdit.visuals })} />
                <span style={{ fontSize: 14 }}>Punch-in zooms and shakes {autoEdit.visuals ? 'ON' : 'OFF'} (off keeps the framing exactly as in the editor)</span>
              </label>
              {autoEdit.music ? (
                <label style={{ display: 'block', marginTop: 10 }}>
                  <span style={{ fontSize: 13 }}>Music volume: {autoEdit.musicDb} dB under the voice (lower = quieter)</span>
                  <input type="range" className="range" min="-24" max="-8" value={autoEdit.musicDb} onChange={event => setAutoEdit({ ...autoEdit, musicDb: parseInt(event.target.value, 10) })} onPointerUp={() => changeAutoEdit({ musicDb: autoEdit.musicDb })} onKeyUp={() => changeAutoEdit({ musicDb: autoEdit.musicDb })} />
                </label>
              ) : null}
            </section> : null}

            {/* ── Sound effects (hidden while SOUND_EFFECTS_ENABLED is off; the setting is kept) ── */}
            {SOUND_EFFECTS_ENABLED ? <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Sound effects</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                The AI still places them on every clip. You can switch them on or off per clip in the editor's Sounds tab.
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', width: 'fit-content' }}>
                <input type="checkbox" checked={sfxEnabled} onChange={toggleSfx} />
                <span style={{ fontSize: 14 }}>Sound effects start {sfxEnabled ? 'ON' : 'OFF'} for new clips</span>
              </label>
            </section> : null}

            {/* ── Ratio ── */}
            <section>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Ratio</h3>
              <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
                New clips open in this ratio, applied to the cropped clip just like picking it
                in the editor. You can still change it per clip in the editor.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {RATIO_OPTIONS.map(opt => {
                  const active = ratio === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.hint}
                      className={active ? 'btn btn-accent' : 'btn btn-glass'}
                      onClick={() => selectRatio(opt.id)}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </section>

          </div>
        </article>

        {/* PANEL 4: CUSTOM PROMPTS — this account's extra AI instructions. */}
        <CustomPromptsPanel />

        {/* PANEL 5: MORE APPS — Reclipper 2–5 on the same phone, each with its own login. */}
        <MoreAppsPanel />

      </section>
    </div>
  )
}

// ── CUSTOM PROMPTS ──
// The account's own instructions for the AI, for every new clip until removed. The text-on-screen
// prompt goes ON TOP of the standard one (campaign rules that win where they conflict); the caption
// prompt replaces the standard caption prompt.
// Stored only on the server (account settings), so they apply from any device.
const CUSTOM_PROMPT_FIELDS = [
  {
    key: 'rc_custom_overlay_prompt',
    title: 'Text on screen',
    hint: 'Your campaign rules for the on-screen text (what to mention, tone, length). Added on top of the standard prompt, and they win where they conflict.',
    placeholder: 'e.g. Write 10 hype on-screen texts for the Nike Air Max campaign, each mentioning the shoe, under 10 words, ending with an emoji.',
  },
  {
    key: 'rc_custom_caption_prompt',
    title: 'Caption',
    hint: 'Your full prompt for the Instagram caption. Used instead of the standard one.',
    placeholder: 'e.g. Write a 3-line Instagram caption about this video for the Nike Air Max campaign. Add #nike #airmax and end with "Shop the drop at nike.com".',
  },
]
const MAX_CUSTOM_PROMPT_CHARS = 20000

function saveErrorText(err) {
  const status = err?.response?.status
  const detail = err?.response?.data?.detail
  return status
    ? `Couldn't save (error ${status}${detail ? `: ${detail}` : ''}).`
    : "Couldn't reach the server — check your connection and try again."
}

function CustomPromptField({ field, saved, onSaved }) {
  const [draft, setDraft] = useState(saved)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDraft(saved) }, [saved])

  const save = async value => {
    setBusy(true)
    setStatus('Saving…')
    try {
      await api.put('/account/settings', { settings: { [field.key]: value } })
      onSaved(value || '')
      setDraft(value || '')
      setStatus(value ? 'Saved — your new clips will use this prompt.' : 'Removed — new clips use the standard prompt.')
    } catch (err) {
      setStatus(saveErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const active = Boolean(saved.trim())
  const unsaved = draft !== saved
  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{field.title}</h3>
        <span className={active ? 'chip chip-ok' : 'chip'}>{active ? 'In use for your new clips' : 'Not set — standard prompt'}</span>
      </div>
      <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--text-muted)' }}>{field.hint}</p>
      <textarea
        className="glass-input"
        rows={4}
        maxLength={MAX_CUSTOM_PROMPT_CHARS}
        placeholder={field.placeholder}
        value={draft}
        onChange={event => { setDraft(event.target.value); setStatus('') }}
        style={{ width: '100%', resize: 'vertical', fontSize: 14 }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
        <button type="button" className="btn btn-accent btn-sm" disabled={busy || !draft.trim() || !unsaved} onClick={() => save(draft.trim())}>
          Save
        </button>
        {active ? (
          <button type="button" className="btn btn-glass btn-sm" disabled={busy} onClick={() => save(null)}>
            Remove
          </button>
        ) : null}
        {status ? (
          <span style={{ fontSize: 12, fontWeight: 600, color: status.startsWith("Couldn't") ? 'var(--danger, #ff5a5a)' : status === 'Saving…' ? 'var(--text-muted)' : 'var(--teal, #4ade80)' }}>
            {status}
          </span>
        ) : unsaved && active ? (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Unsaved changes</span>
        ) : null}
      </div>
    </section>
  )
}

function CustomPromptsPanel() {
  const [saved, setSaved] = useState(null) // null while loading
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    let cancelled = false
    api.get('/account/settings')
      .then(({ data }) => {
        if (cancelled) return
        const settings = data?.settings || {}
        setSaved(Object.fromEntries(CUSTOM_PROMPT_FIELDS.map(f => [f.key, settings[f.key] || ''])))
      })
      .catch(() => { if (!cancelled) setLoadError("Couldn't load your prompts — check your connection and reopen this page.") })
    return () => { cancelled = true }
  }, [])

  return (
    <article className="profile-panel" style={{ gridColumn: '1 / -1' }}>
      <span className="eyebrow">Custom prompts</span>
      <h2>Steer the AI for your campaign</h2>
      <p style={{ marginBottom: 20 }}>
        Saved prompts apply to every new clip you generate, until you remove them. The text on
        screen prompt is added on top of the standard one, which already studies the whole video
        (picture and sound) and keeps the language clean, so just write your campaign's rules. The
        caption prompt replaces the standard caption prompt, so write it in full. Leave empty to
        use the standard prompt. Clips already made don't change.
      </p>
      {loadError ? (
        <div className="error-box">{loadError}</div>
      ) : !saved ? (
        <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading…</p>
      ) : (
        <div style={{ display: 'grid', gap: 28 }}>
          {CUSTOM_PROMPT_FIELDS.map(field => (
            <CustomPromptField
              key={field.key}
              field={field}
              saved={saved[field.key]}
              onSaved={value => setSaved(prev => ({ ...prev, [field.key]: value }))}
            />
          ))}
        </div>
      )}
    </article>
  )
}

// Default colour picker for Profile: the same swatches as the editor, plus any colour.
const COLOR_SWATCHES = ['#FFD400', '#39E75F', '#FF3B30', '#FF7A1A', '#4FC3F7', '#FFFFFF']
function ColorChoice({ label, value, onPick }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
      <span style={{ fontSize: 13, color: 'var(--text-muted)', minWidth: 120 }}>{label}</span>
      {COLOR_SWATCHES.map(color => (
        <button
          key={color}
          type="button"
          aria-label={`${label} ${color}`}
          onClick={() => onPick(color)}
          style={{ width: 28, height: 28, borderRadius: 999, background: color, cursor: 'pointer', border: value === color ? '3px solid var(--accent, #ff7a1a)' : '1px solid var(--line)' }}
        />
      ))}
      <label title="Any colour" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
        <input
          type="color"
          aria-label={`${label}, any colour`}
          value={value.toLowerCase()}
          onChange={event => onPick(event.target.value)}
          style={{ width: 32, height: 28, padding: 0, border: COLOR_SWATCHES.includes(value) ? '1px solid var(--line)' : '3px solid var(--accent, #ff7a1a)', borderRadius: 6, background: 'transparent', cursor: 'pointer' }}
        />
        Custom
      </label>
    </div>
  )
}

// Install links for Reclipper 2–5 (appSlot.js): each one is a separate app on the phone that keeps
// its own login, so several accounts can be used side by side.
function MoreAppsPanel() {
  const [copied, setCopied] = useState(0)
  const copy = async slot => {
    const url = appSlotInstallUrl(slot)
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      window.prompt('Copy this link', url)
    }
    setCopied(slot)
    setTimeout(() => setCopied(current => (current === slot ? 0 : current)), 2000)
  }
  const slots = Array.from({ length: APP_SLOT_COUNT - 1 }, (_, index) => index + 2)

  return (
    <article className="profile-panel" style={{ gridColumn: '1 / -1' }}>
      <span className="eyebrow">More apps</span>
      <h2>Use another account on this phone</h2>
      <p style={{ marginBottom: 14 }}>
        You're in <strong>{APP_NAME}</strong>. Each Meme Clipper app below keeps its own login, so you can stay signed
        in to a different account in each one. To add one: copy its link, open it in Chrome, then tap ⋮ → Install
        app (or Add to Home screen), and sign in there.
      </p>
      <div style={{ display: 'grid', gap: 8 }}>
        {slots.map(slot => (
          <div key={slot} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              Meme Clipper {slot}{slot === APP_SLOT ? ' (this app)' : ''}
            </span>
            <button type="button" className="btn btn-glass btn-sm" onClick={() => copy(slot)}>
              <span className="material-symbols-outlined">{copied === slot ? 'check' : 'content_copy'}</span>
              {copied === slot ? 'Copied' : 'Copy link'}
            </button>
          </div>
        ))}
      </div>
    </article>
  )
}
