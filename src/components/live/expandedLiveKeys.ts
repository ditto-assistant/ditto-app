import { type Accessor, createSignal, onCleanup, onMount } from "solid-js"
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

export function matchesShortcut(
  event: KeyboardEvent,
  action: KeyboardShortcutAction
): boolean {
  const shortcut = registerableKeyboardShortcut(action)
  const key = shortcut.key.toLowerCase()
  // Option/Alt changes event.key on macOS (Alt+L types "¬"), so fall back to
  // the physical key for letters and digits.
  const code = /^[a-z]$/.test(key)
    ? `Key${key.toUpperCase()}`
    : /^[0-9]$/.test(key)
      ? `Digit${key}`
      : undefined
  const keyMatches =
    event.key.toLowerCase() === key ||
    (code !== undefined && event.code === code)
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
    if (document.querySelector('[role="alertdialog"]')) return
    if (matchesShortcut(event, "toggle-live-mode")) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopImmediatePropagation()
      options.onEscape()
      return
    }
    const modified = event.metaKey || event.ctrlKey || event.altKey
    if (!modified && OWN_KEYS.has(event.key)) return
    event.stopImmediatePropagation()
  }
  onMount(() => {
    window.addEventListener("keydown", onKeyDown, { capture: true })
    onCleanup(() =>
      window.removeEventListener("keydown", onKeyDown, { capture: true })
    )
  })
}

/**
 * Bottom edge (px) of any notification peek pinned to the top of the screen,
 * so the expanded view's status line is never drawn underneath a toast.
 */
export function useTopPeekClearance(): Accessor<number> {
  const [bottom, setBottom] = createSignal(0)
  const measure = () => {
    let max = 0
    for (const peek of document.querySelectorAll(".v2-top-drawer-peek")) {
      const rect = peek.getBoundingClientRect()
      if (rect.height > 0 && rect.top < window.innerHeight / 2) {
        max = Math.max(max, rect.bottom)
      }
    }
    setBottom(Math.round(max))
  }
  onMount(() => {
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
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener("resize", schedule)
    onCleanup(() => {
      observer.disconnect()
      window.removeEventListener("resize", schedule)
      if (frame) cancelAnimationFrame(frame)
    })
  })
  return bottom
}
