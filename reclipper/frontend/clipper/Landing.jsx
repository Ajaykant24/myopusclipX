// Meme Clipper landing page. Public route "/". Everything on it is either a real feature or a labelled SAMPLE.
import '@fontsource-variable/bricolage-grotesque/index.css'
import './mc.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Icon from './icons'
import BrandMark from './BrandMark'
import ThemeToggle from '../ThemeToggle'
import SampleClipCard from './SampleClipCard'
import { LANDING_CLIPS } from './landingClips'
import { parseSourceLink, PLATFORMS } from './linkParse'
import { MAX_UPLOAD_BYTES, formatBytes, formatTime, planSplits } from './timeUtil'
import { setHandoff } from './clipperStore'

const CAPTION_PREVIEWS = ['08-karaoke-pop', '12-neon-glow', '17-beast-bounce', '05-vibrant-yellow-box', '16-jumping-box', '29-fire-glow', '10-one-word', '22-retro-3d', '28-chat-bubble', '31-vhs-glitch', '21-gradient-pop', '01-modern-box', '26-marker-highlight', '13-word-reveal']

// Fades sections in once, only when scrolled to. Without IntersectionObserver everything is simply visible.
function useReveal(rootRef) {
  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    const nodes = [...root.querySelectorAll('.mc-reveal')]
    if (!('IntersectionObserver' in window)) { nodes.forEach(node => node.classList.add('is-in')); return undefined }
    const io = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('is-in'); io.unobserve(entry.target) }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
    nodes.forEach(node => io.observe(node))
    return () => io.disconnect()
  }, [rootRef])
}

// The paste-a-link / drop-a-video bar. Sends the visitor to sign up with their source remembered.
function SourceBar({ id = 'hero' }) {
  const navigate = useNavigate()
  const fileRef = useRef(null)
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [picked, setPicked] = useState(null)
  const [dragging, setDragging] = useState(false)

  const go = ({ file = null, url = '' }) => {
    setHandoff({ file, link: url })
    navigate('/signup', { state: { from: '/clipper' } })
  }
  const submit = event => {
    event.preventDefault()
    if (picked) { go({ file: picked }); return }
    const parsed = parseSourceLink(link)
    if (!link.trim()) { setError('Paste a video link, or choose a file.'); return }
    if (!parsed.ok) { setError(parsed.reason); return }
    go({ url: parsed.normalized })
  }
  const takeFile = file => {
    if (!file) return
    if (!/^video\//.test(file.type) && !/\.(mp4|mov|webm|mkv)$/i.test(file.name)) { setError('Choose a video file (mp4, mov, webm or mkv).'); return }
    if (file.size > MAX_UPLOAD_BYTES) { setError(`That file is ${formatBytes(file.size)}. The limit is 2 GB.`); return }
    setError(''); setPicked(file)
  }

  return (
    <form className={`mc-source${dragging ? ' is-drag' : ''}`} onSubmit={submit} noValidate
      onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); takeFile(e.dataTransfer.files?.[0]) }}>
      <div className="mc-source-row">
        <label className="mc-source-input" htmlFor={`mc-link-${id}`}>
          <Icon name="link" size={20} />
          {picked ? (
            <span className="mc-source-file"><b>{picked.name}</b> · {formatBytes(picked.size)}<button type="button" onClick={() => setPicked(null)} aria-label="Remove file"><Icon name="x" size={14} /></button></span>
          ) : (
            <input id={`mc-link-${id}`} value={link} onChange={e => { setLink(e.target.value); setError('') }} inputMode="url" autoComplete="off" spellCheck="false"
              placeholder="Paste a video link" aria-label="Video link" />
          )}
        </label>
        <button type="button" className="mc-btn mc-btn--ghost mc-source-up" onClick={() => fileRef.current?.click()}><Icon name="upload" size={18} />Upload</button>
        <button type="submit" className="mc-btn mc-source-go">Get clips <Icon name="arrowRight" size={18} /></button>
        <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv" hidden onChange={e => takeFile(e.target.files?.[0])} />
      </div>
      {error ? <p className="mc-source-error" role="alert">{error}</p> : null}
      <p className="mc-source-fine">
        {Object.values(PLATFORMS).map(p => <span key={p.label}><i style={{ background: p.hue }} />{p.label}</span>)}
        <span className="mc-source-limits">Uploads up to 2 GB · 1 hour processed per project</span>
      </p>
    </form>
  )
}

