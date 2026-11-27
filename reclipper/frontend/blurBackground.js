// The blurred background behind a clip: one strength curve for the editor preview, the Projects
// card and the download. MUST match blurBackgroundParams in backend/main.js.
//
// 30% stronger than the original blur up to 50%; above that it ramps up much faster, so 100% is
// fully blurred (only soft colours left) instead of a slightly stronger 50%.

const EXPORT_W = 1080
const BASE_ZOOM = 1.18

// Blur radius (Gaussian standard deviation) in download pixels (1080 wide) for a strength 0-100.
export function blurSigma(strength) {
  const value = Math.min(100, Math.max(0, Number(strength) || 0))
  return 1.3 * (0.6933 * value + 0.044 * Math.max(0, value - 50) ** 2)
}

// A browser blur fades the layer to transparent near its edges, which showed as a dark see-through
// band around a strongly blurred background. The layer is zoomed past the frame by enough that the
// faded edge is out of view (about two blur radii each side); the download zooms the same.
export function blurZoom(strength) {
  return Math.max(BASE_ZOOM, 1 + (4 * blurSigma(strength)) / EXPORT_W)
}

// The CSS for the blurred layer on a stage `stageW` wide (405 in the editor and on the card).
export function blurLayerStyle(strength, brightness, stageW = 405) {
  const px = (blurSigma(strength) * stageW) / EXPORT_W
  return {
    transform: `scale(${blurZoom(strength).toFixed(3)})`,
    filter: `blur(${px.toFixed(1)}px) brightness(${brightness})`,
  }
}
