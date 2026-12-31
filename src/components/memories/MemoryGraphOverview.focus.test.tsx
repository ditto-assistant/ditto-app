import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, expect, it, vi } from "vitest"
import MemoryGraphOverview from "./MemoryGraphOverview"

// The map is a lazy chunk, so only the first open in a page load waits for it.
// The gate holds that download, which is why this lives in its own file.
const map = vi.hoisted(() => {
  const requested = Promise.withResolvers<void>()
  const loaded = Promise.withResolvers<void>()
  return { requested, loaded }
})

vi.mock("@/api/kg", () => ({
  getKGGraphOverview: async () => ({
    ok: {
      nodes: [],
      edges: [],
      clusters: [
        {
          id: 1,
          label: "Travel",
          size: 4,
          fingerprint: "topic-1",
          coherence: 1,
        },
      ],
      clusterEdges: [],
      hasMoreClusters: false,
      unclusteredSubjects: 0,
    },
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("./MemoryMapView", async () => {
  map.requested.resolve()
  await map.loaded.promise
  return { default: () => <div>Topic map</div> }
})

afterEach(cleanup)

it("focuses the back button when the first topic opened waits for the map", async () => {
  render(() => (
    <TranslationProvider translations={{}}>
      <MemoryGraphOverview />
    </TranslationProvider>
  ))
  const name = "Explore Travel, 4 subjects"
  const topic = await screen.findByRole("button", { name })
  topic.focus()
  fireEvent.click(topic)
  flush()
  await map.requested.promise
  map.loaded.resolve()

  await screen.findByText("Topic map")
  const back = screen.getByRole("button", { name: "All topics" })
  await waitFor(() => expect(document.activeElement).toBe(back))

  const checkEnter = (button: HTMLElement) => {
    expect
      .soft(fireEvent.keyDown(button, { key: "Enter", repeat: true }))
      .toBe(false)
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  }
  checkEnter(back)
  fireEvent.click(back)
  flush()
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name }))
  )
  checkEnter(screen.getByRole("button", { name }))
})