function Nav() {
  return (
    <header className="mc-nav">
      <Link to="/" className="mc-nav-brand" aria-label="Meme Clipper home"><BrandMark /><span>Meme Clipper</span></Link>
      <nav className="mc-nav-links" aria-label="Sections">
        <a href="#tools">Tools</a><a href="#formats">Formats</a><a href="#how">How it works</a><a href="#faq">FAQ</a><Link to="/pricing">Plans</Link>
      </nav>
      <div className="mc-nav-cta">
        <ThemeToggle variant="icon" />
        <Link to="/signin" className="mc-btn mc-btn--ghost mc-btn--sm">Sign in</Link>
        <Link to="/signup" className="mc-btn mc-btn--sm">Get started</Link>
      </div>
    </header>
  )
}

function Wall() {
  const cols = useMemo(() => {
    const c = LANDING_CLIPS
    return [[c[0], c[1], c[3]], [c[2], c[4], c[5]], [c[1], c[5], c[0]]]
  }, [])
  return (
    <div className="mc-wall" aria-hidden="true">
      {cols.map((col, i) => (
        <div key={i} className={`mc-wall-col mc-wall-col--${i}`}>
          <div className="mc-wall-track">
            {[...col, ...col].map((clip, k) => <SampleClipCard key={`${i}-${k}`} clip={clip} id={`w${i}${k}`} className="mc-wall-card" />)}
          </div>
        </div>
      ))}
    </div>
  )
}

function Hero() {
  return (
    <section className="mc-hero">
      <div className="mc-hero-copy">
        <span className="mc-badge mc-badge--ember"><Icon name="bolt" size={12} />Two tools · one workspace</span>
        <h1>
          Long video in.<br />
          <span className="mc-hl">Viral clips</span> out.
        </h1>
        <p className="mc-lede">
          Paste a stream, podcast or vlog. <b>Clipper</b> finds the moments, writes the hook and burns in the subtitles.
          <b> Reclipper</b> turns any single clip into a post-ready short.
        </p>
        <SourceBar />
        <p className="mc-hero-note"><Icon name="shield" size={15} />Your video stays yours. Examples on this page are drawn samples, not real accounts.</p>
      </div>
      <Wall />
    </section>
  )
}

function SourcesStrip() {
  const items = ['YouTube', 'Twitch', 'Kick', 'Google Drive', 'Dropbox', 'MP4 · MOV · WEBM · MKV', 'up to 2 GB', '1 hour per project']
  return (
    <div className="mc-strip" aria-label="Supported sources">
      <div className="mc-strip-track">{[...items, ...items].map((label, i) => <span key={i}><Icon name="bolt" size={14} />{label}</span>)}</div>
    </div>
  )
}

function Formats() {
  const cards = [
    { clip: LANDING_CLIPS[1], name: 'Blur + hook', best: 'Podcasts, interviews, talking heads', text: 'A big hook line above the video, which sits full width on a blurred copy of itself. The words that matter are coloured.' },
    { clip: LANDING_CLIPS[0], name: 'Twitch-style', best: 'Streams and gaming', text: 'The facecam on top, the gameplay below, subtitles over the seam. Built for the way streamers cut highlights.' },
    { clip: LANDING_CLIPS[3], name: 'Meme', best: 'Reactions, skits, short jokes', text: 'Your logo, a line of text on top and the video below. The classic Reclipper layout, still here.' },
  ]
  return (
    <section className="mc-section" id="formats">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">Output formats</span><h2>Pick the shape of your clips.</h2><p>Every clip gets the format you choose. More formats are coming, such as carousel and meme posts.</p></div>
      <div className="mc-formats">
        {cards.map((card, i) => (
          <article key={card.name} className="mc-format mc-reveal" style={{ '--d': `${i * 90}ms` }}>
            <div className="mc-format-phone"><SampleClipCard clip={card.clip} id={`f${i}`} /></div>
            <div className="mc-format-copy"><span className="mc-badge">Best for · {card.best}</span><h3>{card.name}</h3><p>{card.text}</p></div>
          </article>
        ))}
      </div>
    </section>
  )
}

