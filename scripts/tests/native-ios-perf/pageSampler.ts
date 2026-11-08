// In-page readiness sampler shared by the iOS simulator and browser startup
// probes, so both environments use the same definition of "ready".
//
// It is installed after the inspector attaches. Every animation frame it
// records the first performance.now() at which each condition held. When a
// condition already held at install time the value is an upper bound and
// `trueAtInstall` names it. WebKit has no Long Tasks API, so main-thread
// stalls are recorded as gaps between consecutive animation frames.

export type SamplerState = {
  installedAt: number
  trueAtInstall: string[]
  marks: Partial<Record<ReadinessMark, number>>
  frameGaps: Array<{ at: number; gap: number }>
  visibleAt: number[]
  longTasks?: Array<{ start: number; duration: number }>
  requests: Array<{
    method: string
    url: string
    start: number
    end: number | null
    status: number | string | null
  }>
}

export type ReadinessMark = "shell" | "composerPresent" | "composerUsable"

/** Install source; evaluate as an expression. Idempotent per page load. */
export function samplerInstallSource(frameGapThresholdMs = 50) {
  return `(() => {
  const existing = window.__dittoPerfProbe
  if (existing) return existing.installedAt
  const state = { installedAt: performance.now(), trueAtInstall: [], marks: {}, frameGaps: [], visibleAt: [], requests: [] }
  window.__dittoPerfProbe = state
  try { performance.setResourceTimingBufferSize(2000) } catch {}
  // iOS routes API calls through CapacitorHttp's patched fetch/XHR, which never
  // reach Resource Timing. Wrap whatever fetch/XHR the page has now; requests
  // issued before installation are not seen (installedAt says when that was).
  const record = (method, url) => {
    const entry = { method, url: String(url), start: performance.now(), end: null, status: null }
    state.requests.push(entry)
    return entry
  }
  const originalFetch = window.fetch
  window.fetch = function (input, init) {
    const url = typeof input === "string" || input instanceof URL ? input : input.url
    const entry = record((init && init.method) || (input && input.method) || "GET", url)
    return originalFetch.apply(this, arguments).then(
      (response) => { entry.end = performance.now(); entry.status = response.status; return response },
      (error) => { entry.end = performance.now(); entry.status = "error"; throw error }
    )
  }
  const originalOpen = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url) {
    const entry = record(method, url)
    this.addEventListener("loadend", () => { entry.end = performance.now(); entry.status = this.status })
    return originalOpen.apply(this, arguments)
  }
  const visibleRect = (el) => {
    const r = el.getBoundingClientRect()
    return r.width >= 8 && r.height >= 8
  }
  const composer = () =>
    [...document.querySelectorAll('#home-chat-input, [data-testid="chat-composer-textarea"]')].find(visibleRect) ?? null
  const checks = {
    shell: () => {
      const main = document.getElementById("main-content")
      return !!main && main.getBoundingClientRect().height > 0
    },
    composerPresent: () => !!composer(),
    composerUsable: () => {
      const el = composer()
      if (!el || el.disabled || el.readOnly) return false
      const r = el.getBoundingClientRect()
      if (r.width < 8 || r.height < 8) return false
      const x = r.left + r.width / 2
      const y = r.top + Math.min(r.height / 2, 20)
      if (y < 0 || y > innerHeight || x < 0 || x > innerWidth) return false
      const top = document.elementFromPoint(x, y)
      return !!top && (top === el || el.contains(top))
    },
  }
  const evaluate = (first) => {
    const now = performance.now()
    for (const [name, check] of Object.entries(checks)) {
      if (state.marks[name] !== undefined) continue
      let ok = false
      try { ok = check() } catch {}
      if (ok) {
        state.marks[name] = now
        if (first) state.trueAtInstall.push(name)
      }
    }
  }
  // Chrome only: real long tasks. WebKit has no "longtask" entry type.
  state.longTasks = []
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        state.longTasks.push({ start: Math.round(e.startTime), duration: Math.round(e.duration) })
    }).observe({ type: "longtask", buffered: true })
  } catch {}
  evaluate(true)
  document.addEventListener("visibilitychange", () => {
    // A resume is a new readiness episode: clear the marks so the next frames
    // re-measure them relative to this visibility change.
    if (document.visibilityState === "visible") {
      state.visibleAt.push(performance.now())
      state.marks = {}
      state.trueAtInstall = []
    }
  })
  let last = performance.now()
  const frame = (ts) => {
    const gap = ts - last
    if (gap >= ${frameGapThresholdMs} && document.visibilityState === "visible")
      state.frameGaps.push({ at: Math.round(last), gap: Math.round(gap) })
    last = ts
    evaluate(false)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  return state.installedAt
})()`
}

/** Read sampler state plus timing entries; evaluate as an expression. */
export function samplerReadSource(
  apiHostPattern = "heyditto|googleapis|firebase"
) {
  return `(() => {
  const host = new RegExp(${JSON.stringify(apiHostPattern)})
  const nav = performance.getEntriesByType("navigation")[0]
  const paint = Object.fromEntries(performance.getEntriesByType("paint").map((e) => [e.name, Math.round(e.startTime)]))
  const normalize = (raw) => {
    try {
      const u = new URL(raw, location.href)
      if (!host.test(u.host)) return null
      return { host: u.host, path: u.pathname.replace(/\\/(preview-[a-z0-9-]+|[A-Za-z0-9_-]{20,})(?=\\/|$)/g, "/:id") }
    } catch { return null }
  }
  const probe = window.__dittoPerfProbe
  const resources = (probe ? probe.requests : []).map((r) => {
    const n = normalize(r.url)
    return n && { ...n, method: r.method, start: Math.round(r.start), end: r.end === null ? null : Math.round(r.end), status: r.status, type: "wrapped" }
  }).filter(Boolean)
  const timingEntries = performance.getEntriesByType("resource").map((e) => {
    const n = normalize(e.name)
    return n && { ...n, start: Math.round(e.startTime), end: Math.round(e.responseEnd), type: e.initiatorType }
  }).filter(Boolean)
  return {
    timeOrigin: performance.timeOrigin,
    now: performance.now(),
    href: location.pathname,
    nav: nav ? { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd) } : null,
    paint,
    probe: probe ? { ...probe, requests: [] } : null,
    resources,
    timingEntries,
    scriptCount: performance.getEntriesByType("resource").filter((e) => e.initiatorType === "script").length,
  }
})()`
}
