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

/** All feedback shares one top edge, including routes without a shell. */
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

/** At this height, a form that also makes room for the composer has none left. */
const SHORT_VIEWPORT_PX = 500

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
  let composer: HTMLElement | null = null
  let frame = 0
  const measure = () => {
    frame = 0
    const next = document.querySelector<HTMLElement>(".shell-header")
    if (header !== next) {
      if (header) resize.unobserve(header)
      header = next
      if (header) resize.observe(header)
    }
    const nextComposer = document.querySelector<HTMLElement>(
      ".composer-shell-root"
    )
    if (composer !== nextComposer) {
      if (composer) resize.unobserve(composer)
      composer = nextComposer
      if (composer) resize.observe(composer)
    }
    const rect = header?.getBoundingClientRect()
    const viewport = window.visualViewport
    const viewportTop = viewport?.offsetTop ?? 0
    const viewportBottom =
      viewportTop + (viewport?.height ?? window.innerHeight)
    const left = rect ? rect.left : 12
    // The desktop bar is clear, so a drawer hung from its lower edge would show
    // the chat above it. There it comes down from the window's edge, over the bar.
    const fromWindowEdge = header?.dataset.device === "desktop"
    const top = !rect
      ? viewportTop + 12
      : fromWindowEdge
        ? rect.top
        : rect.bottom - 1
    const width = rect?.width ?? window.innerWidth - 24
    const composerRect = composer?.getBoundingClientRect()
    const composerBottomDocked =
      !!composerRect &&
      composerRect.height > 0 &&
      viewportBottom - composerRect.bottom < 160 &&
      composerRect.bottom > viewportTop &&
      composerRect.top < viewportBottom &&
      composerRect.right > left &&
      composerRect.left < left + width
    const availableBottom = composerBottomDocked
      ? Math.min(
          viewportBottom - 16,
          Math.max(composerRect.top, viewportTop) - 12
        )
      : viewportBottom - 16
    root.style.setProperty("--drawer-left", `${left}px`)
    root.style.setProperty("--drawer-top", `${top}px`)
    root.style.setProperty("--drawer-width", `${width}px`)
    // Keep a readable message column beside actions, even with a wide sidebar.
    root.dataset.layout = width >= 640 ? "wide" : "stacked"
    const minAvailable = composerBottomDocked ? 0 : 120
    root.style.setProperty(
      "--drawer-available-height",
      `${Math.max(minAvailable, Math.round(availableBottom - top))}px`
    )
    // For a form that blocks the page: it may cover the composer, which can't be
    // used until the form closes. Uses the visual viewport, so an on-screen
    // keyboard counts as well as a zoomed page.
    root.style.setProperty(
      "--drawer-form-height",
      `${Math.max(120, Math.round(viewportBottom - 16 - top))}px`
    )
    root.dataset.short = String(
      viewportBottom - viewportTop <= SHORT_VIEWPORT_PX
    )
    root.dataset.attached = rect ? "true" : "false"
    root.dataset.edge = fromWindowEdge ? "window" : "header"
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  const resize = new ResizeObserver(schedule)
  // A transcript replacement can dirty layout for thousands of nodes.
  // Do not synchronously measure it for an empty drawer. Portal insertion
  // schedules a fresh measurement even if the shell changed while hidden.
  const { dataset } = document.documentElement
  // app.css squares the header's corners under an open drawer. A mark here
  // spares it a `body:has()` rule, which every page change would re-run.
  const markOpen = () => {
    const open = root.querySelector(
      ".top-drawer-peek, .top-drawer-dialog:not([hidden])"
    )
    if (!open) delete dataset.topDrawerOpen
    else dataset.topDrawerOpen = "true"
  }
  const observer = new MutationObserver(() => {
    markOpen()
    if (
      root.querySelector(
        ':is(.top-drawer-peek, .top-drawer-backdrop, [role=dialog], [role=alertdialog]):not([inert], [hidden], [aria-hidden="true"])'
      )
    )
      schedule()
  })
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributeFilter: ["inert", "hidden", "aria-hidden", "class"],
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
  markOpen()
  return () => {
    delete dataset.topDrawerOpen
    if (frame) cancelAnimationFrame(frame)
    resize.disconnect()
    observer.disconnect()
    theme.disconnect()
    window.removeEventListener("resize", schedule)
    window.visualViewport?.removeEventListener("resize", schedule)
    window.visualViewport?.removeEventListener("scroll", schedule)
  }
}
