// Twitch layout is handled by Shortify, not Reclipper. Minimal stub for module compatibility.
export const TWITCH_TEXT_SIZE = 22
export const TWITCH_VIDEO_TRANSFORM = { zoom: 1, offsetX: 0, offsetY: 0 }
export const SPLIT_MIN = 0.2
export const SPLIT_MAX = 0.5
export const VARIANTS = []
export const VARIANT_INFO = {}
export const defaultVariant = () => 'stack'
export const isPipVariant = () => false
export const camBoxForSize = () => ({ x: 0, y: 0, w: 0.25, h: 0.25 })
export const gameTrackFromEngine = () => null
export const sanitizeTwitch = (v) => v || {}
export const twitchGeometry = () => ({})
export const twitchStage = () => ({
  camPanel: { left: 0, top: 0, w: 405, h: 216, media: { left: 0, top: 0, w: 405, h: 216 } },
  gamePanel: { left: 0, top: 216, w: 405, h: 504 },
  gameMedia: { offX: 0, offY: 0, w: 405, h: 504 },
})
export const twitchTextY = (_h, stageH) => stageH * 0.3
