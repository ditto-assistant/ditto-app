// The list and map share a single public snapshot. Keep the interactive
// renderer off the initial load, including for viewers with no WebGL.
const host = document.getElementById("public-space-graph")
const page = document.querySelector(".space-page")
const notes = document.getElementById("space-notes")
const status = document.getElementById("public-graph-status")
const retry = document.getElementById("public-graph-retry")
const buttons = document.querySelectorAll("[data-view-choice]")
const narrow = matchMedia("(max-width: 799px)")
let data, request, dispose, loading, chosen
let search, searchTimer
let mode = "notes"
let chat = false

// The server sends the newest notes and the total. Older servers send every
// note and no total.
const totalOf = (snapshot) => snapshot.total ?? snapshot.nodes.length
const isPartial = (snapshot) => totalOf(snapshot) > snapshot.nodes.length
function readyText() {
  if (!data?.nodes.length) return "No public items yet."
  if (!isPartial(data)) return ""
  const shown = data.nodes.length.toLocaleString("en")
  const total = totalOf(data).toLocaleString("en")
  return mode === "map"
    ? `Showing the newest ${shown} of ${total} notes.`
    : `Showing the newest ${shown} of ${total} notes. Search covers all of them.`
}

export function enableChat(enabled) {
  chat = enabled
  page.dataset.chat = String(enabled)
  update()
}

function update() {
  const view =
    narrow.matches && chat && (!chosen || chosen === "ask") ? "ask" : mode
  page.dataset.view = view
  for (const button of buttons) {
    button.hidden =
      button.dataset.viewChoice === "ask" && !(chat && narrow.matches)
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.viewChoice === view)
    )
  }
  notes.hidden = view !== "notes" || !data?.nodes.length
  host.hidden = view !== "map" || !data?.nodes.length
  if (!host.hidden && !dispose) void mount(data)
  else if (data?.nodes.length && retry.hidden) status.textContent = readyText()
}

function ensureRenderer(reload = false) {
  if (window.DittoSpaceGraph) return
  if (loading) return loading
  const src = new URL(host.dataset.renderer, location.href)
  if (
    src.origin !== location.origin ||
    src.pathname !== "/assets/space-graph.js"
  )
    throw new Error("Unexpected graph asset")
  if (reload) src.searchParams.set("retry", Date.now().toString())
  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = src.href
    script.onload = () => (window.DittoSpaceGraph ? resolve() : reject())
    script.onerror = reject
    document.head.append(script)
  }).finally(() => {
    loading = undefined
  })
  return loading
}

let mounting
async function mount(snapshot) {
  if (mounting === snapshot) return
  mounting = snapshot
  try {
    status.textContent = "Loading map…"
    try {
      await ensureRenderer()
    } catch {
      await ensureRenderer(true)
    }
    if (snapshot !== data || host.hidden || dispose) return
    dispose = window.DittoSpaceGraph.mount(host, data)
    status.textContent = readyText()
  } catch {
    if (snapshot !== data || host.hidden) return
    host.hidden = true
    status.textContent = "Map unavailable. Try again or browse Notes."
    retry.hidden = false
  } finally {
    if (mounting === snapshot) mounting = undefined
  }
}

