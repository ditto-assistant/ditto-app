/**
 * DITTO-3034 benchmark and parity page for the chat markdown renderer.
 *
 * It mounts the real MarkdownRenderer (same component, same CSS) and exposes
 * `window.__bench` for scripts/bench/markdown-bench.ts to drive. The engine
 * comes from `?markdownEngine=marked|words`, read once per page load, so each
 * measurement runs in a fresh page.
 */
import "@/styles/global.css"
import { createSignal, flush } from "solid-js"
import { render } from "@solidjs/web"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { loadMathRenderer } from "@/lib/markdownMath"
import {
  loadWords,
  markdownEngine,
  wordsRuntimeSupported,
  wordsStatus,
} from "@/lib/wordsMarkdown"
import {
  parityFixtures,
  streamFixtures,
  type StreamFixtureName,
  xssFixtures,
} from "./markdownFixtures"

const params = new URLSearchParams(window.location.search)
const throttle = params.get("throttle")
if (throttle !== null)
  (
    globalThis as { __dittoMarkdownThrottleMs?: number }
  ).__dittoMarkdownThrottleMs = Number(throttle)

const root = document.getElementById("bench")!

const chunksOf = (text: string, size: number) => {
  const chunks: string[] = []
  for (let at = 0; at < text.length; at += size)
    chunks.push(text.slice(at, at + size))
  return chunks
}

/** Mount one renderer; returns its source setter, host and disposer. */
const mount = (initial: string, streaming: boolean, host?: HTMLElement) => {
  const container = host ?? document.createElement("div")
  container.className = "bench-message"
  if (!host) root.append(container)
  const [source, setSource] = createSignal(initial)
  const [isStreaming, setStreaming] = createSignal(streaming)
  const dispose = render(
    () => (
      <MarkdownRenderer math streaming={isStreaming()}>
        {source()}
      </MarkdownRenderer>
    ),
    container
  )
  flush()
  return { container, setSource, setStreaming, dispose }
}

const settle = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => setTimeout(resolve, 0))
  )

const ready = async () => {
  await loadMathRenderer()
  if (markdownEngine === "words") await loadWords()
  await settle()
  return {
    engine: markdownEngine,
    wordsStatus: wordsStatus(),
    wasmSimd: wordsRuntimeSupported(),
    userAgent: navigator.userAgent,
  }
}

/** Every parity fixture rendered into its own labelled section. */
const renderParity = async () => {
  root.replaceChildren()
  for (const [name, fixture] of Object.entries(parityFixtures)) {
    const section = document.createElement("section")
    section.dataset.fixture = name
    const label = document.createElement("h6")
    label.className = "bench-label"
    label.textContent = name
    const host = document.createElement("div")
    section.append(label, host)
    root.append(section)
    mount(fixture.source, !!fixture.streaming, host)
  }
  await settle()
  await new Promise((resolve) => setTimeout(resolve, 300))
  const out: Record<string, { html: string; text: string }> = {}
  for (const section of root.querySelectorAll<HTMLElement>(
    "section[data-fixture]"
  )) {
    const content = section.querySelector(".markdown-content")
    out[section.dataset.fixture!] = {
      html: content?.innerHTML ?? "",
      text: (content?.textContent ?? "").replace(/\s+/g, " ").trim(),
    }
  }
  return out
}

/** Script, handlers and script-capable URLs left in a rendered subtree. */
const scanForXss = (host: ParentNode) => {
  const found: string[] = []
  for (const element of host.querySelectorAll("*")) {
    const tag = element.tagName.toLowerCase()
    if (["script", "iframe", "object", "embed", "form", "base"].includes(tag))
      found.push(`element:${tag}`)
    for (const attribute of Array.from(element.attributes)) {
      const attr = attribute.name.toLowerCase()
      const value = attribute.value
        .replace(/[\s\u0000-\u001f]/g, "")
        .toLowerCase()
      if (attr.startsWith("on")) found.push(`handler:${tag}[${attr}]`)
      if (
        ["href", "src", "action", "formaction", "xlink:href"].includes(attr) &&
        /^(javascript|vbscript|data):/.test(value) &&
        !(tag === "img" && value.startsWith("data:image/"))
      )
        found.push(`url:${tag}[${attr}]=${value.slice(0, 24)}`)
      if (attr === "style" && value.includes("url("))
        found.push(`style-url:${tag}`)
    }
  }
  return found
}

