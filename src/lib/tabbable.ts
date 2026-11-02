/*
 * Tabbable-element helpers, ported from @kobalte/utils 0.9.1 (MIT), which in
 * turn adapts Ariakit (MIT) and React Spectrum (Apache-2.0). Kobalte 2 no
 * longer exports them.
 */

const focusableElements = [
  "input:not([type='hidden']):not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
  "a[href]",
  "area[href]",
  "[tabindex]",
  "iframe",
  "object",
  "embed",
  "audio[controls]",
  "video[controls]",
  "[contenteditable]:not([contenteditable='false'])",
]

const FOCUSABLE_ELEMENT_SELECTOR = `${focusableElements.join(
  ":not([hidden]),"
)},[tabindex]:not([disabled]):not([hidden])`

/** Returns all the tabbable elements in `container`, descending into frames. */
export function getAllTabbableIn(
  container: HTMLElement,
  includeContainer?: boolean
): HTMLElement[] {
  const tabbable = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_ELEMENT_SELECTOR)
  ).filter(isTabbable)
  if (includeContainer && isTabbable(container)) tabbable.unshift(container)
  return tabbable.flatMap((element) =>
    element.tagName === "IFRAME" &&
    (element as HTMLIFrameElement).contentDocument
      ? getAllTabbableIn(
          (element as HTMLIFrameElement).contentDocument!.body,
          false
        )
      : [element]
  )
}

function isTabbable(element: Element): element is HTMLElement {
  return (
    element.matches(FOCUSABLE_ELEMENT_SELECTOR) &&
    isElementVisible(element) &&
    Number.parseInt(element.getAttribute("tabindex") || "0", 10) >= 0
  )
}

/** Whether `element` and its ancestors are displayed and not `hidden`. */
export function isElementVisible(
  element: Element,
  childElement?: Element
): boolean {
  return (
    element.nodeName !== "#comment" &&
    isStyleVisible(element) &&
    isAttributeVisible(element, childElement) &&
    (!element.parentElement || isElementVisible(element.parentElement, element))
  )
}

function isStyleVisible(element: Element) {
  if (!(element instanceof HTMLElement) && !(element instanceof SVGElement)) {
    return false
  }
  const { display, visibility } = element.style
  if (
    display === "none" ||
    visibility === "hidden" ||
    visibility === "collapse"
  )
    return false
  const view = element.ownerDocument.defaultView
  if (!view) return true
  const computed = view.getComputedStyle(element)
  return (
    computed.display !== "none" &&
    computed.visibility !== "hidden" &&
    computed.visibility !== "collapse"
  )
}

function isAttributeVisible(element: Element, childElement?: Element) {
  return (
    !element.hasAttribute("hidden") &&
    (element.nodeName === "DETAILS" &&
    childElement &&
    childElement.nodeName !== "SUMMARY"
      ? element.hasAttribute("open")
      : true)
  )
}
