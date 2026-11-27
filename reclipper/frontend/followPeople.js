// R153: Meme / Reddit "follow people". The picture in the video box (shaped by the chosen ratio) is a crop of the source that moves
// with the speaker's face, instead of a fixed centre crop. Same maths as the Speaker format (speakerLayout.js / backend speaker_layout.js),
// with the crop's shape = the box's shape. The export gets the keyframes as `follow: { kf }`; the stage moves the <video> inside its box.
import { sanitizeSpeaker, speakerGeometry, trackKeyframes, xAt } from './speakerLayout.js'

// The track's shape is asked for in 0.05 steps, so a few tracks cover every box a clip is edited into.
export const followAspect = (boxW, boxH) => (boxW > 0 && boxH > 0 ? Math.min(3, Math.max(0.3, Math.round((boxW / boxH) * 20) / 20)) : null)

// The settings the stage and the export use (null when the track has nothing to follow).
export function followSettings(track, speed = 'normal') {
  const kf = trackKeyframes(track, speed)
  if (!(track?.found || track?.speaking?.mode === 'motion') || kf.length < 2) return null
  const settings = sanitizeSpeaker({ follow: 'face', kf })
  return settings.kf && settings.kf.length >= 2 ? settings : null
}

// Does the box have anything to follow? Only a source wider than the box has sideways slack.
export function followGeometry(srcW, srcH, boxW, boxH) {
  if (!(srcW > 0 && srcH > 0 && boxW > 0 && boxH > 0)) return null
  const g = speakerGeometry(srcW, srcH, boxW / boxH)
  return g.axis === 'x' && g.max > 2 ? g : null
}

// The export's field: only when it is on, there is a track, a box to follow in, and the clip has no file borders to crop off (source_crop).
export function followPayload({ on, settings, srcW, srcH, boxW, boxH, hasSourceCrop }) {
  if (!on || hasSourceCrop || !settings || !followGeometry(srcW, srcH, boxW, boxH)) return null
  return { kf: settings.kf }
}

// Style of the <video> inside the media box so the tracked crop fills it at time t (left moves; width / height are fixed).
export function followVideoStyle(settings, srcW, srcH, boxW, boxH, t = 0) {
  const g = followGeometry(srcW, srcH, boxW, boxH)
  if (!g || !settings) return null
  return {
    position: 'absolute', maxWidth: 'none', maxHeight: 'none', objectFit: 'fill', top: 0,
    width: `${(srcW / g.w) * 100}%`, height: `${(srcH / g.h) * 100}%`,
    left: `${-(xAt(settings, srcW, srcH, t, boxW / boxH) / g.w) * 100}%`,
  }
}
export function followLeft(settings, srcW, srcH, boxW, boxH, t = 0) {
  const g = followGeometry(srcW, srcH, boxW, boxH)
  return g ? `${-(xAt(settings, srcW, srcH, t, boxW / boxH) / g.w) * 100}%` : '0%'
}
