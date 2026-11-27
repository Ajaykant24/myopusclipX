// Profile → "Format defaults" (Round 168): how a NEW clip of each format starts. One tab per format; every control saves as soon as it is
// used (the account's server copy gets it too) and only changes clips made afterwards. Pure rules live in formatDefaults.js.
import { useEffect, useMemo, useState } from 'react'
import CaptionPicker from './CaptionPicker'
import { CAPTION_TEMPLATES, captionTemplateById, normalizeCaptionKit } from './captionKit'
import { FORMAT_CARDS, TEXT_FONTS, TEXT_STYLES, TEXT_ALIGNS, BG_TYPES, CANVAS_CHOICES, TWITCH_LAYOUTS } from './formatDefaults'
import { OVERLAY_FONTS } from './overlayFonts'
import { loadFormatLook, saveFormatDefault, resetFormatDefault, SETTINGS_SYNCED_EVENT } from './lib/client'

const SWATCHES = ['#ffffff', '#000000', '#ff5a3d', '#ffd60a', '#a0d83e', '#5ce1e6', '#2f80ed', '#ff3b30', '#ff9700']
const BG_SWATCHES = ['#0f1116', '#ffffff', '#111827', '#22252c', '#3b3f46', '#a0d83e', '#5ce1e6']
const LABELS = {
  style: { floating: 'Floating', plain: 'Plain', box: 'Box' },
  align: { left: 'Left', center: 'Centre', right: 'Right' },
  bg: { blur: 'Blur', black: 'Black', white: 'White', custom: 'Colour' },
  layout: { auto: 'Automatic', stack: 'Stack', side: 'Side by side', circle: 'Circle', rounded: 'Rounded box' },
}
const chip = on => ({
  background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: on ? 700 : 500, cursor: 'pointer', padding: '6px 14px', borderRadius: 8,
  border: on ? '2px solid var(--accent)' : '1px solid var(--border)',
})
const swatch = (value, on) => ({
  width: 28, height: 28, borderRadius: '50%', background: value, cursor: 'pointer', padding: 0, flexShrink: 0,
  border: on ? '3px solid var(--accent)' : '1px solid var(--border)', boxShadow: 'inset 0 0 0 1px rgb(var(--fg-rgb) / 0.08)',
})
const row = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }
const label = { margin: '14px 0 6px', fontSize: 13, fontWeight: 700 }

// An approximate sample of the text on screen with this look (the editor draws the real thing).
function Sample({ text, bgType, bgColor }) {
  const font = OVERLAY_FONTS[text.font] || OVERLAY_FONTS.sfpro
  const dark = bgType === 'white' ? false : true
  const stage = bgType === 'white' ? '#ffffff' : bgType === 'custom' ? bgColor : bgType === 'blur' ? '#3a2a24' : '#0f1116'
  const box = text.style === 'box'
  const ink = box ? (text.color === '#ffffff' ? '#000000' : text.color) : (bgType === 'white' && text.color === '#ffffff' ? '#000000' : text.color)
  return (
    <div aria-label="Sample" style={{ background: stage, borderRadius: 12, padding: '16px 14px', textAlign: text.align, border: '1px solid var(--border)', minHeight: 64 }}>
      <span style={{
        display: 'inline-block', fontFamily: font.family, fontWeight: text.style === 'floating' ? 900 : font.weight, fontSize: Math.round(text.size * 1.25), lineHeight: 1.2,
        color: ink, background: box ? (dark ? '#ffffff' : '#000000') : 'transparent', padding: box ? '2px 8px' : 0, borderRadius: box ? 6 : 0,
        textShadow: text.style === 'floating' ? '0 2px 4px rgba(0,0,0,0.6)' : 'none',
      }}>Wild clutch</span>
    </div>
  )
}

