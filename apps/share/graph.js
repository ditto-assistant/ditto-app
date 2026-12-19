;(() => {
  const host = document.getElementById("public-space-graph")
  if (!host) return
  const status = document.getElementById("public-graph-status")
  const retry = document.getElementById("public-graph-retry")
  const url =
    "/api/public/graph?" + new URLSearchParams({ handle: host.dataset.handle })
  let request, dispose, snapshot
  // An edge can cache a missing JS asset while the fleet rolls over.
  // Retry that same version once under a fresh key, including on Try again.
  let loading
  function ensureRenderer() {
    if (window.DittoSpaceGraph) return
    if (loading) return loading
    const src = new URL(document.getElementById("space-graph-renderer").src)
    if (
      src.origin !== location.origin ||
      src.pathname !== "/assets/space-graph.js"
    ) {
      throw new Error("Unexpected graph asset")
    }
    src.searchParams.set("retry", Date.now().toString())
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script")
      script.src = src.href
      script.onload = resolve
      script.onerror = reject
      document.head.append(script)
    }).finally(() => {
      loading = undefined
    })
    return loading
  }
  function unmount() {
    snapshot = undefined
    dispose?.()
    dispose = undefined
    host.replaceChildren()
    host.hidden = true
    host.dispatchEvent(
      new CustomEvent("ditto:space-select", { bubbles: true, detail: null })
    )
  }
  function hide() {
    request?.abort()
    host.hidden = true
  }
  async function load() {
    hide()
    retry.hidden = true
    status.textContent = "Loading graph…"
    const { signal } = (request = new AbortController())
    try {
      const response = await fetch(url, {
        signal,
        cache: "no-store",
        credentials: "omit",
      })
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (signal.aborted) return
      const next = JSON.stringify(data)
      if (dispose && snapshot === next) {
        host.hidden = false
        status.textContent = ""
        return
      }
      unmount()
      if (!data.nodes.length) {
        status.textContent = "No public items yet."
        return
      }
      await ensureRenderer()
      if (signal.aborted) return
      host.hidden = false
      dispose = window.DittoSpaceGraph.mount(host, data)
      snapshot = next
      status.textContent = ""
    } catch {
      if (signal.aborted) return
      // A failed refresh cannot confirm a topic change. Keep the existing
      // graph hidden until revalidation succeeds, preserving chat and draft.
      host.hidden = true
      status.textContent = "The graph couldn’t load."
      retry.hidden = false
    }
  }
  retry.addEventListener("click", load)
  window.addEventListener("pagehide", hide)
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) load()
  })
  document.addEventListener("visibilitychange", () =>
    document.hidden ? hide() : load()
  )
  load()
})()
