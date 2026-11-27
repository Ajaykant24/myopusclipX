// Centre guides for everything dragged in the editor (R168): one rule for the video, the cropped video, the subtitles, the text on screen, the
// logo and the circle camera. A box whose centre comes within `threshold` of the stage's middle (on either axis, separately) is pulled to
// the exact middle; the editor then draws the guide line for that axis.
export const SNAP_RANGE = 8   // stage pixels

// -> { dx, dy, v, h }: how far to nudge the box (0 when that axis did not snap) and which axes snapped (v = the vertical centre line, h = the horizontal one)
export function snapCentre({ cx, cy, stageW, stageH, threshold = SNAP_RANGE }) {
  const ddx = stageW / 2 - cx
  const ddy = stageH / 2 - cy
  const v = Number.isFinite(ddx) && Math.abs(ddx) < threshold
  const h = Number.isFinite(ddy) && Math.abs(ddy) < threshold
  return { dx: v ? ddx : 0, dy: h ? ddy : 0, v, h }
}