export default function FormatDefaults({ onFlash }) {
  const [formatId, setFormatId] = useState('meme')
  const [version, setVersion] = useState(0)             // bumped after a save or a sync, so the look is re-read
  const [pickKit, setPickKit] = useState(false)
  const card = FORMAT_CARDS.find(item => item.id === formatId)
  // Read for the format being shown, in the same render (never a stale look of the previous tab)
  const look = useMemo(() => loadFormatLook(formatId), [formatId, version])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setPickKit(false) }, [formatId])
  useEffect(() => {
    const refresh = () => setVersion(v => v + 1)
    window.addEventListener(SETTINGS_SYNCED_EVENT, refresh)
    return () => window.removeEventListener(SETTINGS_SYNCED_EVENT, refresh)
  }, [])

  const save = async (patch, message) => {
    const result = await saveFormatDefault(formatId, patch)
    setVersion(v => v + 1)
    onFlash?.(result?.ok === false ? (result.error || "Couldn't save. Try again.") : message || `${card.name} default saved`)
  }
  const reset = async () => {
    await resetFormatDefault(formatId)
    setVersion(v => v + 1)
    onFlash?.(`${card.name} is back to its starting look`)
  }
  const text = look.text
  const kit = look.subtitles ? normalizeCaptionKit(look.subtitles) : null
  const kitName = kit ? captionTemplateById(kit.template).name : 'Karaoke Pop (the standard style)'
  const [size, setSize] = useState(text.size)
  useEffect(() => { setSize(text.size) }, [text.size, formatId])
  const [zoom, setZoom] = useState(look.zoom)
  useEffect(() => { setZoom(look.zoom) }, [look.zoom, formatId])

  return (
    <div data-testid="format-defaults">
      <div role="tablist" aria-label="Format" style={{ ...row, marginBottom: 14 }}>
        {FORMAT_CARDS.map(item => (
          <button key={item.id} type="button" role="tab" aria-selected={item.id === formatId} onClick={() => setFormatId(item.id)} style={chip(item.id === formatId)}>{item.name}</button>
        ))}
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>
        How a new {card.name} clip starts, for Reclipper and Clipper (Long-to-Short) alike. Each change saves at once and only affects clips you make afterwards; what you pick for one upload still wins.
      </p>

      <Sample text={text} bgType={look.bg?.type || 'black'} bgColor={look.bg?.color || '#111827'} />

      <h4 style={label}>Text on screen</h4>
      <div style={row} aria-label="Font">
        {TEXT_FONTS.map(key => (
          <button key={key} type="button" aria-pressed={text.font === key} onClick={() => save({ text: { font: key } })} style={{ ...chip(text.font === key), fontFamily: OVERLAY_FONTS[key].family }}>{OVERLAY_FONTS[key].label}</button>
        ))}
      </div>
      <div style={row}>
        {TEXT_STYLES.map(id => <button key={id} type="button" aria-pressed={text.style === id} onClick={() => save({ text: { style: id } })} style={chip(text.style === id)}>{LABELS.style[id]}</button>)}
        {TEXT_ALIGNS.map(id => <button key={id} type="button" aria-pressed={text.align === id} onClick={() => save({ text: { align: id } })} style={chip(text.align === id)}>{LABELS.align[id]}</button>)}
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, maxWidth: 420, marginBottom: 10 }}>
        Size {size}px
        <input type="range" className="range" min="10" max="30" value={size} aria-label="Text size" style={{ flex: 1 }}
          onChange={event => setSize(Number(event.target.value))}
          onPointerUp={event => save({ text: { size: Number(event.currentTarget.value) } })}
          onKeyUp={event => save({ text: { size: Number(event.currentTarget.value) } })} />
      </label>
      <div style={row} aria-label="Text colour">
        {SWATCHES.map(value => <button key={value} type="button" title={value} aria-label={`Text colour ${value}`} aria-pressed={text.color === value} onClick={() => save({ text: { color: value } })} style={swatch(value, text.color === value)} />)}
        <input type="color" aria-label="Custom text colour" value={text.color} onChange={event => save({ text: { color: event.target.value } })} style={{ width: 36, height: 28, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'none', cursor: 'pointer' }} />
      </div>

      <h4 style={label}>Subtitles</h4>
      <div style={row}>
        <span style={{ fontSize: 13 }}>{kitName}</span>
        <button type="button" className="btn btn-glass btn-sm" onClick={() => setPickKit(open => !open)}>{pickKit ? 'Close' : 'Choose style'}</button>
        {look.saved.subtitles ? <button type="button" className="btn btn-glass btn-sm" onClick={() => save({ subtitles: null }, `${card.name} subtitles are back to the standard style`)}>Use the standard style</button> : null}
      </div>
      {pickKit ? <CaptionPicker kit={kit || { template: CAPTION_TEMPLATES[0]?.id }} onChange={next => save({ subtitles: { template: next.template, ...(next.mode ? { mode: next.mode } : {}), overrides: next.overrides } }, `${card.name} subtitle style saved`)} hideSaveDefault /> : null}

      {card.bg ? (
        <>
          <h4 style={label}>Background</h4>
          <div style={row}>
            {BG_TYPES.map(id => <button key={id} type="button" aria-pressed={look.bg.type === id} onClick={() => save({ bg: { type: id } })} style={chip(look.bg.type === id)}>{LABELS.bg[id]}</button>)}
          </div>
          {look.bg.type === 'custom' ? (
            <div style={row}>
              {BG_SWATCHES.map(value => <button key={value} type="button" aria-label={`Background ${value}`} onClick={() => save({ bg: { type: 'custom', color: value } })} style={swatch(value, look.bg.color === value)} />)}
              <input type="color" aria-label="Custom background colour" value={look.bg.color} onChange={event => save({ bg: { type: 'custom', color: event.target.value } })} style={{ width: 36, height: 28, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'none', cursor: 'pointer' }} />
            </div>
          ) : null}
        </>
      ) : null}

      {card.canvas || card.layout || card.zoom ? <h4 style={label}>Layout</h4> : null}
      {card.canvas ? (
        <div style={row} aria-label="Output size">
          {CANVAS_CHOICES.map(id => <button key={id} type="button" aria-pressed={look.canvas === id} onClick={() => save({ canvas: id })} style={chip(look.canvas === id)}>{id}</button>)}
        </div>
      ) : null}
      {card.layout ? (
        <div style={row} aria-label="Twitch layout">
          {['auto', ...TWITCH_LAYOUTS].map(id => <button key={id} type="button" aria-pressed={(look.saved.layout || 'auto') === id} onClick={() => save({ layout: id === 'auto' ? null : id })} style={chip((look.saved.layout || 'auto') === id)}>{LABELS.layout[id]}</button>)}
        </div>
      ) : null}
      {card.zoom ? (
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, maxWidth: 420, marginBottom: 10 }}>
          Zoom {Number(zoom).toFixed(card.zoom.step < 0.1 ? 2 : 1)}x
          <input type="range" className="range" min={card.zoom.min} max={card.zoom.max} step={card.zoom.step} value={zoom} aria-label="Zoom" style={{ flex: 1 }}
            onChange={event => setZoom(Number(event.target.value))}
            onPointerUp={event => save({ zoom: Number(event.currentTarget.value) })}
            onKeyUp={event => save({ zoom: Number(event.currentTarget.value) })} />
        </label>
      ) : null}

      <button type="button" className="btn btn-glass btn-sm" onClick={reset} style={{ marginTop: 6 }}>Reset {card.name} to its starting look</button>
    </div>
  )
}
