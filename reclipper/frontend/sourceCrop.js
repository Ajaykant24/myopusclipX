// Clips whose smart crop wasn't encoded into the file carry the crop box as `source_crop`
// (backend repurpose_v2_router.js cropLater): the file keeps its borders, the download crops
// them off (main.js /export/preview), and the editor and Projects card place the video element so
// only the crop box shows. Old clips have no source_crop and render exactly as before.

// The clip's crop box inside its file, or null. Same checks as the backend's validSourceCrop.
export function sourceCrop(clip) {
  const crop = clip?.source_crop
  const fileW = Number(clip?.source_w)
  const fileH = Number(clip?.source_h)
  if (!crop || !(fileW > 0) || !(fileH > 0)) return null
  const [x, y, w, h] = [crop.x, crop.y, crop.w, crop.h].map(Number)
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 2 || h < 2) return null
  if (x + w > fileW || y + h > fileH) return null
  return { x, y, w, h, fileW, fileH }
}

// A short tag of the clip's crop box ('' when it has none): part of the face-track request key (lib/client.js fetchFaceTrack) so a track
// made for the whole file is never used for the cropped picture.
export function cropTag(clip) {
  const crop = sourceCrop(clip)
  return crop ? `${crop.x}.${crop.y}.${crop.w}.${crop.h}` : ''
}

// R162: Speaker follow and the Podcast split reframe the smart-cropped picture: the size the layout works on (the crop's, else the file's).
export function layoutSize(clip, fill, fallbackW, fallbackH) {
  const crop = fill ? sourceCrop(clip) : null
  return crop ? { w: crop.w, h: crop.h } : { w: fallbackW, h: fallbackH }
}

// A card's video box (frame l/t/w/h, media box mediaW/mediaH shifted by insetL/insetT) for a layout that works on the CROP's picture (the
// media box has the crop's shape), grown to the whole file's video: what the <video> element has to be sized and shifted to so only the crop shows.
export function expandBoxForCrop(box, clip) {
  const crop = sourceCrop(clip)
  if (!crop || !box?.mediaW || !box?.mediaH) return box
  const kx = box.mediaW / crop.w
  const ky = box.mediaH / crop.h
  return { ...box, mediaW: crop.fileW * kx, mediaH: crop.fileH * ky, insetL: (box.insetL || 0) + crop.x * kx, insetT: (box.insetT || 0) + crop.y * ky }
}

// Style for a <video> inside a box (position: relative/absolute, overflow: hidden) so the crop box
// fills the box. null when the clip has no crop box.
// With the box's size (boxW x boxH, any unit, only their ratio matters) the crop box COVERS the box, centred, exactly like the download
// (main.js: crop to the box, then scale to cover and centre-crop): the picture is cropped to the shape, never squashed into it. Without
// a size it fills the box (only right when the box already has the crop's shape, e.g. the blurred background).
export function sourceCropVideoStyle(clip, boxW, boxH) {
  const crop = sourceCrop(clip)
  if (!crop) return null
  const base = { position: 'absolute', maxWidth: 'none', maxHeight: 'none', objectFit: 'fill' }
  if (!(boxW > 0) || !(boxH > 0)) {
    return {
      ...base,
      width: `${(crop.fileW / crop.w) * 100}%`,
      height: `${(crop.fileH / crop.h) * 100}%`,
      left: `${(-crop.x / crop.w) * 100}%`,
      top: `${(-crop.y / crop.h) * 100}%`,
    }
  }
  const scale = Math.max(boxW / crop.w, boxH / crop.h)          // box units per file pixel
  const left = boxW / 2 - (crop.x + crop.w / 2) * scale           // the crop box's centre sits on the box's centre
  const top = boxH / 2 - (crop.y + crop.h / 2) * scale
  return {
    ...base,
    width: `${(crop.fileW * scale / boxW) * 100}%`,
    height: `${(crop.fileH * scale / boxH) * 100}%`,
    left: `${(left / boxW) * 100}%`,
    top: `${(top / boxH) * 100}%`,
  }
}

// Style for a box with the crop's shape that covers a boxW x boxH area, centred (what
// object-fit: cover does for a whole video). Used for the blurred background. null without a crop.
export function sourceCropCoverStyle(clip, boxW, boxH) {
  const crop = sourceCrop(clip)
  if (!crop || !(boxW > 0) || !(boxH > 0)) return null
  const cropAspect = crop.w / crop.h
  const boxAspect = boxW / boxH
  const width = cropAspect > boxAspect ? (cropAspect / boxAspect) * 100 : 100
  const height = cropAspect > boxAspect ? 100 : (boxAspect / cropAspect) * 100
  return {
    position: 'absolute',
    width: `${width}%`,
    height: `${height}%`,
    left: `${(100 - width) / 2}%`,
    top: `${(100 - height) / 2}%`,
    overflow: 'hidden',
  }
}
