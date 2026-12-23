import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { KGGraph } from "@/api/kg"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import SpaceGraph from "../space-graph/SpaceGraph"
import MemoryMapView from "./MemoryMapView"

type Handler = (payload: { node: string }) => void

const mocks = vi.hoisted(() => ({
  graph: vi.fn(),
  searchSubjects: vi.fn(),
  handlers: new Map<string, (payload: { node: string }) => void>(),
}))

// Sigma needs WebGL, so stand in a minimal renderer that records the event
// handlers the map registers. The test then drives them like a user's click.
vi.mock("sigma", () => ({
  default: class FakeSigma {
    constructor() {
      mocks.handlers.clear()
    }
    getCamera() {
      return { ratio: 1, on: () => undefined }
    }
    setSetting() {}
    on(event: string, handler: Handler) {
      mocks.handlers.set(event, handler)
    }
    refresh() {}
    kill() {}
    graphToViewport(point: { x: number; y: number }) {
      return point
    }
    viewportToGraph(point: { x: number; y: number }) {
      return point
    }
  },
}))
vi.mock("@sigma/node-border", () => ({ NodeBorderProgram: class {} }))
vi.mock("@sigma/edge-curve", () => ({
  default: class {},
  DEFAULT_EDGE_CURVATURE: 0.25,
  indexParallelEdgesIndex: () => undefined,
}))
vi.mock("@/api/kg", () => ({
  getKGGraph: mocks.graph,
  getKGGraphCluster: mocks.graph,
  searchSubjects: mocks.searchSubjects,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useMemoryCount", () => ({
  useMemoryCount: () => ({ loading: false, count: 2 }),
}))
// setActiveSubject/setMemoriesTab are what the button called before #3009 was
// fixed; keeping them mocked lets a revert fail on the assertion, not a crash.
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSubjectView: vi.fn(),
  setActiveSubject: vi.fn(),
  setMemoriesTab: vi.fn(),
}))

const node = (id: string, title: string) => ({
  id,
  title,
  description: "",
  pairCount: 3,
  isKey: false,
})
const graph: KGGraph = {
  nodes: [node("travel", "Travel"), node("cooking", "Cooking")],
  edges: [],
}

const openMap = async (data: KGGraph = graph) => {
  mocks.graph.mockResolvedValue({ ok: data })
  render(() => (
    <TranslationProvider translations={{}}>
      <MemoryMapView />
    </TranslationProvider>
  ))
  const search = await screen.findByRole("searchbox", {
    name: "Find a memory subject",
  })
  fireEvent.click(screen.getByRole("button", { name: "Map view" }))
  flush()
  await waitFor(() => expect(mocks.handlers.has("clickStage")).toBe(true))
  return search as HTMLInputElement
}

// The toolbar count's wrapper span carries the same text, so take the first
// (outermost) match.
const findCount = async (text: string) =>
  (
    await screen.findAllByText(
      (_, element) =>
        element?.tagName === "SPAN" && element.textContent === text
    )
  )[0]

beforeEach(() => {
  mocks.graph.mockReset()
  mocks.searchSubjects.mockReset()
  mocks.searchSubjects.mockResolvedValue({
    ok: { results: [], metadata: { query: "", topK: 6, minSimilarity: 0.3 } },
  })
  mocks.handlers.clear()
  vi.mocked(requestSubjectView).mockClear()
  // jsdom has no canvas; the territory overlay skips drawing without a context.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("MemoryMapView background click", () => {
  it("closes the open subject but keeps the user's subject search", async () => {
    const search = await openMap()
    fireEvent.input(search, { target: { value: "trav" } })
    flush()
    mocks.handlers.get("clickNode")!({ node: "travel" })
    expect(
      await screen.findByRole("complementary", { name: "Subject details" })
    ).toBeVisible()

    mocks.handlers.get("clickStage")!({ node: "" })

    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Subject details" })
      ).toBeNull()
    )
    expect(search.value).toBe("trav")
  })
})

// ditto-app#3009: the panel's "View full subject" button must hand the subject
// to the app-level subject viewer, which leaves whichever surface hosts the map
// (Memories or the Library graph). Flipping only the Memories tab was a no-op
// when the map was rendered by the Library surface.
describe("MemoryMapView View full subject", () => {
  it("opens the selected subject in the full subject viewer", async () => {
    await openMap()
    mocks.handlers.get("clickNode")!({ node: "travel" })
    const panel = await screen.findByRole("complementary", {
      name: "Subject details",
    })

    fireEvent.click(
      within(panel).getByRole("button", { name: "View full subject" })
    )
    flush()

    expect(requestSubjectView).toHaveBeenCalledTimes(1)
    expect(requestSubjectView).toHaveBeenCalledWith({
      id: "travel",
      name: "Travel",
      description: "",
      pairCount: 3,
    })
  })
})

