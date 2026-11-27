// Output sizes (R150): the canvas a clip is exported at. 9:16 is the default (and the only one Twitch and the Podcast split use);
// the others let Meme, Reddit and Speaker follow make square, portrait and wide posts. frontend/canvas.js has the same table
// (helpers.test.mjs checks they agree). Stage = the editor's phone-shaped preview: always 405 px wide.
const CANVASES = {
  '9:16': { w: 1080, h: 1920, label: '9:16', hint: 'Reels, TikTok, Shorts' },
  '4:5': { w: 1080, h: 1350, label: '4:5', hint: 'Instagram feed' },
  '3:4': { w: 1080, h: 1440, label: '3:4', hint: 'Tall feed post' },
  '1:1': { w: 1080, h: 1080, label: '1:1', hint: 'Square' },
  '16:9': { w: 1920, h: 1080, label: '16:9', hint: 'Wide (YouTube)' },
}
const DEFAULT_CANVAS = '9:16'
const STAGE_W = 405

const normalize = id => (Object.prototype.hasOwnProperty.call(CANVASES, id) ? id : DEFAULT_CANVAS)
const size = id => { const c = CANVASES[normalize(id)]; return { w: c.w, h: c.h } }
const aspect = id => { const c = size(id); return c.w / c.h }
// The editor stage for a canvas: 405 px wide, as tall as the canvas's shape; scale = export pixels per stage pixel.
const stage = id => { const c = size(id); return { w: STAGE_W, h: (STAGE_W * c.h) / c.w, scale: c.w / STAGE_W, exportW: c.w, exportH: c.h } }

module.exports = { CANVASES, DEFAULT_CANVAS, STAGE_W, normalize, size, aspect, stage }
