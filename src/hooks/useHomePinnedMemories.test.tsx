import { createSignal } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import type { HomePinnedPanel } from "@/lib/homeLayout"
import { useHomePinnedMemories } from "./useHomePinnedMemories"
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  backend: "https://api.example.test",
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => mocks.backend }))
vi.mock("@/api/homeMemorySearch", () => ({ searchHomeMemories: mocks.read }))
const panel: HomePinnedPanel = {
  id: "p",
  title: "Related memories",
  layout: "list",
  sourceIds: ["memory:p1"],
  memorySearch: {
    query: "Peyton dashboard",
    additionalQueries: ["Peyton dashboard decisions"],
    backend: "https://api.example.test",
  },
}
const ready = {
  sources: [{ id: "memory:p1", title: "Saved discussion" }],
  memories: [],
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.backend = "https://api.example.test"
})
afterEach(cleanup)
describe("Home pin refresh scope", () => {
  it("reads the saved recipe with the current principal and preserves the pinned source reference", async () => {
    mocks.read.mockResolvedValue(ready)
    render(() => {
      const data = useHomePinnedMemories({
        user: () => ({ uid: "alice" }) as User,
        graphId: () => "",
        panel: () => panel,
      })
      return <output>{JSON.stringify(data.result())}</output>
    })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("memory:p1")
    )
    expect(mocks.read).toHaveBeenCalledWith(
      expect.objectContaining({
        user: expect.objectContaining({ uid: "alice" }),
        graphId: "",
        query: "Peyton dashboard",
        additionalQueries: ["Peyton dashboard decisions"],
      })
    )
    expect(screen.getByRole("status")).not.toHaveTextContent("unknown-source")
  })
  it("does not read a recipe saved against another backend", () => {
    mocks.backend = "https://other.example.test"
    render(() => {
      const data = useHomePinnedMemories({
        user: () => ({ uid: "alice" }) as User,
        graphId: () => "",
        panel: () => panel,
      })
      return <p>{data.error()}</p>
    })
    expect(screen.getByText(/backend where you saved/)).toBeInTheDocument()
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("discards a late old-account response after principal changes", async () => {
    let finish: ((data: unknown) => void) | undefined
    mocks.read
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      .mockResolvedValue({ ...ready, sources: [{ title: "New account" }] })
    const [user, setUser] = createSignal<User | null>({ uid: "alice" } as User)
    render(() => {
      const data = useHomePinnedMemories({
        user,
        graphId: () => "",
        panel: () => panel,
      })
      return <output>{JSON.stringify(data.result())}</output>
    })
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1))
    setUser({ uid: "bob" } as User)
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("New account")
    )
    finish?.({ ...ready, sources: [{ title: "Old account private row" }] })
    await Promise.resolve()
    expect(screen.getByRole("status")).not.toHaveTextContent("Old account")
  })
})

it("keeps an initial search error inside the card without suspending the shell", async () => {
  mocks.read.mockRejectedValue(new Error("offline"))
  render(() => {
    const data = useHomePinnedMemories({
      user: () => ({ uid: "alice" }) as User,
      graphId: () => "",
      panel: () => panel,
    })
    return (
      <div>
        <output>{JSON.stringify(data.result())}</output>
        <p>{data.error()}</p>
        <input aria-label="Still mounted" />
      </div>
    )
  })
  const input = screen.getByRole("textbox")
  await waitFor(() =>
    expect(screen.getByText(/could not be refreshed/)).toBeInTheDocument()
  )
  expect(screen.getByRole("textbox")).toBe(input)
})

it("resolves rolling search windows again when a pin refreshes", async () => {
  const first = Date.parse("2026-11-07T12:00:00Z")
  const clock = vi.spyOn(Date, "now").mockReturnValue(first)
  const duration = 7 * 86_400_000
  mocks.read.mockResolvedValue(ready)
  let refresh: (() => void) | undefined
  try {
    render(() => {
      const data = useHomePinnedMemories({
        user: () => ({ uid: "alice" }) as User,
        graphId: () => "",
        panel: () => ({
          ...panel,
          memorySearch: { ...panel.memorySearch!, rollingWindowMs: duration },
        }),
      })
      refresh = data.refresh
      return <output>{JSON.stringify(data.result())}</output>
    })
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1))
    expect(mocks.read.mock.calls[0][0].window).toEqual({
      since: new Date(first - duration).toISOString(),
      until: new Date(first).toISOString(),
    })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("memory:p1")
    )
    clock.mockReturnValue(first + 86_400_000)
    refresh!()
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2))
    expect(mocks.read.mock.calls[1][0].window.until).toBe(
      new Date(first + 86_400_000).toISOString()
    )
  } finally {
    clock.mockRestore()
  }
})
