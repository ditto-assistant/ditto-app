import { type Accessor, createSignal, onCleanup, onSettled } from "solid-js"
import {
  type KeyboardShortcutAction,
  registerableKeyboardShortcut,
} from "@/lib/keyboardShortcuts"

/** Keys that operate the expanded view's own focused controls. */
const OWN_KEYS = new Set([
  "Tab",
  "Enter",
  " ",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
])

function matchesLogicalKey(event: KeyboardEvent, key: string): boolean {
  const normalizedKey = key.toLowerCase()
  // Option/Alt changes event.key on macOS (Alt+L types "¬"), so fall back to
  // the physical key for letters and digits.
  const code = /^[a-z]$/.test(normalizedKey)
    ? `Key${normalizedKey.toUpperCase()}`
    : /^[0-9]$/.test(normalizedKey)
      ? `Digit${normalizedKey}`
      : undefined
  return (
    event.key.toLowerCase() === normalizedKey ||
    (code !== undefined && event.code === code)
  )
}

export function matchesShortcut(
  event: KeyboardEvent,
  action: KeyboardShortcutAction
): boolean {
  const shortcut = registerableKeyboardShortcut(action)
  const keyMatches =
    shortcut.code === undefined
      ? matchesLogicalKey(event, shortcut.key)
      : event.code === shortcut.code
  if (!keyMatches) return false
  // "Mod" is Command on macOS and Control elsewhere; an explicit Control or
  // Meta binding must match that exact key.
  if (shortcut.mod) {
    if (!(event.metaKey || event.ctrlKey)) return false
  } else if (
    !!shortcut.ctrl !== event.ctrlKey ||
    !!shortcut.meta !== event.metaKey
  ) {
    return false
  }
  if (!!shortcut.alt !== event.altKey) return false
  return !!shortcut.shift === event.shiftKey
}

/**
 * While the expanded live view covers the app, keystrokes must not reach the
 * UI hidden behind it: Escape minimizes to the orb, and global shortcuts such
 * as quick search are swallowed in the capture phase before their
 * document-level listeners run. Dialogs opened over the view (the approval
 * card) keep full keyboard control.
 */
export function installExpandedLiveKeyGuard(options: {
  overlay: () => HTMLElement | undefined
  onEscape: () => void
}): void {
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null
    const dialog = target?.closest('[role="dialog"], [role="alertdialog"]')
    if (dialog && dialog !== options.overlay()) return
    // Any other open dialog keeps the keyboard, even when focus has
    // wandered outside it: swallowing keys or pulling Tab back into this
    // view would strand that dialog.
    if (otherDialogOpen(options.overlay())) return
    if (matchesShortcut(event, "toggle-live-mode")) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopImmediatePropagation()
      options.onEscape()
      return
    }
    const modified = event.metaKey || event.ctrlKey || event.altKey
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey) {
      const overlay = options.overlay()
      if (overlay && trapTab(overlay, event.shiftKey)) event.preventDefault()
      return
    }
    if (!modified && OWN_KEYS.has(event.key)) return
    event.stopImmediatePropagation()
  }
  onSettled(() => {
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true })
    }
  })
}

function otherDialogOpen(overlay: HTMLElement | undefined): boolean {
  for (const dialog of document.querySelectorAll<HTMLElement>(
    '[role="dialog"], [role="alertdialog"]'
  )) {
    if (dialog === overlay) continue
    if (dialog.closest("[hidden], [aria-hidden='true']")) continue
    if (dialog.checkVisibility && !dialog.checkVisibility()) continue
    return true
  }
  return false
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Keep Tab inside the modal: wrap from the last control to the first (and
 * back with Shift+Tab), and pull focus back in if it has escaped. Returns
 * true when it moved focus itself.
 */
export function trapTab(overlay: HTMLElement, backwards: boolean): boolean {
  const focusables = Array.from(
    overlay.querySelectorAll<HTMLElement>(FOCUSABLE)
  ).filter((el) => !el.closest("[hidden], [inert], [aria-hidden='true']"))
  if (focusables.length === 0) return true
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement
  const inside = active instanceof Node && overlay.contains(active)
  if (!inside) {
    ;(backwards ? last : first).focus()
    return true
  }
  if (backwards && active === first) {
    last.focus()
    return true
  }
  if (!backwards && active === last) {
    first.focus()
    return true
  }
  return false
}

/**
 * Remember what had focus when the modal opened and hand it back when the
 * modal goes away, however it goes away (Escape, Minimize, a voice command or
 * the call ending). If that element is gone, fall back to `fallback()`.
 */
export function restoreFocusOnClose(fallback: () => HTMLElement | null): void {
  const previous =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  onCleanup(() => {
    requestAnimationFrame(() => {
      if (previous?.isConnected && previous !== document.body) {
        previous.focus()
        return
      }
      fallback()?.focus()
    })
  })
}

function mayMovePeek(record: MutationRecord): boolean {
  if (record.type === "childList") return true
  const target =
    record.target instanceof Element
      ? record.target
      : record.target.parentElement
  return !!target?.closest("#v2-top-drawer-root, .top-drawer-peek")
}

/**
 * Bottom edge (px) of any notification peek pinned to the top of the screen,
 * so the expanded view's status line is never drawn underneath a toast.
 */
export function useTopPeekClearance(): Accessor<number> {
  const [bottom, setBottom] = createSignal(0)
  const measure = () => {
    let max = 0
    for (const peek of document.querySelectorAll(".top-drawer-peek")) {
      const rect = peek.getBoundingClientRect()
      if (rect.height > 0 && rect.top < window.innerHeight / 2) {
        max = Math.max(max, rect.bottom)
      }
    }
    setBottom(Math.round(max))
  }
  onSettled(() => {
    measure()
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    // Peeks mount in the top-drawer portal (#v2-top-drawer-root), a lazily
    // created sibling of #modal-root under <body>, so watch the whole body.
    // This only runs while the expanded view is open, and each burst of
    // mutations costs one coalesced frame that reads the peeks' rects.
    // A mounted peek also grows when its text or classes change in place, so
    // those count too, but only inside the portal: the orb rewrites its own
    // styles every frame and must not force a layout read each time.
    const observer = new MutationObserver((records) => {
      if (records.some(mayMovePeek)) schedule()
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    })
    window.addEventListener("resize", schedule)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  })
  return bottom
}
