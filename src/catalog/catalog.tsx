import { normalizeCatalogDevice } from "./catalogSelection"
import { createComponent, ErrorBoundary } from "solid-js"
import { render } from "solid-js/web"
import AssetIcon from "./AssetIcon"
import screensData from "./screens.json"
import elementContexts from "./element-contexts.json"
import elementsData from "./elements.json"
import assetsData from "./assets.json"
import elementIconAssets from "./element-icon-assets.json"
import { elementIconSource } from "./elementIconSource"
import fixtureIds from "./fixture-ids.json"
import { fontSample } from "./fontSamples"
import { normalizeCatalogTheme } from "./catalogTheme"
import { mountCatalogPreviewList } from "./CatalogPreviewList"

type Action = {
  selector?: string
  role?: string
  name?: string
  optional?: boolean
  textPrefix?: boolean
}
type Entry = {
  id: string
  label: string
  group: string
  source: string
  route?: string
  simulatorRoute?: string
  screenId?: string
  selector?: string
  line?: number
  endLine?: number
  type?: string
  kind?: string
  exportName?: string
  url?: string
  variants?: string[]
  fixture?: string
  capture?: string
  access?: string
  actions?: Action[]
}
type Tab = "screens" | "elements" | "assets"
const sets: Record<Tab, Entry[]> = {
  screens: screensData as Entry[],
  elements: elementsData as Entry[],
  assets: assetsData as Entry[],
}
const directElements = new Set(fixtureIds.elements)
const directScreens = new Set(fixtureIds.screens)
const iconSources = new Set(
  [...assetsData, ...elementIconAssets].map((entry) => entry.source)
)
const directIconElements = new Set(
  sets.elements
    .filter(
      (entry) =>
        entry.kind === "icon" && iconSources.has(elementIconSource(entry) || "")
    )
    .map((entry) => entry.id)
)
const initial = new URL(location.href).searchParams
let tab: Tab = (
  ["screens", "elements", "assets"].includes(initial.get("tab") || "")
    ? initial.get("tab")
    : "screens"
) as Tab
let selectedId = tab === "assets" ? initial.get("id") || "" : ""
let query = ""
let mode = normalizeCatalogDevice(initial.get("device"))
let theme = normalizeCatalogTheme(initial.get("theme"))
let cleanupPreviews: (() => void)[] = []
let cleanupIcons: (() => void)[] = []
const root = document.getElementById("catalog")!
const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!
  )
const assetURL = (entry: Entry) =>
  import.meta.env.PROD && !entry.url?.startsWith("data:")
    ? `/catalog-media/${entry.id}.${entry.source.split(".").pop()}`
    : (entry.url || "").replace(/^http:\/\/localhost:3000/, "")
