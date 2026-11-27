// Speaker layout is handled by Shortify, not Reclipper. Minimal stub for module compatibility.
export const FOLLOW_SPEEDS = []
export const SPEAKER_VIDEO_TRANSFORM = { zoom: 1, offsetX: 0, offsetY: 0 }
export const sanitizeSpeaker = (v) => v || { kf: [] }
export const sanitizeSpeakerChoice = (v) => v || { follow: 'face', fit: 'fill' }
export const speakerGeometry = () => ({ axis: 'x', max: 0, w: 0, h: 0 })
export const trackKeyframes = () => []
export const xAt = () => 0.5
export const talkKeyframes = () => []
export const speakerFitStage = () => ({ left: 0, top: 0, w: 405, h: 720 })
export const speakerSettings = () => ({})
export const speakerStage = () => ({ left: 0, top: 0, w: 405, h: 720, media: { left: 0, top: 0, w: 405, h: 720 } })
export const speakerTextY = () => 80
