/**
 * The first module the entry evaluates (it is the first import in
 * src/index.jsx, and ES modules evaluate their imports in order).
 *
 * index.html's boot guard reads this to tell "the bundle never arrived" (a
 * cached shell pointing at a deleted build) from "the bundle ran and then
 * failed to render". Both used to leave a blank page (DITTO-2475).
 */
declare global {
  interface Window {
    __dittoEntryStarted?: number
  }
}

if (typeof window !== "undefined") window.__dittoEntryStarted = Date.now()

export {}
