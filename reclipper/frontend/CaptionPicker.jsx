// The subtitle style picker (Round 121): all 33 Caption Kit templates with their thumbnails, "Words on
// screen", position / size / colour controls, and a quick preview. Everything it changes is the clip's
// { template, mode, overrides } (captionKit.js); the server draws it (backend/caption_kit.js).
import { useState } from 'react'
import { api, resolveUrl, loadDefaultCaptionKit, saveDefaultCaptionKit } from './lib/client'
import { CAPTION_MODES, CAPTION_TEMPLATES, captionTemplateById, captionThumbUrl, normalizeCaptionKit } from './captionKit'

const toHex = value => `#${String(value || 'FFFFFF').replace('#', '').toUpperCase()}`

export default function CaptionPicker({ kit, onChange, clipId, ColorControl, defaultY, hideSaveDefault = false }) {
  const current = normalizeCaptionKit(kit)
  const template = captionTemplateById(current.template)
  const [preview, setPreview] = useState(null) // { url } | null
  const [previewState, setPreviewState] = useState('idle') // idle | loading | error
  const [previewError, setPreviewError] = useState('')
  const [defaultMsg, setDefaultMsg] = useState('')

  const mode = current.mode || template.mode
  // defaultY: where the subtitles really sit until a position is chosen (a Twitch clip's seam), so the slider agrees with the preview and the download
  const y = current.overrides.y ?? defaultY ?? template.y
  const size = current.overrides.size ?? template.size
  const x = current.overrides.x ?? 0.5
  const mainColor = toHex(current.overrides.color ?? template.color)
  const highlightColor = toHex(current.overrides.active?.box?.color ?? current.overrides.active?.color ?? template.activeColor ?? 'FFE600')

  const setKit = patch => onChange(normalizeCaptionKit({ ...current, ...patch }))
  const setOverride = patch => setKit({ overrides: { ...current.overrides, ...patch } })
  // A new template keeps WHERE and HOW BIG the subtitles are (R141: choosing another template must not move or resize them), and the
  // "Words on screen" choice; only its own colours start fresh.
  const chooseTemplate = id => {
    setPreview(null)
    const keep = { y, size, ...(current.overrides.x != null ? { x: current.overrides.x } : {}) }
    onChange(normalizeCaptionKit({ template: id, mode: current.mode, overrides: keep }))
  }
  const setHighlight = hex => {
    const value = hex.replace('#', '').toUpperCase()
    setOverride({ active: template.activeBox ? { ...(current.overrides.active || {}), box: { color: value } } : { ...(current.overrides.active || {}), color: value } })
  }

  // "Save as my default": this style, words on screen, position, size and colours for every new clip.
  const saveAsDefault = async () => {
    setDefaultMsg('Saving…')
    const result = await saveDefaultCaptionKit(current)
    setDefaultMsg(result.ok ? `Saved: ${template.name} will be used for new clips.` : result.error)
    setTimeout(() => setDefaultMsg(''), 4000)
  }
  const savedDefault = loadDefaultCaptionKit()
  const isDefault = savedDefault && JSON.stringify(normalizeCaptionKit(savedDefault)) === JSON.stringify(current)

  const runPreview = async () => {
    if (!clipId || previewState === 'loading') return
    setPreviewState('loading')
    setPreviewError('')
    try {
      const { data } = await api.post(`/clips/${clipId}/captions/preview`, { caption_kit: { template: current.template, ...(current.mode ? { mode: current.mode } : {}), overrides: current.overrides } })
      setPreview({ url: `${resolveUrl(data.url)}` })
      setPreviewState('idle')
    } catch (error) {
      setPreviewState('error')
      setPreviewError(error?.response?.data?.detail || error?.message || 'Could not make the preview')
    }
  }

  return (
    <div className="caption-picker" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <div className="text-label" style={{ marginBottom: 6 }}>Style ({CAPTION_TEMPLATES.length} templates)</div>
        <div
          role="listbox"
          aria-label="Subtitle style"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 8, maxHeight: 360, overflowY: 'auto', paddingRight: 4 }}
        >
          {CAPTION_TEMPLATES.map(item => {
            const active = item.id === current.template
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => chooseTemplate(item.id)}
                title={item.description}
                style={{
                  display: 'flex', flexDirection: 'column', gap: 4, padding: 4, textAlign: 'left', cursor: 'pointer', color: 'inherit',
                  background: active ? 'rgba(255,90,61,0.16)' : 'transparent', borderRadius: 8,
                  border: active ? '2px solid var(--accent, #ff5a3d)' : '1px solid var(--border, rgba(255,255,255,0.15))',
                }}
              >
                <img src={captionThumbUrl(item)} alt="" loading="lazy" style={{ width: '100%', aspectRatio: '9 / 8', objectFit: 'cover', objectPosition: 'center 62%', borderRadius: 6, background: '#0b0d1a' }} />
                <span style={{ fontSize: 12, fontWeight: 700, lineHeight: 1.2 }}>{item.name}</span>
                <span style={{ fontSize: 10, opacity: 0.7, lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{item.description}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="editor-field">
        <span className="text-label">Words on screen</span>
        <div className="row-wrap">
          {CAPTION_MODES.map(item => (
            <button key={item.id} type="button" className={`btn btn-sm ${mode === item.id ? 'btn-solid-white' : 'btn-glass'}`} aria-pressed={mode === item.id} onClick={() => setKit({ mode: item.id })}>
              {item.label}
            </button>
          ))}
        </div>
        <span className="subtle" style={{ fontSize: 12 }}>{template.name} starts with {CAPTION_MODES.find(item => item.id === template.mode)?.label.toLowerCase()}.</span>
      </div>

      <label className="editor-field">
        <span className="text-label">Vertical position</span>
        <input type="range" className="range" min="0.05" max="0.95" step="0.01" value={y} onChange={event => setOverride({ y: Number(event.target.value) })} />
        <span className="editor-value">{Math.round(y * 100)}% from the top</span>
      </label>

      <label className="editor-field">
        <span className="text-label">Horizontal position</span>
        <input type="range" className="range" min="0.05" max="0.95" step="0.01" value={x} onChange={event => setOverride({ x: Number(event.target.value) })} />
        <span className="editor-value">{Math.round(x * 100)}% from the left</span>
      </label>

      <label className="editor-field">
        <span className="text-label">Text size</span>
        <input type="range" className="range" min="0.04" max="0.25" step="0.005" value={size} onChange={event => setOverride({ size: Number(event.target.value) })} />
        <span className="editor-value">{Math.round(size * 1000) / 10}% of the short side</span>
      </label>

      <div className="editor-inline-field">
        <label className="editor-field">
          <span className="text-label">Main colour</span>
          {ColorControl ? <ColorControl value={mainColor} onChange={hex => setOverride({ color: hex.replace('#', '').toUpperCase() })} /> : null}
        </label>
        <label className="editor-field">
          <span className="text-label">{template.activeBox ? 'Highlight box colour' : 'Highlight colour'}</span>
          {ColorControl ? <ColorControl value={highlightColor} onChange={setHighlight} /> : null}
        </label>
      </div>

      <div className="editor-field stack">
        <span className="text-label">Extras</span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={Boolean(current.overrides.slam)} onChange={event => setOverride({ slam: event.target.checked ? { on: true } : undefined })} />
          <span style={{ fontSize: 14 }}>Slam the key word <span className="subtle" style={{ fontSize: 12 }}>(numbers and strong words fill the screen for a moment)</span></span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={Boolean(current.overrides.emoji)} onChange={event => setOverride({ emoji: event.target.checked ? { on: true } : undefined })} />
          <span style={{ fontSize: 14 }}>Auto emoji <span className="subtle" style={{ fontSize: 12 }}>(a 3D picture above the captions for words like money, idea, rocket)</span></span>
        </label>
      </div>

      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-glass btn-sm" onClick={runPreview} disabled={!clipId || previewState === 'loading'}>
          <span className={`material-symbols-outlined${previewState === 'loading' ? ' anim-spin' : ''}`} style={{ fontSize: 16 }}>{previewState === 'loading' ? 'progress_activity' : 'play_arrow'}</span>
          {previewState === 'loading' ? 'Making preview…' : 'Preview 3 seconds'}
        </button>
        <button type="button" className="btn btn-glass btn-sm" onClick={() => { setPreview(null); onChange(normalizeCaptionKit({ template: current.template, mode: current.mode, overrides: {} })) }}>
          Reset position, size and colours
        </button>
        {previewState === 'error' ? <span className="subtle" style={{ fontSize: 12, color: 'var(--danger, #ff6b6b)' }}>{previewError}</span> : null}
      </div>
      {hideSaveDefault ? null : <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-accent btn-sm" onClick={saveAsDefault} disabled={Boolean(isDefault) && !defaultMsg}>
          {isDefault && !defaultMsg ? 'This is your default' : 'Save as my default'}
        </button>
        <span className="subtle" style={{ fontSize: 12 }}>{defaultMsg || 'New clips start with your default style, size and colours. This clip keeps its own.'}</span>
      </div>}
      {preview ? (
        <video key={preview.url} src={preview.url} controls autoPlay muted loop playsInline style={{ width: '100%', maxWidth: 270, borderRadius: 10, background: '#000', aspectRatio: '9 / 16' }} />
      ) : null}
    </div>
  )
}
