// The "Edit variation" levels (Round 118). The server (backend/edit_presets.js) holds the actual
// numbers; the page only picks a level, in three places: Profile (the default), the Create page and the
// editor (per clip). Applied on the download, never in the live preview.

export const VARIATION_LEVELS = [
  { id: 'off', label: 'Off', hint: 'No extra changes. The download keeps only its standard small audio change.' },
  { id: 'low', label: 'Low', hint: 'Minor: a hair of colour, brightness, sharpness and fine grain, a slightly different pitch and volume, new file details.' },
  { id: 'medium', label: 'Medium', hint: 'A bit more: slightly stronger colour and grain, a very soft vignette, a different frame rate and audio tone.' },
  { id: 'high', label: 'High', hint: 'Good changes, same content: the above a little stronger, up to 2% zoom, and up to 0.1 s trimmed from the end.' },
]

export function isVariationLevel(value) {
  return VARIATION_LEVELS.some(level => level.id === value)
}
