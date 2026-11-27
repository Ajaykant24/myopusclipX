// Where the text on screen sits (R141). The saved position `textPos = { ax, top }` (stage px) is an ANCHOR: `top` is the block's top edge,
// `ax` is the block's left edge (left aligned), centre (centred) or right edge (right aligned). Because the anchor follows the alignment,
// changing the Text width, the Size or the text never moves the visible box sideways: a centred text keeps its centre, a left text its left.
// All numbers are stage px.

export const alignOf = align => (align === 'left' || align === 'right' ? align : 'center')

// The block's left edge for an anchor.
export function blockLeftFromAnchor(ax, blockW, align) {
  const a = alignOf(align)
  return a === 'left' ? ax : a === 'right' ? ax - blockW : ax - blockW / 2
}

// The anchor of a block whose left edge is `left`.
export function anchorFromBlockLeft(left, blockW, align) {
  const a = alignOf(align)
  return a === 'left' ? left : a === 'right' ? left + blockW : left + blockW / 2
}

// The visible box (the widest line's box) inside the block.
export function visibleRect(left, blockW, visW, align) {
  const a = alignOf(align)
  const w = Math.min(blockW, visW)
  const x = a === 'left' ? left : a === 'right' ? left + blockW - w : left + (blockW - w) / 2
  return { x, w }
}

// The block's left edge, moved the least that keeps the visible box inside the stage.
export function clampBlockLeft(left, blockW, visW, align, stageW, edge = 0) {
  const { x, w } = visibleRect(left, blockW, visW, align)
  const lo = edge
  const hi = Math.max(lo, stageW - edge - w)
  const clamped = Math.min(hi, Math.max(lo, x))
  return left + (clamped - x)
}

// `h` (optional) is the text block's height when the position was saved. Reddit's text + video stack keeps using it, so changing the
// wrapping later never moves the video. `f` marks a position pinned by a wrapping change (not dragged): in Reddit such a text grows
// upward instead of running into the video (see textTopAboveVideo).
export function validTextPos(value) {
  if (!value || !Number.isFinite(Number(value.ax)) || !Number.isFinite(Number(value.top))) return null
  return { ax: Number(value.ax), top: Number(value.top), ...(value.h != null && Number.isFinite(Number(value.h)) ? { h: Number(value.h) } : {}), ...(value.f ? { f: 1 } : {}) }
}

// Reddit: a text pinned by a wrapping change keeps its top until it would reach the video, then grows upward.
export const textTopAboveVideo = (top, videoTop, gap, textHeight) => Math.min(top, videoTop - gap - textHeight)
