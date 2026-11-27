// Lets navigation OUTSIDE the editor (App.jsx's global back arrow, sidebar and
// bottom-nav links) wait for a pending editor save before actually leaving.
//
// Closing the editor used to `navigate()` immediately, with nothing waiting on
// the autosave that was supposed to have captured the edit. The debounced
// save gets cancelled by the very unmount the navigate triggers, and the
// fallback fire-and-forget save on unmount can't block navigation (a useEffect
// cleanup can't be awaited) — so it raced the very next page's fetch, and lost
// often enough to make edits look like they never saved. editor.jsx's own
// Close button now awaits the flush directly; this ref is for every OTHER
// click that can leave the editor route, which editor.jsx doesn't control.
//
// A plain mutable ref rather than React Context: the editor registers its
// flushAutosave function here while mounted and clears it to null on unmount,
// so this has literally zero effect anywhere else in the app — everywhere but
// mid-edit, `editorSaveGuard.current` is null and callers just navigate as
// they always did.
export const editorSaveGuard = { current: null }
