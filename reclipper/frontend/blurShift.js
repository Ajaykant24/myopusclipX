// R164: the clipper's move of the Blur video ALONE (stage px; the text on screen stays where it is). Saved as vtx.vx / vtx.vy (absent = 0, so
// older clips are unchanged). Clamped so at least `keep` px of the video stay on the screen. The editor and the Projects card both use these, so
// the preview, the card and the download put the video in the same place.
const BLUR_KEEP_VISIBLE = 30
const clampTo = (value, low, high) => Math.min(high, Math.max(low, value))
export function blurShiftX(vtx, frameW, stageW = 405, keep = BLUR_KEEP_VISIBLE) {
  const base = (stageW - frameW) / 2
  return Math.round(clampTo(Number(vtx?.vx) || 0, keep - base - frameW, stageW - keep - base))
}
export function blurShiftY(vtx, frameH, baseTop, stageH = 720, keep = BLUR_KEEP_VISIBLE) {
  return Math.round(clampTo(Number(vtx?.vy) || 0, keep - baseTop - frameH, stageH - keep - baseTop))
}