function selected(): Entry | undefined {
  return sets[tab].find((e) => e.id === selectedId)
}
function filtered(): Entry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return sets[tab]
    .filter((e) =>
      terms.every((t) =>
        `${e.label} ${e.group} ${e.source} ${e.route || ""}`
          .toLowerCase()
          .includes(t)
      )
    )
    .sort((a, b) =>
      a.label.localeCompare(b.label, "en", {
        sensitivity: "base",
        numeric: true,
      })
    )
}
function updateURL() {
  if (tab !== "assets" || !sets[tab].some((entry) => entry.id === selectedId)) {
    selectedId = ""
  }
  const url = new URL(location.href)
  url.search = new URLSearchParams({
    tab,
    ...(selectedId ? { id: selectedId } : {}),
    device: mode,
    theme,
  }).toString()
  history.replaceState(null, "", url)
}
function clearPreviews() {
  cleanupPreviews.forEach((fn) => fn())
  cleanupPreviews = []
  cleanupIcons.forEach((fn) => fn())
  cleanupIcons = []
}
function screenFor(entry: Entry): Entry | undefined {
  return (
    [...sets.screens, ...elementContexts].find(
      (s) => s.id === entry.screenId
    ) ||
    [...sets.screens, ...elementContexts].find((s) => s.source === entry.source)
  )
}
function routeFor(entry: Entry): string {
  const screen = screenFor(entry)
  let route =
    entry.simulatorRoute ||
    screen?.simulatorRoute ||
    entry.route ||
    screen?.route
  if (!route) {
    const s = entry.source.toLowerCase()
    route = s.includes("whatsnew")
      ? "/settings/about"
      : s.includes("chat-message") || s.includes("sendmessage")
        ? "/chat/sim-history-long"
        : s.includes("model")
          ? "/ai/models"
          : s.includes("agent")
            ? "/ai/agents"
            : s.includes("memory") ||
                s.includes("subject") ||
                s.includes("personality")
              ? "/files/memories"
              : s.includes("connector")
                ? "/connections/apps"
                : s.includes("artifact") ||
                    s.includes("document") ||
                    s.includes("v2file")
                  ? "/files/docs?artifact=sim-artifact-markdown&owner=main"
                  : s.includes("settings")
                    ? "/settings/general"
                    : "/"
  }
  route = route
    .replace(/:threadId/g, "sim-history-long")
    .replace(/:artifactId/g, "sim-artifact-markdown")
    .replace(/:owner\b/g, "main")
    .replace(/:[a-zA-Z]+/g, "catalog-example")
  const url = new URL(route, location.origin)
  url.searchParams.set("snapshotTheme", theme)
  if (
    /login|signup|sign-up|reset-password|forgot-password|\/verify/.test(
      url.pathname
    )
  )
    url.searchParams.set("signedOut", "1")
  return url.pathname + url.search
}
function previewURL(entry: Entry): string {
  const params = new URLSearchParams({ id: entry.id, kind: tab, theme })
  if (
    tab === "assets" ||
    directElements.has(entry.id) ||
    directScreens.has(entry.id) ||
    directIconElements.has(entry.id)
  )
    return `/catalog-frame.html?${params}`
  const owner = screenFor(entry)
  if (tab === "elements" && owner && directScreens.has(owner.id))
    return `/catalog-frame.html?${new URLSearchParams({ id: owner.id, kind: "screens", theme })}`
  return `/catalog-app.html?${new URLSearchParams({ route: routeFor(entry), theme })}`
}
function shell() {
  root.classList.add("catalog-continuous")
  root.innerHTML = `<header><a class="brand" href="/catalog.html"><img src="/assets/brand-kit/svg/ditto-symbol-ink.svg" alt="Ditto">Catalog</a><nav class="tabs" role="tablist" aria-label="Catalog sections">${(["screens", "elements", "assets"] as Tab[]).map((t) => `<button role="tab" aria-selected="${t === tab}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}<span class="count">${sets[t].length.toLocaleString()}</span></button>`).join("")}</nav><label class="search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search catalog" aria-label="Search catalog" value="${esc(query)}"></label></header><div class="layout catalog-scroll-layout"><main tabindex="0" aria-label="Catalog list"></main></div>`
  root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((button) => {
    button.onclick = () => {
      clearPreviews()
      tab = button.dataset.tab as Tab
      query = ""
      selectedId = ""
      updateURL()
      shell()
    }
  })
  root.querySelector<HTMLInputElement>("input")!.oninput = (event) => {
    query = (event.target as HTMLInputElement).value
    selectedId = ""
    updateURL()
    renderMain()
    root.querySelector("main")!.scrollTop = 0
  }
  renderMain()
}
function choose(id: string) {
  selectedId = id
  updateURL()
  renderMain()
  root.querySelector("main")!.scrollTop = 0
}
function actions() {
  return `<div class="actions"><div class="device-modes" aria-label="Device layout">${["both", "desktop", "mobile"].map((v) => `<button data-mode="${v}" aria-pressed="${mode === v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join("")}</div><select aria-label="App theme"><option value="dark" ${theme === "dark" ? "selected" : ""}>Dark</option><option value="light" ${theme === "light" ? "selected" : ""}>Light</option></select><button data-refresh aria-label="Reload previews">↻</button></div>`
}
function bindActions() {
  root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(
    (b) =>
      (b.onclick = () => {
        mode = normalizeCatalogDevice(b.dataset.mode ?? null)
        updateURL()
        renderMain()
      })
  )
  const themeSelect = root.querySelector<HTMLSelectElement>(".actions select")
  if (themeSelect)
    themeSelect.onchange = (e) => {
      theme = normalizeCatalogTheme((e.target as HTMLSelectElement).value)
      updateURL()
      renderMain()
    }
  root
    .querySelector<HTMLButtonElement>("[data-refresh]")
    ?.addEventListener("click", renderMain)
}
function renderMain() {
  clearPreviews()
  const main = root.querySelector("main")!
  if (tab !== "assets") {
    const entries = filtered()
    main.innerHTML = `<div class="main-heading"><div><h1>${tab === "screens" ? "Screens" : "Elements"}</h1><div class="subline">${entries.length.toLocaleString()} items</div></div>${actions()}</div><div class="catalog-preview-list"></div>`
    bindActions()
    cleanupPreviews.push(
      mountCatalogPreviewList(
        main.querySelector<HTMLElement>(".catalog-preview-list")!,
        {
          entries,
          mode: mode as "both" | "desktop" | "mobile",
          previewURL,
          isDirect: (entry) =>
            directElements.has(entry.id) ||
            directScreens.has(entry.id) ||
            directIconElements.has(entry.id) ||
            directScreens.has(screenFor(entry)?.id || ""),
          prepareFrame,
        }
      )
    )
    return
  }
  if (tab === "assets" && !selectedId) {
    renderAssets(main)
    return
  }
  const entry = selected()
  if (!entry) {
    main.innerHTML = `<div class="empty">Select an item</div>`
    return
  }
  const url = previewURL(entry)
  const direct =
    tab === "assets" ||
    directElements.has(entry.id) ||
    directScreens.has(entry.id) ||
    directIconElements.has(entry.id) ||
    (tab === "elements" && directScreens.has(screenFor(entry)?.id || ""))
  main.innerHTML = `<div class="main-heading"><div>${tab === "assets" ? `<button class="viewer-back" data-grid>← Assets</button>` : ""}<h1>${esc(entry.label)}</h1><div class="subline"><span>${esc(entry.group)}</span><span class="badge">${direct ? "Component" : entry.capture === "context" ? "Context" : "App"}</span><span class="badge">Sample data</span></div></div>${actions()}</div><div class="pairs" data-mode="${esc(mode)}">${[
    "desktop",
    "mobile",
  ]
    .map((d) => {
      const width = d === "desktop" ? 1440 : 390,
        height = d === "desktop" ? 900 : 844
      return `<section class="device ${d}" aria-label="${d} preview"><div class="device-heading">${d === "desktop" ? "Desktop" : "Mobile"}<span>${width} × ${height}</span><a href="${esc(url)}" target="_blank" rel="noopener" aria-label="Open ${d} preview">↗</a></div><div class="frame-wrap" data-device="${d}" data-width="${width}" data-height="${height}"><iframe title="${esc(entry.label)} — ${d}" src="${esc(url)}" width="${width}" height="${height}" allow="clipboard-write"></iframe><span class="frame-status">Loading</span></div></section>`
    })
    .join(
      ""
    )}</div><div class="metadata"><span>${esc(entry.source)}${entry.line ? `:${entry.line}` : ""}</span>${entry.route ? `<span>${esc(entry.route)}</span>` : ""}${entry.variants ? `<span>${esc(entry.variants.join(" · "))}</span>` : ""}</div>`
  bindActions()
  root
    .querySelector<HTMLButtonElement>("[data-grid]")
    ?.addEventListener("click", () => {
      selectedId = ""
      updateURL()
      renderMain()
    })
  main.querySelectorAll<HTMLElement>(".frame-wrap").forEach((wrapper) => {
    const iframe = wrapper.querySelector("iframe")!
    const width = Number(wrapper.dataset.width)
    const height = Number(wrapper.dataset.height)
    const size = () => {
      const scale = wrapper.clientWidth / width
      wrapper.style.height = `${height * scale}px`
      iframe.style.transform = `scale(${scale})`
    }
    const resize = new ResizeObserver(size)
    resize.observe(wrapper)
    size()
    let frameCleanup: (() => void) | undefined
    cleanupPreviews.push(() => {
      resize.disconnect()
      frameCleanup?.()
      frameCleanup = undefined
    })
    iframe.onload = () => {
      if (!iframe.isConnected) return
      frameCleanup?.()
      frameCleanup = prepareFrame(iframe, entry, wrapper, direct)
    }
  })
}
function actionTarget(doc: Document, action: Action): HTMLElement | undefined {
  if (action.selector) {
    try {
      return doc.querySelector<HTMLElement>(action.selector) || undefined
    } catch {
      return
    }
  }
  const candidates = Array.from(
    doc.querySelectorAll<HTMLElement>(
      action.role === "menuitem"
        ? '[role="menuitem"], [role="menuitemradio"]'
        : action.role === "tab"
          ? '[role="tab"]'
          : 'button,[role="button"]'
    )
  )
  return candidates.find((e) => {
    const name = (e.getAttribute("aria-label") || e.textContent || "").trim()
    return action.textPrefix
      ? name.startsWith(action.name || "")
      : name === action.name
  })
}
function prepareFrame(
  iframe: HTMLIFrameElement,
  entry: Entry,
  wrapper: HTMLElement,
  direct: boolean
) {
  let stopped = false
  let step = 0
  let started = Date.now()
  let timer: number | undefined
  const status = wrapper.querySelector<HTMLElement>(".frame-status")!
  const screen = tab === "screens" ? entry : screenFor(entry)
  const inspectElement =
    tab === "elements" &&
    !directElements.has(entry.id) &&
    !directIconElements.has(entry.id)
  // A standalone parent fixture already opens its intended state.
  const pending = direct ? [] : screen?.actions || []
  const tick = () => {
    if (stopped) return
    const doc = iframe.contentDocument
    if (!doc) {
      status.textContent = "Unavailable"
      return
    }
    if (!doc.getElementById("catalog-clean")) {
      const style = doc.createElement("style")
      style.id = "catalog-clean"
      style.textContent =
        '[data-solid-pulse-panel],#solid-pulse-panel,button[title*="solid-pulse"],button[aria-label*="solid-pulse"],#solid-grab-root{display:none!important}'
      doc.head.append(style)
    }
    const previewError = doc.querySelector<HTMLElement>(
      "[data-catalog-error],.catalog-asset-error"
    )
    if (previewError) {
      status.textContent =
        previewError.textContent?.trim() || "Context required"
      return
    }
    const ready = doc.querySelector(
      "[data-catalog-ready],#main-content,.v2-auth-shell,.v2-onboarding,form,.main-surface"
    )
    const loading =
      doc.querySelector(".catalog-asset-loading") ||
      Array.from(doc.querySelectorAll(".catalog-context")).some(
        (node) => node.textContent?.trim() === "Loading"
      )
    if (direct && !inspectElement) {
      if (ready && !loading) {
        status.textContent = ""
        return
      }
      if (Date.now() - started > 15000) {
        status.textContent = "Preview still loading"
        return
      }
      timer = window.setTimeout(tick, 350)
      return
    }
    if (ready && step < pending.length) {
      const target = actionTarget(doc, pending[step])
      if (target && !target.hasAttribute("disabled")) {
        target.click()
        step++
        started = Date.now()
      } else if (pending[step].optional && Date.now() - started > 1800) {
        step++
      }
    }
    if (inspectElement && ready && !loading && step >= pending.length) {
      const sourceNodes = Array.from(
        doc.querySelectorAll<HTMLElement>("[data-solid-source]")
      )
      const sourceCandidates = sourceNodes.filter((e) => {
        const source = e.getAttribute("data-solid-source") || ""
        const parts = source.split(":")
        return (
          parts[0] === entry.source &&
          (!entry.line ||
            (Number(parts[1]) >= entry.line &&
              Number(parts[1]) <= (entry.endLine || entry.line)))
        )
      })
      // Parent fixtures can contain many identical generic rows. Prefer the
      // selected declaration's source range, not the first matching row class.
      let candidates: HTMLElement[] = direct ? sourceCandidates : []
      if (
        !candidates.length &&
        entry.selector &&
        (!direct || !sourceCandidates.length)
      ) {
        try {
          candidates = Array.from(
            doc.querySelectorAll<HTMLElement>(entry.selector)
          )
        } catch {}
      }
      if (!candidates.length) candidates = sourceCandidates
      const visible = candidates
        .filter((e) => {
          const r = e.getBoundingClientRect()
          return r.width > 0 && r.height > 0
        })
        .sort(
          (a, b) =>
            b.getBoundingClientRect().width * b.getBoundingClientRect().height -
            a.getBoundingClientRect().width * a.getBoundingClientRect().height
        )[0]
      if (visible) {
        visible.style.outline = "2px solid #26a6bc"
        visible.style.outlineOffset = "3px"
        // Keep source highlighting inside this preview; never scroll the catalog.
        for (
          let parent = visible.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          if (parent.scrollHeight <= parent.clientHeight) continue
          const overflow = doc.defaultView?.getComputedStyle(parent).overflowY
          if (
            parent !== doc.scrollingElement &&
            overflow !== "auto" &&
            overflow !== "scroll"
          )
            continue
          const targetBounds = visible.getBoundingClientRect()
          const parentBounds = parent.getBoundingClientRect()
          parent.scrollTop +=
            targetBounds.top -
            parentBounds.top -
            (parent.clientHeight - targetBounds.height) / 2
        }
        status.textContent = "Element in context"
        return
      }
    }
    if (ready && tab === "screens" && step >= pending.length) {
      status.textContent =
        entry.capture === "context" && !direct
          ? `${entry.access || "Selection"} required`
          : ""
      return
    }
    if (Date.now() - started > 15000) {
      status.textContent =
        tab === "elements"
          ? "Parent screen · selection required"
          : pending.length > step
            ? "Open from this screen"
            : entry.access || "Context"
      return
    }
    timer = window.setTimeout(tick, 350)
  }
  timer = window.setTimeout(tick, 350)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
function mountIcon(target: HTMLElement, entry: Entry, size: number) {
  const dispose = render(
    () =>
      createComponent(ErrorBoundary, {
        fallback: <span>Unavailable</span>,
        get children() {
          return createComponent(AssetIcon, {
            source: entry.source,
            size,
            variant: entry.variants?.[0],
          })
        },
      }),
    target
  )
  cleanupIcons.push(dispose)
}
function renderAssets(main: Element) {
  const entries = filtered()
  main.innerHTML = `<div class="main-heading"><div><h1>Assets</h1><div class="subline"></div></div><div class="actions"><select aria-label="App theme"><option value="light">Light</option><option value="dark">Dark</option></select></div></div><div class="asset-grid"></div>`
  main.querySelector<HTMLElement>(".subline")!.textContent =
    `${entries.length.toLocaleString()} items`
  main.querySelector<HTMLSelectElement>("select")!.value = theme
  const grid = main.querySelector<HTMLElement>(".asset-grid")!
  for (const entry of entries) {
    const card = document.createElement("button")
    card.className = "asset-card"
    card.dataset.asset = entry.id
    card.setAttribute("aria-label", `View ${entry.label}`)
    const pair = document.createElement("div")
    pair.className = `asset-pair ${theme}`
    for (const [index, device] of ["Desktop", "Mobile"].entries()) {
      const slot = document.createElement("div")
      slot.className = "asset-slot"
      const glyph = document.createElement("div")
      glyph.className = "glyph"
      glyph.dataset.glyph = entry.id
      glyph.dataset.size = String(index ? 24 : 32)
      if (entry.type === "svg" || entry.type === "image") {
        const img = document.createElement("img")
        img.src = assetURL(entry)
        img.alt = ""
        img.loading = "lazy"
        glyph.append(img)
      } else if (entry.type === "font") {
        const sample = document.createElement("span")
        sample.style.fontFamily = `catalog-${entry.id}`
        sample.style.fontSize = `${index ? 28 : 40}px`
        sample.textContent = fontSample(entry.source)
        glyph.append(sample)
      } else if (entry.type === "video" || entry.type === "audio") {
        glyph.textContent = entry.type === "video" ? "▶" : "♫"
      }
      const deviceLabel = document.createElement("span")
      deviceLabel.textContent = device
      slot.append(glyph, deviceLabel)
      pair.append(slot)
    }
    const label = document.createElement("div")
    label.className = "asset-label"
    const title = document.createElement("b")
    title.textContent = entry.label
    const type = document.createElement("small")
    type.textContent = entry.type || ""
    label.append(title, type)
    card.append(pair, label)
    card.onclick = () => choose(entry.id)
    grid.append(card)
  }
  bindActions()
  const observer = new IntersectionObserver((observed) => {
    for (const observedEntry of observed) {
      if (!observedEntry.isIntersecting) continue
      const node = observedEntry.target as HTMLElement
      observer.unobserve(node)
      const entry = sets.assets.find((e) => e.id === node.dataset.glyph)!
      if (entry.type === "icon")
        mountIcon(node, entry, Number(node.dataset.size))
      else if (entry.type === "font") {
        const font = new FontFace(
          `catalog-${entry.id}`,
          `url("${assetURL(entry)}")`
        )
        font
          .load()
          .then((f) => document.fonts.add(f))
          .catch(() => {})
      }
    }
  })
  main
    .querySelectorAll<HTMLElement>("[data-glyph]")
    .forEach((el) => observer.observe(el))
  cleanupPreviews.push(() => observer.disconnect())
}
window.addEventListener("popstate", () => {
  const p = new URL(location.href).searchParams
  tab = (
    ["screens", "elements", "assets"].includes(p.get("tab") || "")
      ? p.get("tab")
      : "screens"
  ) as Tab
  selectedId = p.get("id") || ""
  mode = normalizeCatalogDevice(p.get("device"))
  theme = normalizeCatalogTheme(p.get("theme"))
  query = ""
  updateURL()
  shell()
})
updateURL()
shell()