describe("MemoryMapView counts", () => {
  it("uses singular wording for a single subject", async () => {
    await openMap({ nodes: [node("travel", "Travel")], edges: [] })
    expect(await findCount("1 subject · 0 links")).toBeVisible()
    expect(screen.queryByText(/1 subjects/)).toBeNull()
  })
})

it("keeps the subject search mounted across an empty-map background refresh", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  mocks.graph.mockResolvedValueOnce({ ok: { nodes: [], edges: [] } })
  mocks.graph.mockResolvedValueOnce({ ok: graph })
  render(() => (
    <TranslationProvider translations={{}}>
      <MemoryMapView />
    </TranslationProvider>
  ))
  const search = await screen.findByRole("searchbox", {
    name: "Find a memory subject",
  })
  await screen.findByText(/Their topics will appear here/)
  fireEvent.input(search, { target: { value: "travel" } })
  flush()
  fireEvent(document, new Event("visibilitychange"))
  flush()
  await waitFor(() => expect(mocks.graph).toHaveBeenCalledTimes(2))
  await findCount("2 subjects · 0 links")
  expect(screen.getByRole("searchbox")).toBe(search)
  expect(search).toHaveValue("travel")
})

// DITTO-2918: the map draws a bounded set of subjects, so a subject the
// graph has but the map does not draw (here "Biscuit", brought in by an
// account merge with one memory) must still be findable from the search box.
it("offers subjects the map does not draw when the search matches them", async () => {
  mocks.searchSubjects.mockResolvedValue({
    ok: {
      results: [
        {
          id: "biscuit",
          subjectText: "Biscuit",
          description: "Pet",
          pairCount: 1,
        },
        // Already on the map: not offered twice.
        { id: "travel", subjectText: "Travel", pairCount: 3 },
      ],
      metadata: { query: "Biscuit", topK: 6, minSimilarity: 0.3 },
    },
  })
  const search = await openMap()
  fireEvent.input(search, { target: { value: "Biscuit" } })
  flush()
  const strip = await screen.findByTestId("memory-map-off-map-matches")
  expect(mocks.searchSubjects).toHaveBeenCalledWith(
    expect.objectContaining({ query: "Biscuit", kg: "" })
  )
  const offered = within(strip).getAllByRole("button")
  expect(offered.map((button) => button.textContent)).toEqual(["Biscuit"])
  fireEvent.click(offered[0]!)
  const panel = await screen.findByRole("complementary", {
    name: "Subject details",
  })
  expect(panel).toHaveTextContent("Biscuit")
})

it("offers nothing when the whole-graph subject search fails", async () => {
  mocks.searchSubjects.mockRejectedValue(new Error("network"))
  const search = await openMap()
  fireEvent.input(search, { target: { value: "Biscuit" } })
  flush()
  await waitFor(() => expect(mocks.searchSubjects).toHaveBeenCalled())
  await Promise.resolve()
  await Promise.resolve()
  flush()
  expect(screen.queryByTestId("memory-map-off-map-matches")).toBeNull()
})

it("uses the same Sigma selection in a read-only host without personal search or edit actions", async () => {
  const onSelect = vi.fn()
  render(() => (
    <TranslationProvider translations={{}}>
      <SpaceGraph
        data={{
          nodes: [
            {
              id: "n0",
              title: "Novelty Search",
              url: "https://example.org/paper",
            },
          ],
          edges: [],
        }}
        onSelect={onSelect}
      />
    </TranslationProvider>
  ))
  await waitFor(() => expect(mocks.handlers.has("clickNode")).toBe(true))
  mocks.handlers.get("clickNode")!({ node: "n0" })
  expect(
    await screen.findByRole("link", { name: "Open source" })
  ).toHaveAttribute("href", "https://example.org/paper")
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "n0" }))
  expect(screen.queryByText("View full subject")).toBeNull()
  expect(mocks.graph).not.toHaveBeenCalled()
  expect(mocks.searchSubjects).not.toHaveBeenCalled()
})
