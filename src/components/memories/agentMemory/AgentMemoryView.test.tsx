import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AgentMemoryRow from "./AgentMemoryRow"
import AgentMemoryView from "./AgentMemoryView"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  kgId: "" as string | undefined,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }), isLoading: () => false }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgId,
}))

const solar = { id: "s1", name: "Solar", description: "Roof array.", count: 60 }
const tariffs = { id: "s2", name: "Tariffs", description: "", count: 3 }
const memory = {
  id: "m1",
  title: "Panel count",
  text: "Twelve panels fit.",
  timestamp: new Date("2026-04-01T12:00:00Z"),
  private: true,
}
let overview: object
let urls: string[]

beforeEach(() => {
  overview = { topics: [solar, tariffs], total: 63, privateTotal: 4 }
  urls = []
  mocks.kgId = ""
  // The cloud needs a size to lay out in; jsdom reports none.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(420)
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(async (input: string | { url: unknown }) => {
    const url = typeof input === "string" ? input : String(input.url)
    urls.push(url)
    if (url.includes("/memory")) return overview
    if (url.includes("subjectId="))
      return { memories: [memory], related: [tariffs], partial: false }
    return {
      memories: url.includes("q=panel") ? [memory] : [],
      related: [],
      partial: false,
    }
  })
})
afterEach(() => vi.restoreAllMocks())

function mount(ui: () => ReturnType<typeof AgentMemoryRow>) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading>{ui()}</Loading>
    </QueryClientProvider>
  ))
}
const onBack = vi.fn()
const mountView = () =>
  mount(() => (
    <AgentMemoryView
      agentId="agent 1"
      name="Planner"
      color="#5CE1E6"
      onBack={onBack}
      onClose={() => {}}
    />
  ))

describe("AgentMemoryView", () => {
  it("reads nothing until the active space is known", async () => {
    vi.useFakeTimers()
    try {
      mocks.kgId = undefined
      mountView()
      await vi.advanceTimersByTimeAsync(100)
      expect(urls).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("opens a topic from the cloud and comes back to it", async () => {
    mountView()
    fireEvent.click(await screen.findByRole("button", { name: /^Solar, 60/ }))
    expect(await screen.findByText("Panel count")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Solar" })).toBeTruthy()
    expect(screen.getByText("Latest 1 of 60 memories")).toBeTruthy()
    expect(screen.getByText("Private")).toBeTruthy()
    expect(
      urls.some((url) => url.includes("agent%201/memories?subjectId=s1"))
    ).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Tariffs" }))
    expect(await screen.findByRole("heading", { name: "Tariffs" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("button", { name: /^Solar, 60/ })
    ).toBeTruthy()
    expect(onBack).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("searches memories and says when there is nothing", async () => {
    mountView()
    const input = await screen.findByRole("searchbox")
    fireEvent.input(input, { target: { value: "panel" } })
    expect(await screen.findByText("Panel count")).toBeTruthy()
    fireEvent.input(input, { target: { value: "zebra" } })
    expect(
      await screen.findByText("Planner doesn't remember anything about that.")
    ).toBeTruthy()
    fireEvent.input(input, { target: { value: "" } })
    expect(
      await screen.findByRole("button", { name: /^Solar, 60/ })
    ).toBeTruthy()
  })

  it("explains an empty memory instead of drawing a cloud", async () => {
    overview = { topics: [], total: 0, privateTotal: 0 }
    mountView()
    expect(await screen.findByText("Nothing here yet")).toBeTruthy()
    expect(screen.queryByRole("searchbox")).toBeNull()
  })

  it("offers another try when the overview fails", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("offline"))
    mountView()
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("button", { name: /^Solar, 60/ })
    ).toBeTruthy()
  })
})

describe("AgentMemoryRow", () => {
  it("names the top topics and opens the memory", async () => {
    const onOpen = vi.fn()
    mount(() => <AgentMemoryRow agentId="a" onOpen={onOpen} />)
    expect(await screen.findByText("Solar, Tariffs")).toBeTruthy()
    fireEvent.click(screen.getByRole("button"))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it("stays out of the way when memory can't be read", async () => {
    mocks.fetch.mockRejectedValue(new Error("not found"))
    mount(() => <AgentMemoryRow agentId="a" onOpen={() => {}} />)
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull())
  })
})
