import { afterEach, beforeEach, expect, it, vi } from "vitest"

type Note = { id: string; title: string; description?: string; url: string }
const note = (title: string, description = ""): Note => ({
  id: title,
  title,
  description,
  url: "/public/memory?id=" + encodeURIComponent(title),
})
const reply = (nodes: Note[], total?: number) =>
  Response.json({ nodes, edges: [], total })
const read = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal("fetch", read)
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
  }))
  document.body.innerHTML = `
    <div class="space-page">
      <button data-view-choice="notes">Notes <span id="note-count"></span></button>
      <button data-view-choice="map">Map</button>
      <p id="public-graph-status"></p>
      <button id="public-graph-retry" hidden></button>
      <div id="space-notes" hidden><input /><ul></ul><p hidden>No matching notes.</p></div>
      <div id="public-space-graph" data-handle="creator/notes" data-renderer="/assets/space-graph.js" hidden></div>
    </div>`
})
afterEach(() => {
  read.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

const titles = () =>
  Array.from(document.querySelectorAll("#space-notes strong")).map(
    (el) => el.textContent
  )
const text = (selector: string) => document.querySelector(selector)?.textContent
const hint = () => document.querySelector<HTMLElement>("#space-notes p")!
async function open(first: Response) {
  read.mockResolvedValueOnce(first)
  await import("./graph.js")
  await vi.advanceTimersByTimeAsync(0)
}
async function type(value: string, wait = 300) {
  const input = document.querySelector("input")!
  input.value = value
  input.dispatchEvent(new Event("input"))
  await vi.advanceTimersByTimeAsync(wait)
}

it("searches a complete list in the page", async () => {
  await open(reply([note("Alpha"), note("Beta", "about alpha")], 2))
  expect(text("#note-count")).toBe("2")
  expect(text("#public-graph-status")).toBe("")
  await type("ALPHA")
  expect(titles()).toEqual(["Alpha", "Beta"])
  await type("gamma")
  expect(hint().hidden).toBe(false)
  expect(hint().textContent).toBe("No matching notes.")
  expect(read).toHaveBeenCalledTimes(1)
})

it("accepts a reply without a total", async () => {
  await open(reply([note("Alpha")]))
  expect(text("#note-count")).toBe("1")
  expect(text("#public-graph-status")).toBe("")
})

it("shows the true count and finds notes that were left out", async () => {
  await open(reply([note("Alpha")], 20134))
  expect(text("#note-count")).toBe("20,134")
  expect(text("#public-graph-status")).toBe(
    "Showing the newest 1 of 20,134 notes. Search covers all of them."
  )
  // Only the last of several quick edits reaches the server.
  await type("ol", 100)
  read.mockResolvedValueOnce(reply([note("Old note")], 1))
  await type("old", 299)
  expect(titles()).toEqual([])
  expect(hint().textContent).toBe("Searching…")
  await vi.advanceTimersByTimeAsync(1)
  expect(titles()).toEqual(["Old note"])
  expect(hint().hidden).toBe(true)
  expect(read).toHaveBeenCalledTimes(2)
  expect(read.mock.calls[1][0]).toBe(
    "/api/public/graph?handle=creator%2Fnotes&q=old"
  )

  read.mockResolvedValueOnce(reply([note("Old note")], 1500))
  await type("note")
  expect(hint().textContent).toBe("Showing the newest 1 of 1,500 matches.")
  await type("")
  expect(titles()).toEqual(["Alpha"])
  expect(hint().hidden).toBe(true)
  expect(read).toHaveBeenCalledTimes(3)
})

it("keeps loaded matches when the server search fails", async () => {
  await open(reply([note("Alpha")], 5000))
  read.mockResolvedValueOnce(new Response(null, { status: 429 }))
  await type("alpha")
  expect(titles()).toEqual(["Alpha"])
  expect(hint().hidden).toBe(false)
  expect(hint().textContent).toContain("couldn’t be searched")
})

it("drops an answer to an earlier search", async () => {
  await open(reply([note("Alpha")], 5000))
  let answer: (response: Response) => void = () => {}
  read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  await type("first")
  read.mockResolvedValueOnce(reply([note("Second")], 1))
  await type("second")
  answer(reply([note("First")], 1))
  await vi.advanceTimersByTimeAsync(0)
  expect(titles()).toEqual(["Second"])
})
