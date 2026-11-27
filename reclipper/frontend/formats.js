// The clip formats (Round 119). A format is a layout plus its own set of edits; a clip stores its
// format (editor_payload.format) and keeps it. Meme and Reddit today; more can be added here: give
// the format an id, name, which backgrounds / text styles it allows, and its starting look.
//
//  - meme:   the classic layout: logo above the text on screen, the video at 80% width, an optional
//            bottom text under it (the bottom text is Meme-only). Backgrounds: Blur (the video blurred behind it), Black, White, Colour.
//  - twitch: facecam panel on top, gameplay panel below, filling the screen (Clipper's Twitch-style output; twitchLayout.js).
//  - speaker: a tall 9:16 crop of the wide video that follows the main face (R150; speakerLayout.js). Fills the screen like Twitch.
//  - reddit: the full-width video with a slow zoom, the big text above it, no bottom text, no logo
//            (the layout that used to be tied to the Blur background). Backgrounds: Blur, Black, White, Colour.
//
// Every format also has its own `rules` (R142): how wide its text block is, and where its bottom text goes. The editor and the
// Projects card read them through textBlockWidth() / bottomTextPlacement() below, so each format keeps its own rule.
//
// The backend reads `format` in main.js (`blurLayout = payload.format === 'reddit'`).

export const BACKGROUNDS = [
  { id: 'blur', label: 'Blur' },
  { id: 'black', label: 'Black' },
  { id: 'white', label: 'White' },
  { id: 'custom', label: 'Colour' },
]

export const FORMATS = [
  {
    id: 'meme',
    name: 'Meme',
    hint: 'Logo, text on screen and the video, with an optional bottom text.',
    layout: 'classic',
    backgrounds: ['blur', 'black', 'white', 'custom'],
    textStyles: ['plain', 'box', 'floating'],
    hasLogo: true,
    hasBottomText: true,
    // The text block follows the video frame (which has the side margins); the bottom text sits under the frame.
    rules: { textBlock: 'frame', bottomText: 'under-frame' },
  },
  {
    id: 'reddit',
    name: 'Reddit',
    hint: 'Full-width video with a slow zoom and big text above it, No logo and no bottom text.',
    layout: 'full',
    backgrounds: ['blur', 'black', 'white', 'custom'],
    textStyles: ['floating', 'plain', 'box'],
    hasLogo: false,
    hasBottomText: false,
    // Text block = 90% of the screen; the bottom text sits right under the video inside the centred text + video stack.
    rules: { textBlock: 'stage90', bottomText: 'under-video' },
    // What a new Reddit clip starts with until Profile's Reddit defaults say otherwise.
    defaults: { bgType: 'blur', bgColor: '#111827', textStyle: 'floating', textAlign: 'center', textSize: 16 },
  },
  {
    id: 'split2',
    name: 'Podcast split',
    hint: 'Two people stacked, each in their own panel, filling the screen. Text on screen and subtitles; no logo and no bottom text.',
    layout: 'duo',
    backgrounds: [],
    textStyles: ['floating', 'plain', 'box'],
    hasLogo: false,
    hasBottomText: false,
    rules: { textBlock: 'stage', bottomText: 'stage-bottom' },
    defaults: { textStyle: 'floating', textAlign: 'center', textSize: 16 },
  },
  {
    id: 'auto',
    name: 'Auto framing',
    // R157: no longer offered (it looked the same as Speaker follow). Kept only so clips made with it still open; they are migrated to the
    // layout they had resolved to (see backend main.js migrateAutoClips).
    selectable: false,
    hint: 'Old format: clips made with it use Speaker follow or the Podcast split, whichever it had picked.',
    layout: 'auto',
    backgrounds: [],
    textStyles: ['floating', 'plain', 'box'],
    hasLogo: false,
    hasBottomText: false,
    rules: { textBlock: 'stage', bottomText: 'stage-bottom' },
    defaults: { textStyle: 'floating', textAlign: 'center', textSize: 16 },
  },
]

export const DEFAULT_FORMAT_ID = 'meme'

export function formatById(id) {
  return FORMATS.find(format => format.id === id) || FORMATS[0]
}

export function isFormatId(id) {
  return FORMATS.some(format => format.id === id)
}

// A clip's format: the one it was made with; clips from before formats existed are Reddit when they
// use the Blur background (that is how they have looked since Round 115) and Meme otherwise.
// A Clipper (Long-to-Short) clip keeps the format its project was made with: the job's choice is authoritative, so a stale or
// autosaved "meme" in the clip's edits can never override it. Old Twitch clips (made before Reclipper's own Twitch layout, a baked
// facecam split with no facecam box) stay Meme: stacking a finished split again would double it.
const CLIPPER_FORMATS = { meme: 'meme', blur: 'reddit', reddit: 'reddit', twitch: 'twitch', speaker: 'speaker', split2: 'split2', auto: 'auto' }
export function clipperFormat(clip) {
  if (clip?.analysis_source !== 'clipper') return null
  const mapped = CLIPPER_FORMATS[clip.clipper?.format] || (isFormatId(clip.format) ? clip.format : null)
  if (mapped === 'twitch' && !clip.twitch) return 'meme'
  return mapped
}
// The clip's edits with a Clipper clip's format forced back (cached / autosaved copies may still carry an old one).
export function withClipperFormat(edits, clip) {
  const forced = clipperFormat(clip)
  if (!forced || !edits || edits.format === forced) return edits
  return { ...edits, format: forced }
}

