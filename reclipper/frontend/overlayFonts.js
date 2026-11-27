// ── OVERLAY-TEXT FONTS ──
//
// The single source of truth for the fonts the hook text can be rendered in.
// Shared by the Projects card preview, the editor preview and the Create page's
// picker, so all three — and the export — agree on family and weight.
//
// This used to be hand-copied into Projects.jsx and editor.jsx under a "MUST
// match" comment. A third consumer (Repurpose.jsx) is where that stopped being
// reasonable, so it lives here instead and the copies are gone.
//
// The bundled faces (see @font-face in index.css) are listed first so overlay
// text looks the same on every device rather than only on Apple hardware.
//
// Quicksand is a VARIABLE font whose own default instance is 300 (Light). It is
// used at 600 here: Light is the first thing to mush when Instagram re-encodes an
// upload, and the axis range is declared in the CSS so this is a real 600 rather
// than a browser-faked bold.
import { useEffect, useState } from 'react'

export const OVERLAY_FONT_FALLBACKS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
//
// widthScale corrects for how much wider each face runs at the same nominal size.
// Measured from the shipped files as the frequency-weighted average advance width
// (English letter frequencies plus 18% spaces) relative to SF Pro: Quicksand runs
// 17.1% wider, Sansation 10.2%. Their letter HEIGHTS are within 1% of SF Pro, so
// the extra width is invisible as "bigger text" and shows up only in the wrapping.
//
// Without it the same hook breaks onto an extra line on ~27% of hooks in Quicksand
// and ~15% in Sansation, leaving a stub line. With it, line breaks match SF Pro on
// 98-99% of hooks. It cannot be 100%: no single multiplier makes two typefaces
// break identically on every string.
export const OVERLAY_FONTS = {
  sfpro: { label: 'SF Pro', family: '"SFProDisplayWeb"', weight: 400, widthScale: 1 },
  quicksand: { label: 'Quicksand', family: '"QuicksandWeb"', weight: 600, widthScale: 0.854 },
  // Static face, one master at 400 — unlike Quicksand there is no axis, so a
  // heavier weight here would be a browser-faked bold rather than a real one.
  sansation: { label: 'Sansation', family: '"SansationWeb"', weight: 400, widthScale: 0.907 },
}
export const DEFAULT_OVERLAY_FONT = 'sfpro'

// Resolves a stored key to the family, weight and stack to render with. An
// unknown or missing key falls back to the default, so a clip saved before this
// existed keeps the font it was made with.
export function overlayFont(fontKey) {
  const font = OVERLAY_FONTS[fontKey] || OVERLAY_FONTS[DEFAULT_OVERLAY_FONT]
  return { ...font, stack: font.family + ', ' + OVERLAY_FONT_FALLBACKS }
}

// The size to actually RENDER at, for a size the clipper chose.
//
// Never store the result. The nominal size is what gets persisted and read back,
// so writing a corrected size into clip.font_size would re-correct it on the next
// load and shrink the text again on every save.
export function overlayRenderedSize(fontKey, sizePx) {
  const size = Number(sizePx)
  if (!Number.isFinite(size)) return 0
  return size * overlayFont(fontKey).widthScale
}

// The `weight size family` string both canvas and CSS want.
export function overlayFontSpec(fontKey, sizePx) {
  const resolved = overlayFont(fontKey)
  return resolved.weight + ' ' + sizePx + 'px ' + resolved.stack
}

// Normalises anything read back from storage or the network to a key this
// registry actually knows, so a corrupt or stale value can never render as a
// system fallback.
export function normalizeFontKey(value) {
  return Object.prototype.hasOwnProperty.call(OVERLAY_FONTS, value) ? value : DEFAULT_OVERLAY_FONT
}

// Waits for the clip's OWN font before anything measures or draws with it.
//
// Canvas text does not participate in font-display: swap — whatever face is
// resolved at draw time is what gets baked in — so both the card's rasteriser
// and the editor's line-wrap measurement have to wait for this. Keyed on the
// resolved face so it re-runs when the selection changes.
export function useOverlayFontReady(fontKey = DEFAULT_OVERLAY_FONT) {
  const [ready, setReady] = useState(false)
  const { family, weight } = overlayFont(fontKey)
  useEffect(() => {
    let cancelled = false
    setReady(false)
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.load(`${weight} 32px ${family}`)
        .then(() => { if (!cancelled) setReady(true) })
        .catch(() => { if (!cancelled) setReady(true) })
    } else {
      setReady(true)
    }
    return () => { cancelled = true }
  }, [family, weight])
  return ready
}
