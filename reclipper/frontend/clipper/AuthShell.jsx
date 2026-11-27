// Shared layout of the sign in / register screens: brand art on the left (desktop), the form on the right.
import '@fontsource-variable/bricolage-grotesque/index.css'
import './mc.css'
import { Link } from 'react-router-dom'
import BrandMark from './BrandMark'
import ThemeToggle from '../ThemeToggle'
import Icon from './icons'
import SampleClipCard from './SampleClipCard'
import { LANDING_CLIPS } from './landingClips'
import { peekHandoff } from './clipperStore'
import { parseSourceLink, PLATFORMS } from './linkParse'
import { formatBytes } from './timeUtil'

function Waiting() {
  const { file, link } = peekHandoff()
  if (!file && !link) return null
  const parsed = link ? parseSourceLink(link) : null
  return (
    <div className="mc-auth-ready" role="status">
      <span className="mc-auth-ready-ico"><Icon name={file ? 'film' : 'link'} size={18} /></span>
      <span>
        <b>{file ? file.name : (parsed?.ok ? `${PLATFORMS[parsed.platform].label} link ready` : 'Link ready')}</b>
        <small>{file ? `${formatBytes(file.size)} · ` : ''}Sign in and Clipper opens with it ready to go.</small>
      </span>
    </div>
  )
}

export default function AuthShell({ title, lede, children, footer }) {
  return (
    <div className="mc-root mc-auth">
      <div className="mc-bg" /><div className="mc-grain" />
      <aside className="mc-auth-art" aria-hidden="true">
        <Link to="/" className="mc-nav-brand"><BrandMark /><span>Meme Clipper</span></Link>
        <h2>Your next clip is already in that video.</h2>
        <div className="mc-auth-cards">
          <SampleClipCard clip={LANDING_CLIPS[1]} id="a1" className="mc-auth-card-a" />
          <SampleClipCard clip={LANDING_CLIPS[0]} id="a2" className="mc-auth-card-b" />
        </div>
      </aside>
      <main className="mc-auth-main">
        <span className="mc-auth-theme"><ThemeToggle variant="icon" /></span>
        <Link to="/" className="mc-nav-brand mc-auth-brand-m"><BrandMark size={32} /><span>Meme Clipper</span></Link>
        <section className="mc-auth-form">
          <span className="mc-eyebrow">{lede}</span>
          <h1>{title}</h1>
          <Waiting />
          {children}
          {footer}
        </section>
      </main>
    </div>
  )
}
