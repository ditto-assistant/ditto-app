import { createSignal } from "solid-js"

export const [topDrawerHeaderBusy, setTopDrawerHeaderBusy] = createSignal(false)

const [dialogCount, setDialogCount] = createSignal(0)
export const topDrawerDialogOpen = () => dialogCount() > 0

const dialogSlots: symbol[] = []
const [activeDialogSlot, setActiveDialogSlot] = createSignal<symbol | null>(
  null
)

/** One visible dialog. Explicit child decisions suspend their parent until resolved. */
export function createTopDrawerDialogSlot() {
  const id = Symbol("top-drawer-dialog")
  let requested = false
  return {
    isActive: () => activeDialogSlot() === id,
    request: (priority = false) => {
      if (requested) return
      requested = true
      if (priority) dialogSlots.unshift(id)
      else dialogSlots.push(id)
      setActiveDialogSlot(dialogSlots[0] ?? null)
    },
    release: () => {
      if (!requested) return
      requested = false
      const index = dialogSlots.indexOf(id)
      if (index !== -1) dialogSlots.splice(index, 1)
      setActiveDialogSlot(dialogSlots[0] ?? null)
    },
  }
}

/** All feedback shares the header's edge, including routes without a shell. */
export function getTopDrawerPortalRoot(): HTMLElement {
  let root = document.getElementById("v2-top-drawer-root")
  if (!root) {
    root = document.createElement("div")
    root.id = "v2-top-drawer-root"
    root.className = "portal-scope"
    root.setAttribute("data-modal-interactive-overlay-root", "true")
    document.body.appendChild(root)
  }
  return root
}

export function acquireTopDrawerDialog(): () => void {
  setDialogCount((count) => count + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    setDialogCount((count) => Math.max(0, count - 1))
  }
}

/** Measures chrome only; never moves or remounts the content underneath. */
export function observeTopDrawerGeometry(): () => void {
  const root = getTopDrawerPortalRoot()
  // An existing portal can survive a hot reload. Remove paint tokens copied by
  // the old observer; .portal-scope already follows the selected live theme.
  // Header-specific palettes (for example Vermilion's coral chrome) must not
  // become the notification/dialog surface palette.
  for (const property of Array.from(root.style)) {
    if (property.startsWith("--app-") || property.startsWith("--ditto-"))
      root.style.removeProperty(property)
  }
  let header: HTMLElement | null = null
  let frame = 0
  const measure = () => {
    frame = 0
    const next = document.querySelector<HTMLElement>(".shell-header")
    if (header !== next) {
      if (header) resize.unobserve(header)
      header = next
      if (header) resize.observe(header)
    }
    const rect = header?.getBoundingClientRect()
    const viewport = window.visualViewport
    const left = rect ? rect.left : 12
    const top = rect ? rect.bottom - 1 : (viewport?.offsetTop ?? 0) + 12
    const width = rect?.width ?? window.innerWidth - 24
    root.style.setProperty("--drawer-left", `${left}px`)
    root.style.setProperty("--drawer-top", `${top}px`)
    root.style.setProperty("--drawer-width", `${width}px`)
    // Keep a readable message column beside actions, even with a wide sidebar.
    root.dataset.layout = width >= 640 ? "wide" : "stacked"
    root.style.setProperty(
      "--drawer-available-height",
      `${Math.max(120, (viewport?.height ?? window.innerHeight) - top - 16)}px`
    )
    root.dataset.attached = rect ? "true" : "false"
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  const resize = new ResizeObserver(schedule)
  const observer = new MutationObserver((records) => {
    // Most mutations are transcript or sidebar rows. Those cannot move the
    // header, and measuring after each batch forces a layout of the whole app.
    // ResizeObserver handles the header's own size; keep watching changes to
    // its ancestors and replacement/removal of the header itself.
    if (
      document.querySelector(".shell-header") !== header ||
      records.some(({ target }) => header !== null && target.contains(header))
    )
      schedule()
  })
  const app = document.getElementById("root")
  if (app) observer.observe(app, { childList: true, subtree: true })
  const theme = new MutationObserver(schedule)
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      "class",
      "style",
      "data-theme",
      "data-ditto-theme",
      "data-ditto-mode",
    ],
  })
  window.addEventListener("resize", schedule)
  window.visualViewport?.addEventListener("resize", schedule)
  window.visualViewport?.addEventListener("scroll", schedule)
  measure()
  return () => {
    if (frame) cancelAnimationFrame(frame)
    resize.disconnect()
    observer.disconnect()
    theme.disconnect()
    window.removeEventListener("resize", schedule)
    window.visualViewport?.removeEventListener("resize", schedule)
    window.visualViewport?.removeEventListener("scroll", schedule)
  }
}
