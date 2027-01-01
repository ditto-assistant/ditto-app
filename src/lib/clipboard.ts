import { Capacitor } from "@capacitor/core"
import { Clipboard } from "@capacitor/clipboard"

/**
 * Robust clipboard copy.
 *
 * The async Clipboard API (`navigator.clipboard.writeText`) is unavailable or
 * rejects in several mobile contexts we ship to:
 *  - native Capacitor WebViews (iOS/Android) where the API can be missing or
 *    permission-gated,
 *  - insecure / non-HTTPS contexts,
 *  - when the document is not focused.
 *
 * Calling it directly (as our copy buttons used to) makes "Copy" silently fail
 * on phones. This helper prefers the native `@capacitor/clipboard` plugin when
 * running inside a Capacitor WebView (the durable fix for iOS/Android), then
 * tries the modern web API, and finally falls back to a hidden `<textarea>` +
 * `document.execCommand("copy")`, which still works in older WebViews and
 * insecure contexts.
 *
 * Never throws — callers can rely on the boolean result alone.
 *
 * Pass `unprompted` for a copy that no click asked for: it skips the fallback
 * that briefly moves the focus, which would interrupt someone who is typing.
 *
 * @returns true if the text was copied (or there was nothing to copy),
 *          false if every strategy failed.
 */
export async function copyTextToClipboard(
  text: string,
  options: { unprompted?: boolean } = {}
): Promise<boolean> {
  // Nothing to copy is a successful no-op, not a failure — callers surface
  // `false` to the user as a copy error.
  if (!text) return true

  // Strategy 1: native Capacitor Clipboard plugin. On iOS/Android WebViews the
  // async web Clipboard API is frequently missing or permission-gated, so the
  // native bridge is the reliable path. Web/PWA skips straight to strategy 2.
  if (Capacitor.isNativePlatform()) {
    try {
      await Clipboard.write({ string: text })
      return true
    } catch {
      // Fall through to the web strategies below.
    }
  }

  // Strategy 2: async Clipboard API (preferred where supported).
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy path below — common on mobile WebViews.
  }

  // Strategy 3: legacy execCommand fallback.
  return options.unprompted ? false : legacyCopy(text)
}

function legacyCopy(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false

  let textarea: HTMLTextAreaElement | null = null
  // The fallback has to select the hidden textarea, which clobbers whatever
  // the user had selected or focused. Snapshot both and restore afterwards.
  const previousActiveElement =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  const selection = window.getSelection()
  const previousRanges: Range[] = []
  if (selection) {
    for (let i = 0; i < selection.rangeCount; i++) {
      previousRanges.push(selection.getRangeAt(i))
    }
  }

  try {
    textarea = document.createElement("textarea")
    textarea.value = text
    // readonly prevents the iOS keyboard from flashing open on focus.
    textarea.setAttribute("readonly", "")
    // This brief focus move must not dismiss the surface being copied from.
    textarea.setAttribute("data-clipboard-fallback", "")
    // Keep it visually hidden but still selectable on mobile.
    textarea.style.position = "fixed"
    textarea.style.top = "0"
    textarea.style.left = "0"
    textarea.style.width = "1px"
    textarea.style.height = "1px"
    textarea.style.padding = "0"
    textarea.style.border = "none"
    textarea.style.outline = "none"
    textarea.style.boxShadow = "none"
    textarea.style.background = "transparent"
    textarea.style.opacity = "0"

    document.body.appendChild(textarea)

    // iOS WebKit requires a real selected range on a contentEditable element,
    // not just .select() — combined with readonly this selects without
    // opening the keyboard.
    textarea.setAttribute("contenteditable", "true")
    const range = document.createRange()
    range.selectNodeContents(textarea)
    selection?.removeAllRanges()
    selection?.addRange(range)
    textarea.setSelectionRange(0, text.length)
    textarea.focus()
    textarea.select()

    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    if (textarea?.parentNode) {
      textarea.parentNode.removeChild(textarea)
    }
    try {
      selection?.removeAllRanges()
      for (const range of previousRanges) {
        selection?.addRange(range)
      }
      previousActiveElement?.focus({ preventScroll: true })
    } catch {
      // Restoring selection/focus is best-effort.
    }
  }
}
