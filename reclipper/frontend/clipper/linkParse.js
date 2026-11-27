// Recognises where a pasted link comes from. Pure string work: nothing here contacts the platform, so
// it can tell WHAT the link is but not how long the video is (that needs the clipper engine, see resolveLink).

export const PLATFORMS = {
  youtube: { label: 'YouTube', hue: '#ff3b30' },
  twitch: { label: 'Twitch', hue: '#9146ff' },
  kick: { label: 'Kick', hue: '#53fc18' },
  drive: { label: 'Google Drive', hue: '#34a853' },
  dropbox: { label: 'Dropbox', hue: '#0061ff' },
}

const fail = reason => ({ ok: false, reason })

export function parseSourceLink(input) {
  let text = String(input ?? '').trim()
  if (!text) return fail('')
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`
  let url
  try { url = new URL(text) } catch { return fail('That does not look like a link.') }
  if (!/^https?:$/.test(url.protocol)) return fail('Paste an http or https link.')
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '')
  const segs = url.pathname.split('/').filter(Boolean)

  // YouTube
  if (host === 'youtu.be') {
    const id = segs[0]
    return id && /^[\w-]{6,15}$/.test(id) ? yt(id, url.searchParams.get('t')) : fail('That YouTube link has no video id.')
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (segs[0] === 'watch') {
      const id = url.searchParams.get('v')
      return id && /^[\w-]{6,15}$/.test(id) ? yt(id, url.searchParams.get('t')) : fail('That YouTube link has no video id.')
    }
    if (['shorts', 'live', 'embed', 'v'].includes(segs[0]) && segs[1] && /^[\w-]{6,15}$/.test(segs[1])) return yt(segs[1], url.searchParams.get('t'), segs[0] === 'shorts' ? 'short' : 'video')
    if (segs[0] === 'playlist') return fail('Paste a single video, not a playlist.')
    return fail('Open the video and paste its own link.')
  }

  // Twitch
  if (host === 'clips.twitch.tv' && segs[0]) return twitch('clip', segs[0])
  if (host === 'twitch.tv') {
    if (segs[0] === 'videos' && /^\d+$/.test(segs[1] || '')) return twitch('vod', segs[1])
    if (segs[1] === 'clip' && segs[2]) return twitch('clip', segs[2])
    if (segs[0] && !segs[1]) return fail('This is a live channel. Paste the past broadcast (VOD) once the stream has ended.')
    return fail('Paste a Twitch VOD (twitch.tv/videos/…) or a clip link.')
  }

  // Kick
  if (host === 'kick.com') {
    if (segs[0] === 'video' && segs[1]) return kick('vod', segs[1], null)
    if (segs[1] === 'videos' && segs[2]) return kick('vod', segs[2], segs[0])
    if (segs[1] === 'clips' && segs[2]) return kick('clip', segs[2], segs[0])
    if (url.searchParams.get('clip')) return kick('clip', url.searchParams.get('clip'), segs[0])
    if (segs[0] && !segs[1]) return fail('This is a live channel. Paste the past broadcast (VOD) once the stream has ended.')
    return fail('Paste a Kick video or clip link.')
  }

  // Google Drive
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const m = /\/file\/d\/([\w-]+)/.exec(url.pathname)
    const id = m ? m[1] : url.searchParams.get('id')
    if (id && /^[\w-]{10,}$/.test(id)) return { ok: true, platform: 'drive', kind: 'file', id, label: 'Google Drive file', normalized: `https://drive.google.com/file/d/${id}/view`, note: 'The file must be shared as "Anyone with the link".' }
    if (segs.includes('folders')) return fail('Paste the link of one video file, not a folder.')
    return fail('Open the video in Drive, press Share, and copy that link.')
  }

  // Dropbox
  if (host === 'dropbox.com' || host === 'dl.dropboxusercontent.com') {
    if (segs.length >= 2 || host === 'dl.dropboxusercontent.com') {
      const name = decodeURIComponent(segs[segs.length - 1] || 'video')
      return { ok: true, platform: 'dropbox', kind: 'file', id: name, label: name, normalized: url.toString(), note: 'The link must allow anyone with it to view.' }
    }
    return fail('Paste the shared link of one video file.')
  }

  return fail('Supported links: YouTube, Twitch, Kick, Google Drive and Dropbox.')
}

function yt(id, t, kind = 'video') {
  return {
    ok: true, platform: 'youtube', kind, id, label: kind === 'short' ? 'YouTube Short' : 'YouTube video',
    normalized: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    embed: `https://www.youtube-nocookie.com/embed/${id}${t && /^\d+s?$/.test(t) ? `?start=${parseInt(t, 10)}` : ''}`,
  }
}
function twitch(kind, id) {
  return { ok: true, platform: 'twitch', kind, id, label: kind === 'vod' ? 'Twitch broadcast (VOD)' : 'Twitch clip', normalized: kind === 'vod' ? `https://www.twitch.tv/videos/${id}` : `https://clips.twitch.tv/${id}` }
}
function kick(kind, id, channel) {
  return { ok: true, platform: 'kick', kind, id, label: kind === 'vod' ? 'Kick broadcast (VOD)' : 'Kick clip', channel, normalized: `https://kick.com/${channel ? `${channel}/${kind === 'vod' ? 'videos' : 'clips'}/` : 'video/'}${id}` }
}

// THE BACKEND HOOK. When the clipper engine exists this asks it for the title, the real length and a
// thumbnail of the link. Until then it resolves to nothing, and the page asks the user to type the length.
export async function resolveLink(/* parsed */) {
  return null
}
