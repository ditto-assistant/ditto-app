/**
 * Lay `overlay` out exactly like `textarea`'s text, so text painted in the
 * overlay wraps where the textarea wraps and the native caret lands on it.
 *
 * Everything that decides where a line breaks is read from the textarea's
 * computed style rather than restated in CSS: the composer has a different
 * padding and line height in every shell, and a copy that drifts by one pixel
 * of width moves a word, and every word after it, to another line. The one
 * thing computed style does not report is the scrollbar. A classic scrollbar
 * (Windows, or macOS set to always show them) narrows the textarea's text
 * while the overlay, which never scrolls itself, keeps the full width, so its
 * width is added to the overlay's right padding.
 *
 * Both elements must share an offset parent; the overlay is placed over the
 * textarea's border box.
 */
export function syncTextareaOverlay(
  textarea: HTMLTextAreaElement,
  overlay: HTMLElement
): void {
  const style = getComputedStyle(textarea)
  for (const property of TYPOGRAPHY)
    overlay.style.setProperty(property, style.getPropertyValue(property))
  const borderLeft = parseFloat(style.borderLeftWidth) || 0
  const borderRight = parseFloat(style.borderRightWidth) || 0
  overlay.style.boxSizing = "border-box"
  overlay.style.borderStyle = "solid"
  overlay.style.borderColor = "transparent"
  overlay.style.borderWidth = style.borderWidth
  overlay.style.paddingTop = style.paddingTop
  overlay.style.paddingBottom = style.paddingBottom
  overlay.style.paddingLeft = style.paddingLeft
  const scrollbar = Math.max(
    0,
    textarea.offsetWidth - textarea.clientWidth - borderLeft - borderRight
  )
  overlay.style.paddingRight = `${(parseFloat(style.paddingRight) || 0) + scrollbar}px`
  overlay.style.top = `${textarea.offsetTop}px`
  overlay.style.left = `${textarea.offsetLeft}px`
  overlay.style.width = `${textarea.offsetWidth}px`
  overlay.style.height = `${textarea.offsetHeight}px`
}

const TYPOGRAPHY = [
  "direction",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-variation-settings",
  "font-weight",
  "hyphens",
  "letter-spacing",
  "line-height",
  "overflow-wrap",
  "tab-size",
  "text-indent",
  "text-rendering",
  "text-transform",
  "white-space",
  "word-break",
  "word-spacing",
] as const
