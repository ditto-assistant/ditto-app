import { createSignal } from "solid-js"

const DOCKED_BROWSER_WIDTH_KEY = "ditto.desktop.dockedBrowserWidth"
export const DOCKED_BROWSER_MIN_WIDTH = 380
export const DOCKED_BROWSER_DEFAULT_WIDTH = 620

function loadInitialWidth(): number {
  if (typeof window === "undefined") return DOCKED_BROWSER_DEFAULT_WIDTH
  try {
    const raw = window.localStorage.getItem(DOCKED_BROWSER_WIDTH_KEY)
    const parsed = raw ? Number(raw) : NaN
    if (Number.isFinite(parsed) && parsed >= DOCKED_BROWSER_MIN_WIDTH) {
      return Math.round(parsed)
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return DOCKED_BROWSER_DEFAULT_WIDTH
}

const [dockedBrowserOpen, setDockedBrowserOpen] = createSignal(false)
const [dockedBrowserInitialUrl, setDockedBrowserInitialUrl] = createSignal("")
const [dockedBrowserPending, setDockedBrowserPending] = createSignal(false)
const [dockedBrowserWidth, setDockedBrowserWidthSignal] =
  createSignal<number>(loadInitialWidth())

export function clampDockedBrowserWidth(
  width: number,
  viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1280
): number {
  const maxWidth = Math.max(
    DOCKED_BROWSER_MIN_WIDTH,
    Math.round(viewportWidth * 0.8)
  )
  return Math.min(
    maxWidth,
    Math.max(DOCKED_BROWSER_MIN_WIDTH, Math.round(width))
  )
}

export function setDockedBrowserWidth(width: number): void {
  const clamped = clampDockedBrowserWidth(width)
  setDockedBrowserWidthSignal(clamped)
  try {
    window.localStorage.setItem(DOCKED_BROWSER_WIDTH_KEY, String(clamped))
  } catch {
    // Ignore storage write failures.
  }
}

export function openDockedBrowser(initialUrl = ""): void {
  setDockedBrowserInitialUrl(initialUrl.trim())
  setDockedBrowserOpen(true)
}

export function closeDockedBrowser(): void {
  setDockedBrowserOpen(false)
  setDockedBrowserInitialUrl("")
  setDockedBrowserPending(false)
}

export {
  dockedBrowserInitialUrl,
  dockedBrowserOpen,
  dockedBrowserPending,
  dockedBrowserWidth,
  setDockedBrowserPending,
}
