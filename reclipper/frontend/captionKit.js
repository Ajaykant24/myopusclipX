// The Caption Kit on the page (backend/caption-kit, caption_kit.js): the template list for the picker
// (captionTemplates.json = `python tools/export_catalog.py`), the "words on screen" modes, and how a
// clip's saved subtitle choice (or an older clip's) becomes { template, mode, overrides }. The editor
// and the Projects card both use captionKitFromEdits, so a download from either uses the same look.

import catalogJson from './captionTemplates.json'
import { loadDefaultCaptionKit } from './lib/client'

export const CAPTION_TEMPLATES = catalogJson.templates
export const DEFAULT_CAPTION_TEMPLATE = 'karaoke-pop'

// Words on screen, in the kit's mode names.
export const CAPTION_MODES = [
  { id: 'word', label: 'One word' },
  { id: 'two', label: 'Two words' },
  { id: 'three', label: 'Three words' },
  { id: 'line', label: 'Line' },
  { id: 'sentence', label: 'Sentence' },
]

// Old subtitle styles and timing modes -> the closest kit template / mode (same map as the server's).
const LEGACY_TEMPLATES = {
  mc_glow: 'karaoke-pop',
  mc_abdaal: 'vibrant-yellow-box',
  mc_shadow: 'minimal-shadow',
  mc_clean: 'clean-subtitle',
  mc_aqua: 'vibrant-cyan',
  mc_dark_box: 'modern-box',
  mc_red: 'vibrant-red',
}
const LEGACY_MODES = { '1_word': 'word', '2_word': 'two', phrase: 'line' }

export function captionTemplateById(id) {
  return CAPTION_TEMPLATES.find(item => item.id === id) || CAPTION_TEMPLATES.find(item => item.id === DEFAULT_CAPTION_TEMPLATE)
}

export const captionThumbUrl = template => `/caption-previews/${template.thumb}`

const HEX6 = /^#?[0-9a-f]{6}$/i
const cleanHex = value => (HEX6.test(String(value || '')) ? String(value).replace('#', '').toUpperCase() : null)

// A saved or older choice as { template, mode, overrides } (mode null = the template's own).
export function normalizeCaptionKit(input) {
  const source = input && typeof input === 'object' ? input : {}
  let template = LEGACY_TEMPLATES[source.template] || source.template
  if (!CAPTION_TEMPLATES.some(item => item.id === template)) template = DEFAULT_CAPTION_TEMPLATE
  const mode = CAPTION_MODES.some(item => item.id === source.mode) ? source.mode : (LEGACY_MODES[source.mode] || null)
  const raw = source.overrides && typeof source.overrides === 'object' ? source.overrides : {}
  const overrides = {}
  if (Number.isFinite(Number(raw.y))) overrides.y = Math.min(0.95, Math.max(0.05, Number(raw.y)))
  if (Number.isFinite(Number(raw.size))) overrides.size = Math.min(0.3, Math.max(0.03, Number(raw.size)))
  if (Number.isFinite(Number(raw.x))) overrides.x = Math.min(0.95, Math.max(0.05, Number(raw.x)))
  if (cleanHex(raw.color)) overrides.color = cleanHex(raw.color)
  const active = {}
  if (cleanHex(raw.active?.color)) active.color = cleanHex(raw.active.color)
  if (cleanHex(raw.active?.box?.color)) active.box = { color: cleanHex(raw.active.box.color) }
  if (Object.keys(active).length) overrides.active = active
  // Two switches: the key word slammed huge on screen, and automatic emoji pictures above the captions (R149).
  if (raw.slam === true || raw.slam?.on === true) overrides.slam = { on: true }
  if (raw.emoji === true || raw.emoji?.on === true) overrides.emoji = { on: true }
  return { template, mode, overrides }
}

// The kit choice of a clip's saved editor state: its own captionKit, else the closest to what the clip had
// before the kit (captionTemplateId + captionStyle), else the account's saved default, else Karaoke Pop.
export function captionKitFromEdits(edits) {
  if (edits?.captionKit) return normalizeCaptionKit(edits.captionKit)
  if (edits?.captionTemplateId || edits?.captionStyle) return normalizeCaptionKit({ template: edits.captionTemplateId, mode: edits.captionStyle })
  // Nothing saved on the clip: the account's saved default style, else the kit's default.
  return normalizeCaptionKit(loadDefaultCaptionKit())
}

// The request value for an export: only what is set, so a template's own look stays the default.
export function captionKitPayload(kit) {
  const clean = normalizeCaptionKit(kit)
  return { template: clean.template, ...(clean.mode ? { mode: clean.mode } : {}), ...(Object.keys(clean.overrides).length ? { overrides: clean.overrides } : {}) }
}
