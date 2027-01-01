/**
 * Keeps a tap inside an inline HTML file inside that file.
 *
 * A `srcdoc` frame resolves links against the app's own address, so `#label-2`
 * (on text or on an SVG) is not a jump within the page: it loads the app into
 * the frame, and the reader is left with a blank page that can't scroll. The
 * same goes for a relative link and for a form with no address (FB-31).
 *
 * This runs inside the sandboxed frame, after the page's own handlers, and
 * only where the page did not handle the event itself.
 */
function keepTapsInPage() {
  // A page that sets its own base address resolves its links against that.
  const hasOwnBase = () => !!document.querySelector("base[href]")
  const absolute = (value: string) => {
    try {
      return new URL(value)
    } catch {
      return null
    }
  }
  window.addEventListener("click", (event) => {
    if (event.defaultPrevented) return
    const link = event
      .composedPath()
      .find(
        (node): node is Element =>
          node instanceof Element &&
          node.matches("a, area") &&
          (node.hasAttribute("href") || node.hasAttribute("xlink:href"))
      )
    if (!link) return
    const href = (
      link.getAttribute("href") ??
      link.getAttribute("xlink:href") ??
      ""
    ).trim()
    if (href.startsWith("#")) {
      event.preventDefault()
      // Replacing keeps Back on the app, and still applies `:target` styles.
      location.replace(`about:srcdoc${href}`)
      return
    }
    const url = absolute(href)
    if (!url) {
      if (!hasOwnBase()) event.preventDefault()
      return
    }
    // Most sites refuse to load in a frame, so a web link opens outside it.
    if (/^https?:$/.test(url.protocol) && !link.getAttribute("target")) {
      link.setAttribute("target", "_blank")
      link.setAttribute("rel", "noopener noreferrer")
    }
  })
  window.addEventListener("submit", (event) => {
    if (event.defaultPrevented || hasOwnBase()) return
    const action =
      (event as SubmitEvent).submitter?.getAttribute("formaction") ??
      (event.target as Element).getAttribute("action") ??
      ""
    if (!absolute(action)) event.preventDefault()
  })
}

/**
 * The `srcdoc` for a stored HTML file. The script goes last, so the page's
 * doctype still comes first and its own markup is unchanged.
 */
export const htmlFrameDocument = (html: string): string =>
  html ? `${html}\n<script>(${keepTapsInPage.toString()})()</script>` : ""