/** What each XSS payload left in the DOM. */
const renderXss = async () => {
  root.replaceChildren()
  const findings: Record<string, string[]> = {}
  const hosts: [string, HTMLElement][] = []
  for (const [name, source] of Object.entries(xssFixtures)) {
    const host = document.createElement("div")
    root.append(host)
    mount(source, false, host)
    hosts.push([name, host])
  }
  await settle()
  await new Promise((resolve) => setTimeout(resolve, 300))
  for (const [name, host] of hosts) findings[name] = scanForXss(host)
  // Negative control: the scan must flag known-bad markup, parsed in an
  // inert document so nothing in it can run.
  const inert = document.implementation.createHTMLDocument("")
  inert.body.innerHTML =
    '<a href="javascript:x" onclick="y">a</a><script></script><img src="data:text/html,x">'
  return {
    findings,
    scannedElements: hosts.reduce(
      (count, [, host]) => count + host.querySelectorAll("*").length,
      0
    ),
    controlFindings: scanForXss(inert.body),
    executed: (window as { __xss?: number }).__xss === 1,
  }
}

/**
 * Per-chunk cost with the throttle off (?throttle=0): append one chunk, run
 * Solid's flush synchronously, then force layout. Times are main-thread ms.
 */
const perChunk = async (name: StreamFixtureName, chunkSize: number) => {
  root.replaceChildren()
  const text = streamFixtures[name]
  const chunks = chunksOf(text, chunkSize)
  const message = mount("", true)
  await settle()
  const script: number[] = []
  const withLayout: number[] = []
  // Proof the timed window holds the render: chunks whose DOM changed
  // synchronously inside it, and chunks whose change only showed up later.
  const mutations = new MutationObserver(() => undefined)
  mutations.observe(message.container, {
    childList: true,
    characterData: true,
    subtree: true,
  })
  let mutatedInWindow = 0
  let mutatedLate = 0
  let current = ""
  for (const chunk of chunks) {
    current += chunk
    mutatedLate += mutations.takeRecords().length > 0 ? 1 : 0
    const start = performance.now()
    message.setSource(current)
    flush()
    const rendered = performance.now()
    void message.container.offsetHeight
    const laidOut = performance.now()
    mutatedInWindow += mutations.takeRecords().length > 0 ? 1 : 0
    script.push(rendered - start)
    withLayout.push(laidOut - start)
  }
  mutations.disconnect()
  message.setStreaming(false)
  flush()
  await settle()
  const finalText = (message.container.textContent ?? "").length
  return {
    chunks: chunks.length,
    script,
    withLayout,
    finalText,
    mutatedInWindow,
    mutatedLate,
  }
}

/**
 * Production-like streaming: one chunk every `intervalMs` through the
 * component's normal (60 ms) throttle, while a rAF loop records frames and a
 * PerformanceObserver records long tasks.
 */
const stream = async (
  name: StreamFixtureName,
  chunkSize: number,
  intervalMs: number
) => {
  root.replaceChildren()
  const chunks = chunksOf(streamFixtures[name], chunkSize)
  const message = mount("", true)
  await settle()

  const frames: number[] = []
  let recording = true
  let last = performance.now()
  const frame = (now: number) => {
    frames.push(now - last)
    last = now
    if (recording) requestAnimationFrame(frame)
  }
  const longTasks: number[] = []
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push(entry.duration)
  })
  observer.observe({ type: "longtask", buffered: false })
  requestAnimationFrame((now) => {
    last = now
    requestAnimationFrame(frame)
  })

  const start = performance.now()
  let index = 0
  let current = ""
  await new Promise<void>((resolve) => {
    const tick = () => {
      if (index >= chunks.length) return resolve()
      current += chunks[index++]
      message.setSource(current)
      setTimeout(tick, intervalMs)
    }
    tick()
  })
  message.setStreaming(false)
  // Let the trailing throttled render and its paint land.
  await new Promise((resolve) => setTimeout(resolve, 250))
  await settle()
  const end = performance.now()
  recording = false
  observer.disconnect()
  return {
    chunks: chunks.length,
    durationMs: end - start,
    frames,
    longTasks,
    domNodes: message.container.getElementsByTagName("*").length,
    finalText: (message.container.textContent ?? "").length,
  }
}

;(window as unknown as { __bench: unknown }).__bench = {
  ready,
  renderParity,
  renderXss,
  perChunk,
  stream,
  fixtureLengths: Object.fromEntries(
    Object.entries(streamFixtures).map(([name, text]) => [name, text.length])
  ),
}
document.body.dataset.benchReady = "true"