// Interactive explainer: drag the video length, see how it is split into one-hour projects.
function SplitDemo() {
  const [minutes, setMinutes] = useState(150)
  const parts = planSplits(minutes * 60)
  return (
    <section className="mc-section mc-split" id="how">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">Long videos</span><h2>Two hours of stream.<br />Three projects. Zero scrubbing.</h2>
        <p>Only 1 hour of a video is processed per project. Longer videos are split into consecutive one-hour projects automatically, or you pick any 1-hour window yourself.</p></div>
      <div className="mc-panel mc-split-panel mc-reveal">
        <div className="mc-split-top"><span>Video length</span><strong>{formatTime(minutes * 60)}</strong></div>
        <input className="mc-range" type="range" min="10" max="300" step="5" value={minutes} onChange={e => setMinutes(Number(e.target.value))} aria-label="Video length in minutes" style={{ '--p': `${((minutes - 10) / 290) * 100}%` }} />
        <div className="mc-split-bar" aria-hidden="true">
          {parts.map((p, i) => <div key={i} className="mc-split-seg" style={{ flexGrow: p.end - p.start }}><b>Project {i + 1}</b><small>{formatTime(p.start)} – {formatTime(p.end)}</small></div>)}
        </div>
        <p className="mc-split-note"><Icon name="info" size={15} />{parts.length} project{parts.length === 1 ? '' : 's'}. Each one makes its own set of clips.</p>
      </div>
    </section>
  )
}

function TwoTools() {
  return (
    <section className="mc-section" id="tools">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">The platform</span><h2>One long video. One single clip. Both covered.</h2></div>
      <div className="mc-tools">
        <article className="mc-tool mc-tool--clipper mc-reveal">
          <span className="mc-badge mc-badge--ember">New · Tool 1</span>
          <h3>Clipper</h3><p className="mc-tool-sub">Long video → many short clips</p>
          <ul>
            <li><Icon name="check" size={16} />Paste YouTube, Twitch, Kick, Drive or Dropbox links, or upload up to 2 GB</li>
            <li><Icon name="check" size={16} />Choose the video type, mood, clip length and format</li>
            <li><Icon name="check" size={16} />Tell it in your own words what you want</li>
            <li><Icon name="check" size={16} />Review first, then generate. Edit or download each clip</li>
          </ul>
          <Link to="/signup" className="mc-btn">Start with Clipper <Icon name="arrowRight" size={18} /></Link>
        </article>
        <article className="mc-tool mc-tool--reclipper mc-reveal" style={{ '--d': '120ms' }}>
          <span className="mc-badge">Tool 2</span>
          <h3>Reclipper</h3><p className="mc-tool-sub">One video → a post-ready short</p>
          <ul>
            <li><Icon name="check" size={16} />Hooks and captions written for the clip</li>
            <li><Icon name="check" size={16} />Meme and Blur layouts, logo, bottom text, your colours</li>
            <li><Icon name="check" size={16} />40 subtitle styles with a live editor</li>
            <li><Icon name="check" size={16} />Meme image posts too</li>
          </ul>
          <Link to="/signup" className="mc-btn mc-btn--ghost">Open Reclipper <Icon name="arrowRight" size={18} /></Link>
        </article>
      </div>
    </section>
  )
}

function Captions() {
  return (
    <section className="mc-section mc-caps">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">Real subtitle styles</span><h2>40 ways to burn words into a clip.</h2><p>These are actual previews from the editor. Pick one, change the colours, and it is burned into the download.</p></div>
      <div className="mc-caps-row" aria-hidden="true">
        <div className="mc-caps-track">{[...CAPTION_PREVIEWS, ...CAPTION_PREVIEWS].map((name, i) => <img key={i} src={`/caption-previews/${name}.jpg`} alt="" loading="lazy" width="160" height="284" />)}</div>
      </div>
    </section>
  )
}

