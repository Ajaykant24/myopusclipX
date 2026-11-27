// "Post": repurpose a meme image into a finished 4:5 post (1080x1350).
//
// Upload a meme -> the server reads its text and finds the picture (Gemini), crops the picture out
// and polishes it (enhance only, never redrawn: backend/posts_router.js) and writes alternative
// wordings of the text. Here the clipper picks or edits the text on screen, and the post is laid out
// top to bottom as logo -> text -> picture, with the account-name watermark over the picture, on the
// saved background. Download renders the same layout on the server (postLayout.js is shared by the
// preview and the download).

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  api, resolveUrl, scopedKey, loadDefaultBg, loadDefaultWatermark, saveDefaultWatermark,
  loadDefaultLogo, refreshDefaultLogoFromServer, SETTINGS_SYNCED_EVENT,
} from './lib/client'
import { blurLayerStyle } from './blurBackground'
import { DEFAULT_OVERLAY_FONT, normalizeFontKey, useOverlayFontReady } from './overlayFonts'
import { POST_W, POST_H, DEFAULT_POST_FONT_SIZE, layoutPost, drawPostOverlay, postTextColor } from './postLayout'

const BG_OPTIONS = [
  { id: 'blur', label: 'Blur' },
  { id: 'black', label: 'Black' },
  { id: 'white', label: 'White' },
  { id: 'custom', label: 'Colour' },
]
const DEFAULT_FONT_SIZE = DEFAULT_POST_FONT_SIZE

// The account's text-on-screen font for Reels (Create page, long-press to save), used here too.
function defaultFontKey() {
  try { return normalizeFontKey(localStorage.getItem(scopedKey('rc_default_font'))) } catch { return DEFAULT_OVERLAY_FONT }
}

