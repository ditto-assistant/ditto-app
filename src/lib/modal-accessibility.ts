const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",")

const APP_ROOT_LOCK_ATTR = "data-modal-root-lock-count"

function isFocusable(element: HTMLElement) {
  const style = window.getComputedStyle(element)
  return (
    !element.hasAttribute("disabled") &&
    element.getAttribute("aria-hidden") !== "true" &&
    style.display !== "none" &&
    style.visibility !== "hidden"
  )
}

export function getFocusableElements(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(isFocusable)
}

export function isTopmostModalElement(element: HTMLElement) {
  const modalElements = Array.from(
    document.querySelectorAll<HTMLElement>("[data-modal-root='true']")
  )

  if (modalElements.length === 0) return true

  const topmostElement = modalElements.reduce((topmost, current) => {
    const topmostZIndex = Number(topmost.dataset.modalZIndex || 0)
    const currentZIndex = Number(current.dataset.modalZIndex || 0)
    return currentZIndex >= topmostZIndex ? current : topmost
  })

  return topmostElement === element
}

export function lockAppRootForModal() {
  const appRoot = document.getElementById("root")
  const body = document.body

  if (!appRoot) return () => {}

  const currentCount = Number(body.getAttribute(APP_ROOT_LOCK_ATTR) || "0")
  const inertRoot = appRoot as HTMLElement & { inert?: boolean }

  if (currentCount === 0) {
    appRoot.setAttribute("aria-hidden", "true")
    inertRoot.inert = true
  }

  body.setAttribute(APP_ROOT_LOCK_ATTR, String(currentCount + 1))

  return () => {
    const nextCount = Math.max(
      0,
      Number(body.getAttribute(APP_ROOT_LOCK_ATTR) || "0") - 1
    )

    if (nextCount === 0) {
      body.removeAttribute(APP_ROOT_LOCK_ATTR)
      appRoot.removeAttribute("aria-hidden")
      inertRoot.inert = false
      return
    }

    body.setAttribute(APP_ROOT_LOCK_ATTR, String(nextCount))
  }
}
