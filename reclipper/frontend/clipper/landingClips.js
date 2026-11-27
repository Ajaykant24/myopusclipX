// The example cards on the landing page. They are DRAWN samples (labelled SAMPLE), not real footage and not real
// people or games. To show real clips: add public/landing/<id>.mp4 (+ <id>.jpg) and set `video` / `poster` here.
export const LANDING_CLIPS = [
  { id: 's1', art: 'stream', layout: 'twitch', source: 'Stream', duration: '0:34', title: 'Stream moment', note: 'Twitch-style: facecam on top, gameplay below', hook: '', sub: ['NO', 'WAY', 'HE', 'JUST', 'DID', 'THAT'], active: 2 },
  { id: 's2', art: 'podcast', layout: 'blur', source: 'Podcast', duration: '0:47', title: 'Podcast take', note: 'Blur + hook: the one line worth sharing', hook: 'He said what everyone was thinking', key: 'everyone', sub: ['that', 'is', 'the', 'whole', 'problem'], active: 3 },
  { id: 's3', art: 'vlog', layout: 'blur', source: 'Vlog', duration: '0:28', title: '9:16 vlog', note: 'A day in one clip, key words highlighted', hook: 'The city at 6am hits different', key: '6am', sub: ['nobody', 'is', 'awake', 'yet'], active: 2 },
  { id: 's4', art: 'meme', layout: 'meme', source: 'Meme', duration: '0:19', title: 'Meme format', note: 'Logo, text on top, video below', hook: 'when the group chat finally replies', sub: ['bro', 'what', 'was', 'that'], active: 1 },
  { id: 's5', art: 'twitch', layout: 'twitch', source: 'Stream', duration: '0:52', title: 'Clutch play', note: 'Auto-picked from a long broadcast', hook: '', sub: ['ONE', 'HP', 'LEFT'], active: 1 },
  { id: 's6', art: 'blur', layout: 'blur', source: 'Interview', duration: '0:41', title: 'Interview moment', note: 'Hook above, subtitles burned in', hook: 'This answer changed the whole room', key: 'answer', sub: ['wait', 'say', 'that', 'again'], active: 2 },
]