function loadImage(src) {
  return new Promise(resolve => {
    if (!src) { resolve(null); return }
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

const errorText = error => error?.response?.data?.detail || error?.message || 'Something went wrong'
const pct = (value, total) => `${(value / total) * 100}%`

export default function PostsPage() {
  const fontKey = useMemo(defaultFontKey, [])
  const fontReady = useOverlayFontReady(fontKey)
  const fileInputRef = useRef(null)

  const [file, setFile] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [post, setPost] = useState(null)
  const [recent, setRecent] = useState([])

  // Edits, seeded from the saved defaults (Profile / Create page).
  const savedBg = loadDefaultBg()
  const [text, setText] = useState('')
  // The list of text options starts closed (the chosen text shows); a button opens it.
  const [optionsOpen, setOptionsOpen] = useState(false)
  // The Instagram caption for the post (written from the post-only caption prompt), editable.
  const [caption, setCaption] = useState('')
  const [captionMsg, setCaptionMsg] = useState('')
  const [captionBusy, setCaptionBusy] = useState(false)
  const [captionError, setCaptionError] = useState('')
  const captionRef = useRef(null)
  const [fontSize, setFontSize] = useState(DEFAULT_FONT_SIZE)
  const [bgType, setBgType] = useState(savedBg?.type || 'blur')
  const [bgColor, setBgColor] = useState(savedBg?.color || '#111827')
  const [blurStrength, setBlurStrength] = useState(Math.round((savedBg?.blurOpacity ?? 0.5) * 100))
  const [logoOn, setLogoOn] = useState(true)
  const [logoSrc, setLogoSrc] = useState(loadDefaultLogo)
  const [logoImg, setLogoImg] = useState(null)
  const [watermark, setWatermark] = useState(() => loadDefaultWatermark().text)
  const [watermarkMsg, setWatermarkMsg] = useState('')
  const [trimTop, setTrimTop] = useState(0)
  const [trimBottom, setTrimBottom] = useState(0)
  const [downloading, setDownloading] = useState(false)

  // The account's logo arrives from the server after the page opens on a fresh device.
  useEffect(() => {
    const reread = () => setLogoSrc(loadDefaultLogo())
    window.addEventListener(SETTINGS_SYNCED_EVENT, reread)
    refreshDefaultLogoFromServer().then(reread)
    return () => window.removeEventListener(SETTINGS_SYNCED_EVENT, reread)
  }, [])
  useEffect(() => {
    let cancelled = false
    loadImage(logoSrc).then(img => { if (!cancelled) setLogoImg(img) })
    return () => { cancelled = true }
  }, [logoSrc])

  const loadRecent = () => api.get('/api/posts').then(({ data }) => setRecent(data?.posts || [])).catch(() => {})
  useEffect(() => { loadRecent() }, [])

  const openPost = item => {
    const edits = item.edits || {}
    setPost(item)
    setOptionsOpen(false)
    setText(edits.text ?? item.options?.[0] ?? item.original_text ?? '')
    setFontSize(edits.fontSize ?? DEFAULT_FONT_SIZE)
    if (edits.bgType) setBgType(edits.bgType)
    if (edits.bgColor) setBgColor(edits.bgColor)
    if (edits.blurStrength != null) setBlurStrength(edits.blurStrength)
    setLogoOn(edits.logoOn ?? true)
    if (edits.watermark != null) setWatermark(edits.watermark)
    setTrimTop(edits.trimTop ?? 0)
    setTrimBottom(edits.trimBottom ?? 0)
    setCaption(edits.caption || item.caption || '')
    setCaptionError('')
    setError('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const generate = async () => {
    if (!file || working) return
    setWorking(true)
    setError('')
    try {
      const form = new FormData()
      form.append('image', file)
      const { data } = await api.post('/api/posts', form, { timeout: 180000 })
      openPost(data)
      setFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      loadRecent()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setWorking(false)
    }
  }

  const deletePost = async item => {
    try {
      await api.delete(`/api/posts/${item.post_id}`)
      if (post?.post_id === item.post_id) setPost(null)
      loadRecent()
    } catch (err) {
      setError(errorText(err))
    }
  }

  const textColor = postTextColor(bgType, bgColor)
  const layout = useMemo(() => (post ? layoutPost({
    text,
    fontSize,
    fontKey,
    logoImg: logoOn ? logoImg : null,
    picture: post.picture,
    trim: { top: trimTop, bottom: trimBottom },
  }) : null), [post, text, fontSize, fontKey, logoOn, logoImg, trimTop, trimBottom, fontReady]) // eslint-disable-line react-hooks/exhaustive-deps

  // The overlay PNG the preview shows and the download uses, redrawn shortly after each change.
  const [overlay, setOverlay] = useState('')
  const buildOverlay = () => drawPostOverlay({ layout, textColor, logoImg: logoOn ? logoImg : null, watermarkText: watermark })
  useEffect(() => {
    if (!layout || !fontReady) return undefined
    const timer = setTimeout(() => setOverlay(buildOverlay()), 80)
    return () => clearTimeout(timer)
  }, [layout, textColor, watermark, logoOn, logoImg, fontReady]) // eslint-disable-line react-hooks/exhaustive-deps

  // The preview's width in screen pixels, for the blur strength (blurLayerStyle works in stage px).
  const stageRef = useRef(null)
  const [stageW, setStageW] = useState(360)
  useEffect(() => {
    const element = stageRef.current
    if (!element) return undefined
    const observer = new ResizeObserver(([entry]) => setStageW(Math.round(entry.contentRect.width) || 360))
    observer.observe(element)
    return () => observer.disconnect()
  }, [post])

  const download = async () => {
    if (!post || !layout || downloading) return
    setDownloading(true)
    setError('')
    try {
      const edits = { text, fontSize, bgType, bgColor, blurStrength, logoOn, watermark, trimTop, trimBottom, caption }
      const { data } = await api.post(`/api/posts/${post.post_id}/render`, {
        overlay_image: buildOverlay(),
        bg_type: bgType,
        bg_custom_color: bgColor,
        blur_strength: blurStrength,
        picture_box: layout.picture,
        trim: { top: trimTop, bottom: trimBottom },
        edits,
      }, { timeout: 120000 })
      // The server sends it as a download (Content-Disposition), so a plain link saves the file.
      const link = document.createElement('a')
      link.href = resolveUrl(data.url)
      link.download = data.filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setPost(current => (current ? { ...current, edits, render_url: data.url } : current))
      loadRecent()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setDownloading(false)
    }
  }

  // Writes (or rewrites) the caption on the server, e.g. when it came back empty at generation.
  const writeCaption = async () => {
    if (!post || captionBusy) return
    setCaptionBusy(true)
    setCaptionError('')
    try {
      const { data } = await api.post(`/api/posts/${post.post_id}/caption`, {}, { timeout: 120000 })
      setCaption(data.caption || '')
      setPost(current => (current ? { ...current, caption: data.caption } : current))
      loadRecent()
    } catch (err) {
      setCaptionError(errorText(err))
    } finally {
      setCaptionBusy(false)
    }
  }

  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(caption)
      setCaptionMsg('Caption copied')
    } catch {
      // Clipboard blocked: select the text so a long-press / Ctrl+C copies it.
      captionRef.current?.focus()
      captionRef.current?.select()
      setCaptionMsg('Selected: copy it from the box')
    }
    setTimeout(() => setCaptionMsg(''), 2400)
  }

  const saveWatermark = () => {
    saveDefaultWatermark({ ...loadDefaultWatermark(), text: watermark.trim() })
    setWatermarkMsg('Saved as your account name')
    setTimeout(() => setWatermarkMsg(''), 2400)
  }

  const keep = Math.max(0.2, 1 - trimTop / 100 - trimBottom / 100)
  const pictureUrl = post ? resolveUrl(post.picture.url) : ''

  return (
    <div className="workspace-page mobile-page">
      <header className="workspace-hero mobile-page-hero">
        <div>
          <span className="eyebrow">Post</span>
          <h1>Repurpose a meme post</h1>
          <p>Upload a meme. The AI rewrites its text without losing the joke, the picture is cleaned up and sharpened (never redrawn), and your logo, account name and background are added.</p>
        </div>
      </header>

      <section className="profile-panel" style={{ display: 'grid', gap: 14 }}>
        <span className="eyebrow">New post</span>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={event => setFile(event.target.files?.[0] || null)}
          className="glass-input"
        />
        <button type="button" className="btn btn-accent" onClick={generate} disabled={!file || working}>
          <span className="material-symbols-outlined">{working ? 'hourglass_top' : 'auto_awesome'}</span>
          {working ? 'Reading the meme…' : 'Generate post'}
        </button>
        {error ? <div className="error-box">{error}</div> : null}
      </section>

      {post && layout ? (
        <section className="profile-panel" style={{ display: 'grid', gap: 18 }}>
          <span className="eyebrow">Your post</span>

          {/* PREVIEW: the background, the picture in its box, and the same overlay the download uses. */}
          <div
            ref={stageRef}
            data-testid="post-stage"
            style={{ position: 'relative', width: '100%', maxWidth: 420, aspectRatio: `${POST_W} / ${POST_H}`, margin: '0 auto', overflow: 'hidden', borderRadius: 12, background: bgType === 'white' ? '#ffffff' : bgType === 'custom' ? bgColor : '#0f1116' }}
          >
            {bgType === 'blur' ? (
              <>
                <img
                  src={pictureUrl}
                  alt=""
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none', ...blurLayerStyle(blurStrength, 0.84, stageW) }}
                />
                <div style={{ position: 'absolute', inset: 0, background: 'rgba(8, 13, 20, 0.22)' }} />
              </>
            ) : null}
            <div style={{ position: 'absolute', left: pct(layout.picture.x, POST_W), top: pct(layout.picture.y, POST_H), width: pct(layout.picture.w, POST_W), height: pct(layout.picture.h, POST_H), overflow: 'hidden' }}>
              <img
                src={pictureUrl}
                alt="Meme picture"
                style={{ position: 'absolute', left: 0, width: '100%', height: `${100 / keep}%`, top: `${(-(trimTop / 100) / keep) * 100}%`, maxWidth: 'none' }}
              />
            </div>
            {overlay ? <img src={overlay} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} /> : null}
          </div>

          <button type="button" className="btn btn-accent" onClick={download} disabled={downloading}>
            <span className="material-symbols-outlined">{downloading ? 'hourglass_top' : 'download'}</span>
            {downloading ? 'Making your post…' : 'Download post'}
          </button>
          {/* The caption, one tap away right under Download (the full box is further down). */}
          {caption.trim() ? (
            <button type="button" className="btn btn-glass" onClick={copyCaption}>
              <span className="material-symbols-outlined">content_copy</span>
              Copy caption
            </button>
          ) : (
            <button type="button" className="btn btn-glass" onClick={writeCaption} disabled={captionBusy}>
              <span className="material-symbols-outlined">{captionBusy ? 'hourglass_top' : 'auto_awesome'}</span>
              {captionBusy ? 'Writing caption…' : 'Write caption'}
            </button>
          )}
          {captionMsg ? <small style={{ color: 'var(--accent)', textAlign: 'center' }}>{captionMsg}</small> : null}

          {/* TEXT ON SCREEN: the chosen text first; the original and the other options open on a tap,
              so the page stays short. */}
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>Text on screen</strong>
            <textarea className="glass-input" rows={3} value={text} onChange={event => setText(event.target.value)} aria-label="Edit text on screen" />
            {(post.options || []).length > 1 || post.original_text ? (
              <button type="button" className="btn btn-glass btn-sm" onClick={() => setOptionsOpen(open => !open)} aria-expanded={optionsOpen}>
                <span className="material-symbols-outlined">{optionsOpen ? 'expand_less' : 'expand_more'}</span>
                {optionsOpen ? 'Hide options' : `Show all ${(post.options || []).length} options`}
              </button>
            ) : null}
            {optionsOpen ? (
              <div style={{ display: 'grid', gap: 6 }}>
                {post.original_text ? <small style={{ color: 'var(--text-muted)' }}>Original: “{post.original_text}”</small> : null}
                {(post.options || []).map(option => (
                  <button
                    key={option}
                    type="button"
                    className={`btn btn-glass btn-sm${option === text ? ' is-active' : ''}`}
                    onClick={() => { setText(option); setOptionsOpen(false) }}
                    style={{ justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal', height: 'auto', padding: '10px 12px', outline: option === text ? '2px solid var(--accent)' : 'none' }}
                  >
                    {option}
                  </button>
                ))}
              </div>
            ) : null}
            <label style={{ display: 'grid', gap: 4 }}>
              <span>Text size: {fontSize}</span>
              <input type="range" className="range" min="30" max="90" value={fontSize} onChange={event => setFontSize(parseInt(event.target.value, 10))} />
            </label>
          </div>

          {/* CAPTION: the Instagram caption for this post, to copy into the app. Always shown: a
              post whose caption came back empty (or that is older than captions) gets a Write button. */}
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>Caption</strong>
            <textarea ref={captionRef} className="glass-input" rows={6} value={caption} onChange={event => setCaption(event.target.value)} placeholder="No caption yet: tap Write caption" aria-label="Caption" />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-accent btn-sm" onClick={copyCaption} disabled={!caption.trim()}>
                <span className="material-symbols-outlined">content_copy</span>
                Copy caption
              </button>
              <button type="button" className="btn btn-glass btn-sm" onClick={writeCaption} disabled={captionBusy}>
                <span className="material-symbols-outlined">{captionBusy ? 'hourglass_top' : caption.trim() ? 'refresh' : 'auto_awesome'}</span>
                {captionBusy ? 'Writing…' : caption.trim() ? 'Rewrite' : 'Write caption'}
              </button>
            </div>
            {captionError ? <div className="error-box">{captionError}</div> : null}
          </div>

          {/* BACKGROUND */}
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>Background</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {BG_OPTIONS.map(option => (
                <button key={option.id} type="button" className="btn btn-glass btn-sm" onClick={() => setBgType(option.id)} style={{ outline: bgType === option.id ? '2px solid var(--accent)' : 'none' }}>
                  {option.label}
                </button>
              ))}
            </div>
            {bgType === 'blur' ? (
              <label style={{ display: 'grid', gap: 4 }}>
                <span>Blur strength: {blurStrength}%</span>
                <input type="range" className="range" min="0" max="100" value={blurStrength} onChange={event => setBlurStrength(parseInt(event.target.value, 10))} />
              </label>
            ) : null}
            {bgType === 'custom' ? <input type="color" value={bgColor} onChange={event => setBgColor(event.target.value)} aria-label="Background colour" /> : null}
          </div>

          {/* LOGO + WATERMARK */}
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>Logo and account name</strong>
            {logoImg ? (
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={logoOn} onChange={event => setLogoOn(event.target.checked)} />
                Show my logo
              </label>
            ) : (
              <small style={{ color: 'var(--text-muted)' }}>No logo saved yet: add one in Profile and it appears here.</small>
            )}
            <input className="glass-input" value={watermark} onChange={event => setWatermark(event.target.value)} placeholder="@youraccount (watermark on the picture)" aria-label="Watermark" />
            <button type="button" className="btn btn-glass btn-sm" onClick={saveWatermark} disabled={!watermark.trim()}>Save as my account name</button>
            {watermarkMsg ? <small style={{ color: 'var(--accent)' }}>{watermarkMsg}</small> : null}
          </div>

          {/* TRIM: for text sitting on the picture itself, which can't be removed without redrawing it. */}
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>Trim the picture</strong>
            {post.text_inside_picture ? (
              <small style={{ color: 'var(--text-muted)' }}>This meme's old text is on the picture itself. Trim the top or bottom to cut it off.</small>
            ) : null}
            <label style={{ display: 'grid', gap: 4 }}>
              <span>Trim top: {trimTop}%</span>
              <input type="range" className="range" min="0" max="40" value={trimTop} onChange={event => setTrimTop(parseInt(event.target.value, 10))} />
            </label>
            <label style={{ display: 'grid', gap: 4 }}>
              <span>Trim bottom: {trimBottom}%</span>
              <input type="range" className="range" min="0" max="40" value={trimBottom} onChange={event => setTrimBottom(parseInt(event.target.value, 10))} />
            </label>
          </div>
        </section>
      ) : null}

      {recent.length ? (
        <section className="profile-panel" style={{ display: 'grid', gap: 12 }}>
          <span className="eyebrow">Recent posts</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 10 }}>
            {recent.map(item => (
              <div key={item.post_id} data-post-id={item.post_id} style={{ display: 'grid', gap: 6 }}>
                <button type="button" onClick={() => openPost(item)} style={{ padding: 0, border: 0, background: 'none', cursor: 'pointer' }} aria-label="Open post">
                  <img src={resolveUrl(item.render_url || item.picture.url)} alt="" style={{ width: '100%', aspectRatio: '4 / 5', objectFit: 'cover', borderRadius: 8, outline: post?.post_id === item.post_id ? '2px solid var(--accent)' : 'none' }} />
                </button>
                <button type="button" className="btn btn-glass btn-sm" onClick={() => deletePost(item)}>Delete</button>
              </div>
            ))}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>Posts are kept for 7 days.</small>
        </section>
      ) : null}
    </div>
  )
}