// Auto framing (R151) is not a layout: a clip made with it shows the layout its first face track chose (clip.auto_format), or the clipper's
// own override (edits.autoFormat); until the track is known it behaves as Speaker follow. clipFormat never returns 'auto'.
export const AUTO_CHOICES = ['speaker', 'split2']
export const isAutoClip = clip => clip?.format === 'auto' || clip?.clipper?.format === 'auto'
function resolveAuto(id, edits, clip) {
  if (id !== 'auto') return id
  if (AUTO_CHOICES.includes(edits?.autoFormat)) return edits.autoFormat
  if (AUTO_CHOICES.includes(clip?.auto_format)) return clip.auto_format
  return 'speaker'
}

export function clipFormat(edits, clip) {
  const forced = clipperFormat(clip)
  if (forced) return resolveAuto(forced, edits, clip)
  if (isFormatId(edits?.format)) return resolveAuto(edits.format, edits, clip)
  if (isFormatId(clip?.format)) return resolveAuto(clip.format, edits, clip)
  const bg = edits?.bgType ?? edits?.background_type ?? clip?.background_type ?? 'black'
  return bg === 'blur' ? 'reddit' : 'meme'
}

// The width of a format's text block in stage px (R142): Meme follows the video frame (Floating never wider than 90% of the screen),
// Reddit is 90% of the screen, Twitch is the whole screen (its video has no side margin). `ratio` is the Text width slider (0.55-1).
const SCREEN_TEXT_RATIO = 0.9
export function textBlockWidth(formatId, { stageW, frameW, ratio = 1, floating = false }) {
  const rule = formatById(formatId).rules?.textBlock
  if (rule === 'stage') return stageW * ratio
  if (rule === 'stage90') return stageW * SCREEN_TEXT_RATIO * ratio
  return floating ? Math.min(frameW, stageW * SCREEN_TEXT_RATIO) : Math.min(Math.max(90, frameW), Math.max(90, frameW * ratio))
}
// Where the bottom text (Caption 2) goes: 'under-frame' | 'under-video' | 'stage-bottom'.
// R153: the second (bottom) text exists ONLY in the Meme format. Every other format never shows, draws, writes or exports one, whatever a stale
// saved edit still holds (the text is kept, so switching a clip back to Meme brings it back).
export const formatHasBottomText = formatId => formatId === 'meme'
export const bottomTextPlacement = formatId => formatById(formatId).rules?.bottomText || 'under-frame'
// Twitch's bottom text: its block ends this share of the screen height above the bottom (clear of the progress bar and the Reels buttons).
export const TWITCH_BOTTOM_TEXT_MARGIN = 0.14

export const isRedditFormat = formatId => formatById(formatId).layout === 'full'
export const isTwitchFormat = formatId => formatById(formatId).layout === 'split'
export const isSpeakerFormat = formatId => formatById(formatId).layout === 'track'
// Formats whose picture fills the whole screen (no background, no crop frame, no logo).
export const isDuoFormat = formatId => formatById(formatId).layout === 'duo'
export const isFullFrameFormat = formatId => isTwitchFormat(formatId) || isSpeakerFormat(formatId) || isDuoFormat(formatId)
// The formats a clipper can pick on the Create page / in Profile.
export const SELECTABLE_FORMATS = FORMATS.filter(format => format.selectable !== false)

// How the Reddit text is painted, by style and background (the owner's rule for a White background:
// Plain is black text, Box is a black box with white text; Floating flips to black letters with a white
// outline so it reads on white). Box on a Blur background is a solid white box with black text. Everything
// else keeps the clip's own text colour.
const isDarkHex = hex => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''))
  if (!m) return false
  const n = parseInt(m[1], 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) < 110
}
const isHexColor = value => /^#[0-9a-f]{6}$/i.test(String(value || ''))
// The Box's colours (R140), the same in every format: the box is the chosen Box colour, else white, else black on a
// White background; always fully opaque. The letters are black on a light box and white on a dark one, unless the
// clipper picked a text colour for this clip (textColorSet).
export function boxPaint(bgType, textColor, { boxColor = '', textColorSet = false } = {}) {
  const fill = isHexColor(boxColor) ? boxColor.toUpperCase() : (bgType === 'white' ? '#000000' : '#FFFFFF')
  const letters = textColorSet && isHexColor(textColor) ? textColor : (isDarkHex(fill) ? '#FFFFFF' : '#000000')
  return { textColor: letters, boxFill: fill }
}

export function redditTextPaint(style, bgType, textColor, box = {}) {
  const white = bgType === 'white'
  if (style === 'floating') return white ? { fill: '#000000', outline: '#FFFFFF' } : {}
  if (style === 'plain') return { textColor: white ? '#000000' : textColor, shadow: !white && bgType === 'blur' && !isDarkHex(textColor) }
  return boxPaint(bgType, textColor, box)
}

// A Clipper (long-to-short) clip starts with the Box style, centred, size 17 (Twitch 22) until the clipper chooses
// otherwise (R140). Other clips return null and keep their own defaults.
export function clipperTextDefaults(clip, formatId) {
  if (clip?.analysis_source !== 'clipper') return null
  return { style: 'box', align: 'center', size: isTwitchFormat(formatId) ? 22 : 17 }
}
