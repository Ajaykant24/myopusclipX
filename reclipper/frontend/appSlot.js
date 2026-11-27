// App slots: "Reclipper 2" to "Reclipper 5", installed next to the main app on one phone, each
// with its own login. Two installs of the same web app share the browser's storage for the site,
// so logging into one used to log the other into the same account.
//
// Each slot app lives at its own address, /r2/ … /r5/, with its own page (built by
// vite.config.js) that names its own manifest (public/manifest-N.webmanifest, scope /rN/). The
// slot is part of every URL inside that app, so it holds however Android opens or reopens it.
// For slots 2–5 every localStorage key gets a prefix, so their login, settings and caches never
// mix with another app's, and the server keeps each slot's login cookie apart too
// (X-Reclipper-App, sent by lib/client.js). The main app (slot 1) is left exactly as it was.
//
// Imported first in main.jsx, before anything reads storage.

const MAX_SLOT = 5

function readSlot() {
  const fromPath = /^\/r([2-9])(\/|$)/.exec(window.location.pathname)
  if (fromPath && Number(fromPath[1]) <= MAX_SLOT) return Number(fromPath[1])
  // The first version used ?app=N links: send them to the slot's own address.
  const fromQuery = Number(new URLSearchParams(window.location.search).get('app'))
  if (Number.isInteger(fromQuery) && fromQuery >= 2 && fromQuery <= MAX_SLOT) {
    window.location.replace(`/r${fromQuery}/dashboard`)
  }
  return 1
}

export const APP_SLOT = typeof window === 'undefined' ? 1 : readSlot()
export const APP_SLOT_COUNT = MAX_SLOT
export const APP_NAME = APP_SLOT > 1 ? `Meme Clipper ${APP_SLOT}` : 'Meme Clipper'
// The path every page of this app sits under ('' for the main app): the router's basename.
export const APP_BASE = APP_SLOT > 1 ? `/r${APP_SLOT}` : ''

// The address that installs slot N (2–5) as its own app.
export function appSlotInstallUrl(slot) {
  return `${window.location.origin}/r${slot}/`
}

if (APP_SLOT > 1) {
  const prefix = `rc_app${APP_SLOT}::`
  const proto = Storage.prototype
  const { getItem, setItem, removeItem } = proto
  // Only localStorage is prefixed; sessionStorage is already per app window.
  const isLocal = storage => {
    try { return storage === window.localStorage } catch { return false }
  }
  proto.getItem = function (key) { return getItem.call(this, isLocal(this) ? prefix + key : key) }
  proto.setItem = function (key, value) { return setItem.call(this, isLocal(this) ? prefix + key : key, value) }
  proto.removeItem = function (key) { return removeItem.call(this, isLocal(this) ? prefix + key : key) }
  document.title = APP_NAME
}
