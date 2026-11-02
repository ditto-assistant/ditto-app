import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { KGGraph } from "@/api/kg"
import MemoryMapView from "./MemoryMapView"

type Handler = (payload: { node: string }) => void

const mocks = vi.hoisted(() => ({
  graph: vi.fn(),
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
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useMemoryCount", () => ({
  useMemoryCount: () => ({ loading: false, count: 2 }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestSubjectView: vi.fn() }))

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
  mocks.handlers.clear()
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
