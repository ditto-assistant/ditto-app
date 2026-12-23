export interface CatalogPreviewEntry {
  id: string
  label: string
}

export interface CatalogPreviewListOptions<Entry extends CatalogPreviewEntry> {
  entries: readonly Entry[]
  mode: "both" | "desktop" | "mobile"
  previewURL: (entry: Entry) => string
  isDirect: (entry: Entry) => boolean
  prepareFrame: (
    iframe: HTMLIFrameElement,
    entry: Entry,
    wrapper: HTMLElement,
    direct: boolean
  ) => () => void
}

type Device = "desktop" | "mobile"
interface FrameSlot {
  device: Device
  width: number
  height: number
  wrapper: HTMLDivElement
  status: HTMLSpanElement
  dispose?: () => void
}
interface PreviewRow<Entry> {
  entry: Entry
  node: HTMLElement
  url: string
  direct: boolean
  frames: FrameSlot[]
  near: boolean
  mounted: boolean
}

let nextListId = 0
const MAX_ACTIVE_FRAMES = 6
const OVERSCAN = 800

/** All entries stay in document order; only nearby previews own app iframes. */
export function mountCatalogPreviewList<Entry extends CatalogPreviewEntry>(
  container: HTMLElement,
  options: CatalogPreviewListOptions<Entry>
): () => void {
  const doc = container.ownerDocument
  const win = doc.defaultView
  if (!win) return () => {}
  const view = win
  const scrollRoot = container.closest("main")
  const scrollTarget = scrollRoot ?? win
  const listId = ++nextListId
  const hadListClass = container.classList.contains("catalog-preview-list")
  const addedTabIndex = !!scrollRoot && !scrollRoot.hasAttribute("tabindex")
  const devices: Device[] =
    options.mode === "both" ? ["desktop", "mobile"] : [options.mode]
  const rowBudget = Math.max(1, Math.floor(MAX_ACTIVE_FRAMES / devices.length))
  const collator = new Intl.Collator("en", {
    sensitivity: "base",
    numeric: true,
  })
  const entries = [...options.entries].sort((a, b) =>
    collator.compare(a.label, b.label)
  )
  const rows: PreviewRow<Entry>[] = []
  const byNode = new Map<Element, PreviewRow<Entry>>()
  const fragment = doc.createDocumentFragment()
  let stopped = false
  let animationFrame: number | undefined
  let observer: IntersectionObserver | undefined

  container.classList.add("catalog-preview-list")
  if (addedTabIndex) scrollRoot!.tabIndex = 0

  function link(label: string, url: string, accessibleLabel: string) {
    const anchor = doc.createElement("a")
    anchor.textContent = label
    anchor.href = url
    anchor.target = "_blank"
    anchor.rel = "noopener noreferrer"
    anchor.setAttribute("aria-label", accessibleLabel)
    return anchor
  }

  for (const [index, entry] of entries.entries()) {
    const node = doc.createElement("section")
    node.className = "catalog-preview-row"
    node.dataset.entryId = entry.id
    const title = doc.createElement("h2")
    title.className = "catalog-preview-title"
    title.id = `catalog-preview-title-${listId}-${index}`
    node.setAttribute("aria-labelledby", title.id)
    const url = options.previewURL(entry)
    title.append(link(entry.label, url, `Open ${entry.label} preview`))
    node.append(title)
    const pairs = doc.createElement("div")
    pairs.className = "catalog-preview-pairs"
    pairs.dataset.mode = options.mode
    const frames: FrameSlot[] = []

    for (const device of devices) {
      const width = device === "desktop" ? 1440 : 390
      const height = device === "desktop" ? 900 : 844
      const deviceLabel = device === "desktop" ? "Desktop" : "Mobile"
      const section = doc.createElement("section")
      section.className = `catalog-preview-device ${device}`
      section.setAttribute("aria-label", `${entry.label} — ${deviceLabel}`)
      const heading = doc.createElement("div")
      heading.className = "catalog-preview-device-heading"
      const label = doc.createElement("span")
      label.textContent = deviceLabel
      heading.append(
        label,
        link(
          "Open preview ↗",
          url,
          `Open ${entry.label} ${deviceLabel} preview`
        )
      )
      const wrapper = doc.createElement("div")
      wrapper.className = "frame-wrap catalog-preview-frame"
      wrapper.dataset.device = device
      wrapper.dataset.width = String(width)
      wrapper.dataset.height = String(height)
      // The placeholder and mounted preview always have exactly the same box.
      Object.assign(wrapper.style, {
        position: "relative",
        width: "100%",
        height: "auto",
        minHeight: "0",
        aspectRatio: `${width} / ${height}`,
        overflow: "hidden",
      })
      const status = doc.createElement("span")
      status.className = "frame-status"
      wrapper.append(status)
      section.append(heading, wrapper)
      pairs.append(section)
      frames.push({ device, width, height, wrapper, status })
    }
    node.append(pairs)
    const row: PreviewRow<Entry> = {
      entry,
      node,
      url,
      direct: options.isDirect(entry),
      frames,
      near: false,
      mounted: false,
    }
    rows.push(row)
    byNode.set(node, row)
    fragment.append(node)
  }
  container.append(fragment)

  function mountRow(row: PreviewRow<Entry>) {
    if (stopped || row.mounted) return
    row.mounted = true
    row.node.dataset.previewMounted = "true"
    for (const slot of row.frames) {
      const iframe = doc.createElement("iframe")
      iframe.title = `${row.entry.label} — ${slot.device}`
      iframe.width = String(slot.width)
      iframe.height = String(slot.height)
      iframe.tabIndex = -1
      iframe.setAttribute("inert", "")
      iframe.setAttribute("aria-hidden", "true")
      iframe.loading = "eager"
      Object.assign(iframe.style, {
        position: "absolute",
        top: "0",
        left: "0",
        width: `${slot.width}px`,
        height: `${slot.height}px`,
        maxWidth: "none",
        border: "0",
        transformOrigin: "top left",
        pointerEvents: "none",
      })
      slot.status.textContent = "Loading"
      let released = false
      let prepareCleanup: (() => void) | undefined
      const scale = () => {
        if (!released) {
          iframe.style.transform = `scale(${slot.wrapper.clientWidth / slot.width})`
        }
      }
      const onLoad = () => {
        if (released || stopped) return
        prepareCleanup?.()
        prepareCleanup = undefined
        prepareCleanup = options.prepareFrame(
          iframe,
          row.entry,
          slot.wrapper,
          row.direct
        )
      }
      const onError = () => {
        if (!released) slot.status.textContent = "Unavailable"
      }
      iframe.addEventListener("load", onLoad)
      iframe.addEventListener("error", onError)
      const url = new URL(row.url, doc.baseURI)
      url.searchParams.set("passive", "1")
      iframe.src = url.href
      slot.wrapper.prepend(iframe)
      const resize = new ResizeObserver(scale)
      resize.observe(slot.wrapper)
      scale()
      slot.dispose = () => {
        if (released) return
        released = true
        resize.disconnect()
        iframe.removeEventListener("load", onLoad)
        iframe.removeEventListener("error", onError)
        try {
          prepareCleanup?.()
        } finally {
          prepareCleanup = undefined
          iframe.remove()
          slot.status.textContent = ""
        }
      }
    }
  }

  function unmountRow(row: PreviewRow<Entry>) {
    if (!row.mounted) return
    row.mounted = false
    delete row.node.dataset.previewMounted
    for (const slot of row.frames) {
      slot.dispose?.()
      slot.dispose = undefined
    }
  }

  function update() {
    animationFrame = undefined
    if (stopped) return
    const bounds = scrollRoot?.getBoundingClientRect()
    const top = bounds?.top ?? 0
    const bottom = bounds?.bottom ?? view.innerHeight
    const center = (top + bottom) / 2
    const candidates: {
      row: PreviewRow<Entry>
      distance: number
      center: number
    }[] = []
    for (const row of rows) {
      // IO supplies the shortlist; fallback still mounts only the viewport area.
      if (observer && !row.near) continue
      const rect = row.node.getBoundingClientRect()
      const distance = Math.max(top - rect.bottom, rect.top - bottom, 0)
      if (distance <= OVERSCAN) {
        candidates.push({
          row,
          distance,
          center: Math.abs((rect.top + rect.bottom) / 2 - center),
        })
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.center - b.center)
    const active = new Set(candidates.slice(0, rowBudget).map(({ row }) => row))
    // Dispose before mounting so the app-frame cap also holds during fast scrolls.
    for (const row of rows) {
      if (row.mounted && !active.has(row)) unmountRow(row)
    }
    for (const row of active) mountRow(row)
  }

  function scheduleUpdate() {
    if (!stopped && animationFrame === undefined) {
      animationFrame = view.requestAnimationFrame(update)
    }
  }

  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      (intersections) => {
        for (const intersection of intersections) {
          const row = byNode.get(intersection.target)
          if (row) row.near = intersection.isIntersecting
        }
        scheduleUpdate()
      },
      { root: scrollRoot, rootMargin: `${OVERSCAN}px 0px`, threshold: 0 }
    )
    for (const row of rows) observer.observe(row.node)
  }
  scrollTarget.addEventListener("scroll", scheduleUpdate, { passive: true })
  win.addEventListener("resize", scheduleUpdate, { passive: true })
  scheduleUpdate()

  return () => {
    if (stopped) return
    stopped = true
    observer?.disconnect()
    if (animationFrame !== undefined) win.cancelAnimationFrame(animationFrame)
    scrollTarget.removeEventListener("scroll", scheduleUpdate)
    win.removeEventListener("resize", scheduleUpdate)
    for (const row of rows) {
      unmountRow(row)
      row.node.remove()
    }
    byNode.clear()
    if (!hadListClass) container.classList.remove("catalog-preview-list")
    if (addedTabIndex && scrollRoot?.getAttribute("tabindex") === "0") {
      scrollRoot.removeAttribute("tabindex")
    }
  }
}