const input = notes.querySelector("input")
const sharedFiles = document.getElementById("shared-files")
// Keep the SSR list when the graph is unavailable or omits a file.
// For matching files, use its display type and date instead of wire enums.
const fileRows = Array.from(sharedFiles?.querySelectorAll("li") ?? [])
function reconcileFiles(snapshot) {
  if (!sharedFiles) return
  const urls = new Set(snapshot?.nodes.map((node) => node.url))
  for (const row of fileRows) row.hidden = urls.has(row.querySelector("a").href)
  sharedFiles.hidden = fileRows.every((row) => row.hidden)
}
const fileDetails = new Map(
  fileRows.map((row) => [
    row.querySelector("a").href,
    row.querySelector("div").textContent,
  ])
)
const readGraph = async (signal, query) => {
  const params = new URLSearchParams({ handle: host.dataset.handle })
  if (query) params.set("q", query)
  const response = await fetch("/api/public/graph?" + params, {
    signal,
    cache: "no-store",
    credentials: "omit",
  })
  if (!response.ok) throw new Error()
  return response.json()
}
const empty = notes.querySelector("p")
function stopSearch() {
  clearTimeout(searchTimer)
  search?.abort()
  search = undefined
}
// Show matches from the loaded notes at once. When older notes were left out,
// ask the server, which searches the whole Space.
function filter() {
  stopSearch()
  const query = input.value.trim().toLowerCase()
  const matches = (data?.nodes ?? []).filter((node) =>
    (node.title + " " + (node.description ?? "")).toLowerCase().includes(query)
  )
  showNotes(matches)
  empty.textContent = "No matching notes."
  if (!query || !data || !isPartial(data)) return
  if (!matches.length) empty.textContent = "Searching…"
  const { signal } = (search = new AbortController())
  searchTimer = setTimeout(async () => {
    try {
      const found = await readGraph(signal, query)
      if (signal.aborted) return
      showNotes(found.nodes)
      empty.textContent = "No matching notes."
      if (isPartial(found)) {
        empty.textContent = `Showing the newest ${found.nodes.length.toLocaleString("en")} of ${totalOf(found).toLocaleString("en")} matches.`
        empty.hidden = false
      }
    } catch {
      if (signal.aborted) return
      empty.textContent =
        "Older notes couldn’t be searched. Change the search to try again."
      empty.hidden = false
    }
  }, 300)
}
function showNotes(nodes) {
  const list = notes.querySelector("ul")
  const fragment = document.createDocumentFragment()
  for (const node of nodes) {
    const row = document.createElement("li")
    const link = document.createElement("a")
    let url
    try {
      url = new URL(node.url, location.href)
    } catch {
      continue
    }
    if (
      url.origin !== location.origin ||
      !/^\/(s\/|public\/memory$)/.test(url.pathname)
    )
      continue
    link.href = url.href
    link.target = "_blank"
    link.rel = "noopener noreferrer"
    const title = document.createElement("strong")
    title.textContent = node.title
    link.append(title)
    const detail = url.pathname.startsWith("/s/")
      ? fileDetails.get(url.href)
      : node.description
    if (detail) {
      const summary = document.createElement("span")
      summary.textContent = detail
      link.append(summary)
    }
    row.append(link)
    fragment.append(row)
  }
  list.replaceChildren(fragment)
  empty.hidden = !!list.children.length
}

let previous
function hide() {
  request?.abort()
  stopSearch()
  data = undefined
  host.hidden = notes.hidden = true
}
async function load() {
  hide()
  retry.hidden = true
  status.textContent = "Loading notes…"
  const { signal } = (request = new AbortController())
  try {
    const next = await readGraph(signal)
    if (signal.aborted) return
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      dispose?.()
      dispose = undefined
      host.replaceChildren()
      if (previous)
        host.dispatchEvent(
          new CustomEvent("ditto:space-select", { bubbles: true, detail: null })
        )
      data = next
      filter()
      previous = next
    }
    data = next
    // Hiding the page stops a running search.
    if (isPartial(data) && input.value.trim()) filter()
    reconcileFiles(data)
    document.getElementById("note-count").textContent =
      totalOf(data).toLocaleString("en")
    status.textContent = readyText()
    update()
  } catch {
    if (signal.aborted) return
    data = undefined
    reconcileFiles()
    status.textContent = "The graph couldn’t load."
    retry.hidden = false
  }
}
for (const button of buttons)
  button.addEventListener("click", () => {
    chosen = button.dataset.viewChoice
    if (chosen !== "ask") mode = chosen
    if (data?.nodes.length) {
      retry.hidden = true
      status.textContent = readyText()
    }
    update()
  })
narrow.addEventListener("change", update)
input.addEventListener("input", filter)
retry.addEventListener("click", load)
window.addEventListener("pagehide", hide)
window.addEventListener("pageshow", (e) => {
  if (e.persisted) void load()
})
document.addEventListener("visibilitychange", () =>
  document.hidden ? hide() : load()
)
void load()
