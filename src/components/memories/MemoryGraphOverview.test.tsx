import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { KGGraphOverview } from "@/api/kg"
import { createRouter } from "@solidjs/router"
import MemoryGraphOverview from "./MemoryGraphOverview"

const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
  activeKg: vi.fn<() => string>(),
}))

vi.mock("@/api/kg", () => ({ getKGGraphOverview: mocks.overview }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mocks.activeKg,
}))
vi.mock("./MemoryMapView", () => ({
  default: (props: { unclustered?: boolean; cluster?: { id: number } }) => (
    <div>
      {props.unclustered
        ? "Unclustered subjects map"
        : `Selected topic ${props.cluster?.id ?? ""}`}
    </div>
  ),
}))

type Cluster = KGGraphOverview["clusters"][number]
const cluster = (id: number, label: string, size = 4): Cluster => ({
  id,
  label,
  size,
  fingerprint: `topic-${id}`,
  coherence: 1,
})
const graph = (
  clusters: Cluster[],
  unclusteredSubjects = 0
): KGGraphOverview => ({
  nodes: [],
  edges: [],
  clusters,
  clusterEdges: [],
  hasMoreClusters: false,
  unclusteredSubjects,
})
// The app renders inside a translation provider; <Plural> needs one to pick
// and interpolate its form.
const Router = createRouter({
  routes: [{ path: "*", component: MemoryGraphOverview }],
})
const renderOverview = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <Router />
    </TranslationProvider>
  ))
const open = async (clusters: Cluster[]) => {
  mocks.overview.mockResolvedValue({ ok: graph(clusters) })
  renderOverview()
  return screen.findByRole("searchbox", { name: "Find a memory topic" })
}
const count = (expected: number) =>
  screen.getByText(
    (_, element) =>
      element?.tagName === "SPAN" &&
      element.textContent ===
        `${expected} ${expected === 1 ? "topic" : "topics"}`
  )
const topicButtons = () =>
  screen.queryAllByRole("button", { name: /^Explore / })

beforeEach(() => {
  sessionStorage.clear()
  mocks.overview.mockReset()
  mocks.activeKg.mockReset().mockReturnValue("")
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, "", "/")
})

