// Chips and format cards for the Clipper settings.
import { Suspense, lazy, useState } from 'react'
import Icon from '../icons'
import SampleClipCard from '../SampleClipCard'
import { LANDING_CLIPS } from '../landingClips'
import { LENGTHS, MOODS, OUTPUT_CANVASES, OUTPUT_FORMATS, VIDEO_TYPES } from '../clipperStore'

// Loaded only on this page: it brings Reclipper's card drawing with it.
const FormatExample = lazy(() => import('./FormatExample'))
const TYPE_ICONS = { Podcast: 'mic', 'Stream / gaming': 'gamepad', Vlog: 'camera', Interview: 'user', Music: 'music', 'Commercial / ad': 'tag', Tutorial: 'book', Sports: 'trophy', 'Movie / TV': 'tv', Other: 'dots' }
const FORMAT_CLIP = { meme: LANDING_CLIPS[3], blur: LANDING_CLIPS[1], twitch: LANDING_CLIPS[0], speaker: { ...LANDING_CLIPS[1], layout: 'speaker', title: 'Speaker follow', note: 'The picture follows the speaker' }, split2: { ...LANDING_CLIPS[1], layout: 'split2', title: 'Podcast split', note: 'Two people, one panel each' }, auto: { ...LANDING_CLIPS[1], layout: 'speaker', title: 'Auto framing', note: 'One person follows, two people split' } }

export function Group({ step, title, hint, optional, children }) {
  return (
    <section className="mc-group">
      <header>
        <span className="mc-group-n">{step}</span>
        <div><h3>{title}{optional ? <em>optional</em> : null}</h3>{hint ? <p>{hint}</p> : null}</div>
      </header>
      {children}
    </section>
  )
}

export function VideoTypeChips({ value, custom, onChange, onCustom }) {
  return (
    <>
      <div className="mc-chips">
        {VIDEO_TYPES.map(type => (
          <button key={type} type="button" className="mc-chip" aria-pressed={value === type} onClick={() => onChange(value === type ? '' : type)}>
            <Icon name={TYPE_ICONS[type] || 'dots'} size={16} />{type}
          </button>
        ))}
      </div>
      {value === 'Other' ? <input className="mc-field mc-mt" value={custom} onChange={e => onCustom(e.target.value)} maxLength={60} placeholder="What kind of video is it?" aria-label="Custom video type" /> : null}
    </>
  )
}

export function MoodChips({ value, onToggle }) {
  return (
    <div className="mc-chips">
      {MOODS.map(mood => <button key={mood} type="button" className="mc-chip" aria-pressed={value.includes(mood)} onClick={() => onToggle(mood)}>{mood}</button>)}
    </div>
  )
}

export function LengthChips({ value, onChange }) {
  return (
    <div className="mc-lengths" role="radiogroup" aria-label="Clip length">
      {LENGTHS.map(length => (
        <button key={length.id} type="button" role="radio" aria-checked={value === length.id} className={`mc-length${value === length.id ? ' is-on' : ''}`} onClick={() => onChange(length.id)}>
          <b>{length.label}</b><small>{length.hint}</small>
        </button>
      ))}
    </div>
  )
}

function FormatArt({ format }) {
  const [real, setReal] = useState(false)
  const sample = <SampleClipCard clip={FORMAT_CLIP[format.id]} id={`pick-${format.id}`} label="" />
  return (
    <span className={`mc-fmt-art${real ? ' is-real' : ''}`}>
      <Suspense fallback={sample}><FormatExample formatId={format.id} fallback={sample} onFound={setReal} /></Suspense>
      <i className="mc-fmt-tag">{real ? 'Your clip' : 'Sample'}</i>
    </span>
  )
}

// The output size: 9:16 (Reels), 4:5, 3:4, 1:1, 16:9.
export function CanvasChips({ value, onChange }) {
  return (
    <div className="mc-lengths" role="radiogroup" aria-label="Output size" style={{ marginTop: 12 }}>
      {OUTPUT_CANVASES.map(item => (
        <button key={item.id} type="button" role="radio" aria-checked={value === item.id} className={`mc-length${value === item.id ? ' is-on' : ''}`} onClick={() => onChange(item.id)}>
          <b>{item.label}</b><small>{item.hint}</small>
        </button>
      ))}
    </div>
  )
}

// R160: how the streamer's camera and the gameplay sit together in a Twitch clip. '' lets the output size decide (side by side on a wide frame, else stacked).
const TWITCH_LAYOUT_CHOICES = [
  { id: '', label: 'Automatic', hint: 'Fits the output size' },
  { id: 'stack', label: 'Stack', hint: 'Camera on top' },
  { id: 'side', label: 'Side by side', hint: 'Camera on the left' },
  { id: 'circle', label: 'Circle', hint: 'Camera in a circle' },
  { id: 'rounded', label: 'Rounded box', hint: 'Camera in a box' },
]
export function TwitchLayoutChips({ value, onChange }) {
  return (
    <div className="mc-lengths" role="radiogroup" aria-label="Twitch layout" style={{ marginTop: 12 }}>
      {TWITCH_LAYOUT_CHOICES.map(item => (
        <button key={item.id || 'auto'} type="button" role="radio" aria-checked={value === item.id} className={`mc-length${value === item.id ? ' is-on' : ''}`} onClick={() => onChange(item.id)}>
          <b>{item.label}</b><small>{item.hint}</small>
        </button>
      ))}
    </div>
  )
}

export function FormatCards({ value, onChange }) {
  return (
    <>
      <div className="mc-formats-pick" role="radiogroup" aria-label="Output format">
        {OUTPUT_FORMATS.map(format => (
          <button key={format.id} type="button" role="radio" aria-checked={value === format.id} className={`mc-fmt${value === format.id ? ' is-on' : ''}`} onClick={() => onChange(format.id)}>
            <FormatArt format={format} />
            <b>{format.label}</b><small>{format.hint}</small>
            {value === format.id ? <span className="mc-fmt-check"><Icon name="check" size={14} strokeWidth={3} /></span> : null}
          </button>
        ))}
      </div>
      <p className="mc-soon"><span className="mc-badge">Soon</span>Carousel posts · Meme posts · more formats</p>
    </>
  )
}
