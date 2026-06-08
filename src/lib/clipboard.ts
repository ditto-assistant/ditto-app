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
 * on phones. This helper tries the modern API first and falls back to a hidden
 * `<textarea>` + `document.execCommand("copy")`, which still works in mobile
 * WebViews and insecure contexts.
 *
 * @returns true if the text was copied, false if every strategy failed.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false

  // Strategy 1: async Clipboard API (preferred where supported).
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

  // Strategy 2: legacy execCommand fallback.
  return legacyCopy(text)
}

function legacyCopy(text: string): boolean {
  if (typeof document === "undefined") return false

  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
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
  // iOS WebViews need a contentEditable, selectable range to allow the copy.
  textarea.contentEditable = "true"

  document.body.appendChild(textarea)

  try {
    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(textarea)
    selection?.removeAllRanges()
    selection?.addRange(range)
    textarea.setSelectionRange(0, text.length)
    textarea.focus()
    textarea.select()

    const ok = document.execCommand("copy")
    selection?.removeAllRanges()
    return ok
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}