describe("MemoryGraphOverview search and map", () => {
  it("keeps an explicit topic view after the overview remounts", async () => {
    await open([cluster(1, "Travel")])
    fireEvent.click(screen.getByRole("button", { name: "Map view" }))
    flush()
    cleanup()
    await open([cluster(1, "Travel")])
    expect(screen.getByRole("button", { name: "Map view" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("counts the filtered results, including no matches and clearing search", async () => {
    const search = await open([cluster(1, "Travel"), cluster(2, "Cooking")])
    expect(count(2)).toBeVisible()
    fireEvent.input(search, { target: { value: " TRAVEL " } })
    flush()
    expect(topicButtons()).toHaveLength(1)
    expect(count(1)).toBeVisible()
    fireEvent.input(search, { target: { value: "missing" } })
    flush()
    expect(topicButtons()).toHaveLength(0)
    expect(count(0)).toBeVisible()
    expect(screen.getByText("No matching topics")).toBeVisible()
    const clear = screen.getByRole("button", { name: "Clear search" })
    clear.focus()
    fireEvent.click(clear)
    flush()
    expect(topicButtons()).toHaveLength(2)
    expect(count(2)).toBeVisible()
    expect(search).toHaveValue("")
    expect(document.activeElement).toBe(search)
  })

  it("uses singular wording for one topic and one subject", async () => {
    const search = await open([cluster(1, "Solo", 1), cluster(2, "Cooking")])
    const solo = screen.getByRole("button", { name: "Explore Solo, 1 subject" })
    expect(solo).toHaveTextContent(/1 subject$/)
    expect(
      screen.getByRole("button", { name: "Explore Cooking, 4 subjects" })
    ).toHaveTextContent(/4 subjects$/)
    fireEvent.input(search, { target: { value: "Solo" } })
    flush()
    expect(screen.getByText("1 topic")).toBeVisible()
    expect(screen.queryByText("1 topics")).toBeNull()
  })

  it("finds the displayed fallback label for an empty topic name", async () => {
    const search = await open([cluster(1, ""), cluster(2, "Cooking")])
    fireEvent.input(search, { target: { value: "UNNAMED TOPIC" } })
    flush()
    expect(topicButtons()).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: "Explore Unnamed topic, 4 subjects" })
    ).toBeVisible()
    expect(count(1)).toBeVisible()
    fireEvent.input(search, { target: { value: "Cooking" } })
    flush()
    expect(
      screen.queryByRole("button", { name: /Explore Unnamed topic/ })
    ).toBeNull()
    expect(topicButtons()).toHaveLength(1)
  })

  it("keeps original map color and diameter when filtering and switching views", async () => {
    const search = await open([
      cluster(1, "Largest", 100),
      cluster(2, "Travel", 4),
    ])
    fireEvent.click(screen.getByRole("button", { name: "Map view" }))
    flush()
    const travel = screen.getByRole("button", {
      name: "Explore Travel, 4 subjects",
    })
    const before = {
      color: travel.style.borderColor,
      width: travel.style.width,
    }
    expect(before.color).not.toBe("")
    expect(before.width).not.toBe("")
    fireEvent.input(search, { target: { value: "Travel" } })
    flush()
    expect(topicButtons()).toHaveLength(1)
    expect(travel.style.borderColor).toBe(before.color)
    expect(travel.style.width).toBe(before.width)
    fireEvent.click(screen.getByRole("button", { name: "List view" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Map view" }))
    flush()
    expect(travel.style.borderColor).toBe(before.color)
    expect(travel.style.width).toBe(before.width)
  })

  it("reads cluster IDs and sizes linearly for map rendering instead of scanning per bubble", async () => {
    const reads = { id: 0, size: 0 }
    const clusters = Array.from({ length: 80 }, (_, index) => ({
      ...cluster(index, `Topic ${index}`),
      get id() {
        reads.id += 1
        return index
      },
      get size() {
        reads.size += 1
        return index + 1
      },
    }))
    const search = await open(clusters)
    reads.id = 0
    reads.size = 0
    fireEvent.click(screen.getByRole("button", { name: "Map view" }))
    flush()
    expect(topicButtons()).toHaveLength(80)
    expect(reads.id).toBeLessThanOrEqual(80 * 12)
    expect(reads.size).toBeLessThanOrEqual(80 * 12)
    fireEvent.input(search, { target: { value: "Topic 79" } })
    flush()
    expect(topicButtons()).toHaveLength(1)
    expect(count(1)).toBeVisible()
  })

  it("clears a former graph query without clearing same-graph typing", async () => {
    const [kg, setKg] = createSignal("first")
    mocks.activeKg.mockImplementation(kg)
    mocks.overview.mockImplementation(async (value: string) => ({
      ok: graph([cluster(1, value === "first" ? "Travel" : "Cooking")]),
    }))
    renderOverview()
    const search = await screen.findByRole("searchbox")
    fireEvent.input(search, { target: { value: "Travel" } })
    flush()
    expect(search).toHaveValue("Travel")
    setKg("second")
    flush()
    await screen.findByRole("button", { name: "Explore Cooking, 4 subjects" })
    expect(screen.getByRole("searchbox")).toHaveValue("")
  })

  it("recomputes ranks and scale for the newly active graph", async () => {
    const [activeKg, setActiveKg] = createSignal("first")
    mocks.activeKg.mockImplementation(activeKg)
    const first = [cluster(1, "Largest", 100), cluster(2, "Travel", 4)]
    mocks.overview.mockImplementation(async (kg: string) => ({
      ok: graph(kg === "first" ? first : [cluster(2, "Travel", 4)]),
    }))
    renderOverview()
    await screen.findByRole("searchbox")
    fireEvent.click(screen.getByRole("button", { name: "Map view" }))
    flush()
    const before = screen.getByRole("button", {
      name: "Explore Travel, 4 subjects",
    })
    const oldColor = before.style.borderColor
    const oldWidth = before.style.width
    setActiveKg("second")
    flush()
    await waitFor(() => expect(count(1)).toBeVisible())
    const after = screen.getByRole("button", {
      name: "Explore Travel, 4 subjects",
    })
    expect(after.style.borderColor).not.toBe(oldColor)
    expect(after.style.width).not.toBe(oldWidth)
    expect(after.style.width).toBe("152px")
  })
})

it("defaults to topic list when the host has no matchMedia API", async () => {
  vi.stubGlobal("matchMedia", undefined)
  try {
    await open([cluster(1, "Travel")])
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(topicButtons()).toHaveLength(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("keeps failures local and recovers through an uncached retry", async () => {
  mocks.overview.mockRejectedValueOnce(new Error("offline"))
  mocks.overview.mockResolvedValue({ ok: graph([cluster(1, "Travel")]) })
  renderOverview()
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
  flush()
  await screen.findByRole("button", { name: "Explore Travel, 4 subjects" })
  expect(screen.getByRole("searchbox")).toHaveValue("")
  expect(mocks.overview).toHaveBeenLastCalledWith("", "no-cache")
})

// DITTO-2013: the overview lists clusters only, so subjects the clustering left
// out were reachable from no map view. They must appear as one more entry that
// opens the unclustered map, without counting as a topic.
describe("MemoryGraphOverview unclustered subjects", () => {
  it("offers subjects outside every cluster as their own entry", async () => {
    mocks.overview.mockResolvedValue({
      ok: graph([cluster(1, "Travel"), cluster(2, "Cooking")], 7),
    })
    renderOverview()
    const other = await screen.findByRole("button", {
      name: "Explore Other subjects, 7 subjects",
    })
    expect(topicButtons()).toHaveLength(3)
    expect(count(2)).toBeVisible()
    fireEvent.click(other)
    flush()
    expect(
      await screen.findByText("Unclustered subjects map")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "All topics" }))
    flush()
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Explore Travel, 4 subjects",
      })
    )
    flush()
    expect(await screen.findByText("Selected topic 1")).toBeInTheDocument()
  })

  it("hides the entry when every subject is clustered or the backend is older", async () => {
    await open([cluster(1, "Travel")])
    expect(topicButtons()).toHaveLength(1)
    expect(
      screen.queryByRole("button", { name: /Explore Other subjects/ })
    ).toBeNull()
  })
})

describe("MemoryGraphOverview address (DITTO-3164)", () => {
  const topics = [cluster(1, "Travel"), cluster(2, "Cooking")]
  const explore = (name: string) =>
    screen.findByRole("button", { name: new RegExp(`^Explore ${name}`) })

  it("opens a topic as its own entry, and Back returns to all topics", async () => {
    window.history.replaceState(null, "", "/files/graph?graph=work")
    await open(topics)
    const entries = window.history.length
    await fireEvent.click(await explore("Cooking"))
    await screen.findByText("Selected topic 2")
    await waitFor(() =>
      expect(window.location.search).toBe("?graph=work&topic=2")
    )
    expect(window.history.length).toBe(entries + 1)

    window.history.back()
    const topic = await explore("Cooking")
    expect(window.location.search).toBe("?graph=work")
    // The keyboard is back on the topic that was open.
    await waitFor(() => expect(topic).toHaveFocus())

    window.history.forward()
    await screen.findByText("Selected topic 2")
  })

  it("opens the topic named in a reloaded or shared address", async () => {
    window.history.replaceState(null, "", "/files/graph?topic=1")
    mocks.overview.mockResolvedValue({ ok: graph(topics) })
    renderOverview()
    await screen.findByText("Selected topic 1")
    await fireEvent.click(screen.getByRole("button", { name: "All topics" }))
    await explore("Travel")
    await waitFor(() => expect(window.location.search).toBe(""))
  })

  it("lists all topics when the one in the address no longer exists", async () => {
    window.history.replaceState(null, "", "/files/graph?topic=99")
    await open(topics)
    expect(topicButtons()).toHaveLength(2)
  })
})