function Features() {
  const items = [
    ['wand', 'Hooks that fit the clip', 'Text for the top of the video, written from what actually happens in it.'],
    ['subtitles', 'Subtitles, 40 styles', 'Word by word, in the style you choose, with your key-word colour.'],
    ['layers', 'Edit variation', 'Low, Medium or High: small colour, sound and file changes so repeat uploads do not look identical.'],
    ['film', 'Meme, Blur and Twitch layouts', 'Pick a shape per project, then fine-tune any clip in the editor.'],
    ['tag', 'Tell it what you want', 'Video type, mood, a prompt, and the clip length you prefer.'],
    ['download', 'Download or edit', 'Every clip can be downloaded as it is, or opened in the editor first.'],
  ]
  return (
    <section className="mc-section">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">What you get</span><h2>Everything between the link and the post.</h2></div>
      <div className="mc-features">
        {items.map(([icon, title, text], i) => (
          <article key={title} className="mc-feature mc-reveal" style={{ '--d': `${(i % 3) * 80}ms` }}>
            <span className="mc-feature-ico"><Icon name={icon} size={22} /></span><h3>{title}</h3><p>{text}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Steps() {
  const steps = [
    ['01', 'Paste or upload', 'A link from YouTube, Twitch, Kick, Drive or Dropbox, or a file up to 2 GB. See the preview and pick the part you want, up to 1 hour.'],
    ['02', 'Say what you want', 'Choose the video type, the mood, how long clips should be and the output format. Add a note if you like.'],
    ['03', 'Review, then generate', 'Check everything on one screen. Nothing starts until you press Start, and you can close it any time.'],
    ['04', 'Edit or download', 'Your clips land in a project. Download them, or open any clip in the editor.'],
  ]
  return (
    <section className="mc-section">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">How it works</span><h2>Four steps. You stay in control.</h2></div>
      <ol className="mc-steps">
        {steps.map(([n, title, text], i) => <li key={n} className="mc-step mc-reveal" style={{ '--d': `${i * 80}ms` }}><span className="mc-step-n">{n}</span><h3>{title}</h3><p>{text}</p></li>)}
      </ol>
    </section>
  )
}

function Faq() {
  const items = [
    ['Which links work?', 'YouTube, Twitch (past broadcasts and clips), Kick, Google Drive and Dropbox. Drive and Dropbox files must be shared so anyone with the link can view. Live streams can be clipped once they have ended.'],
    ['How long can my video be?', 'You can upload up to 2 GB, or paste any long video. Only one hour is processed per project: pick any 1-hour window, or let a longer video split into consecutive one-hour projects.'],
    ['How many clips will I get?', 'It depends on the video. A packed hour usually has more good moments than a quiet one. If you set no length, clips are at least 7 seconds long. You can also ask for 7–30, 30–60 or 60–90 seconds.'],
    ['Will the clips go viral?', 'Nobody can promise that. Clipper looks for the moments with the most going on and packages them the way short-form feeds reward. What gets reach is still up to the video and the audience.'],
    ['Can I edit the clips?', 'Yes. Each clip opens in the editor: change the text, subtitles, colours and layout, then export.'],
    ['Does it work on a phone?', 'Yes for uploading, choosing options and downloading. The editor is roomier on a computer.'],
    ['What happened to Reclipper?', 'Nothing. It is Tool 2 inside Meme Clipper, with every feature it had before.'],
  ]
  return (
    <section className="mc-section mc-faq" id="faq">
      <div className="mc-head mc-reveal"><span className="mc-eyebrow">Straight answers</span><h2>Questions people ask first.</h2></div>
      <div className="mc-faq-list">
        {items.map(([q, a]) => <details key={q} className="mc-faq-item mc-reveal"><summary>{q}<Icon name="chevronDown" size={20} /></summary><p>{a}</p></details>)}
      </div>
    </section>
  )
}

export default function Landing() {
  const rootRef = useRef(null)
  useReveal(rootRef)
  useEffect(() => { document.documentElement.classList.add('mc-dark-page'); return () => document.documentElement.classList.remove('mc-dark-page') }, [])
  return (
    <div className="mc-root mc-landing" ref={rootRef}>
      <div className="mc-bg" /><div className="mc-grain" />
      <span className="mc-ghost" style={{ top: 90, right: -40, fontSize: 'clamp(160px, 30vw, 460px)' }}>CLIP</span>
      <Nav />
      <main>
        <Hero />
        <SourcesStrip />
        <TwoTools />
        <Formats />
        <SplitDemo />
        <Captions />
        <Features />
        <Steps />
        <Faq />
        <section className="mc-final">
          <div className="mc-final-card mc-reveal">
            <h2>Your next clip is already<br />somewhere in that video.</h2>
            <p>Paste it. We will help you find it.</p>
            <SourceBar id="final" />
          </div>
        </section>
      </main>
      <footer className="mc-footer">
        <div className="mc-footer-brand"><BrandMark size={30} /><span>Meme Clipper</span></div>
        <nav><Link to="/pricing">Plans</Link><Link to="/signin">Sign in</Link><Link to="/signup">Create account</Link></nav>
        <small>© {new Date().getFullYear()} Meme Clipper. Example clips on this page are drawn samples.</small>
      </footer>
    </div>
  )
}
