import { createSignal } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import type { HomePinnedPanel } from "@/lib/homeLayout"
import { useHomePinnedData } from "./useHomePinnedData"
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  backend: "https://api.example.test",
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => mocks.backend }))
vi.mock("@/api/homeData", () => ({ requestHomeData: mocks.read }))
const request = {
  id: "calendar",
  kind: "calendar" as const,
  from: "2026-11-01T00:00:00Z",
  to: "2026-12-01T00:00:00Z",
  timezone: "UTC",
}
const panel: HomePinnedPanel = {
  id: "p",
  title: "Calendar",
  layout: "calendar",
  sourceIds: ["saved-source"],
  dataBackend: "https://api.example.test",
  dataRequests: [{ sourceId: "saved-source", request }],
}
const ready = {
  id: "fresh-source",
  kind: "calendar",
  status: "ready",
  events: [{ title: "Synthetic workshop" }],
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
      const data = useHomePinnedData({
        user: () => ({ uid: "alice" }) as User,
        graphId: () => "",
        panel: () => panel,
      })
      return <output>{JSON.stringify(data.datasets())}</output>
    })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("saved-source")
    )
    expect(mocks.read).toHaveBeenCalledWith(
      expect.objectContaining({
        user: expect.objectContaining({ uid: "alice" }),
        graphId: "",
        request,
      })
    )
    expect(screen.getByRole("status")).not.toHaveTextContent("fresh-source")
  })
  it("does not read a recipe saved against another backend", () => {
    mocks.backend = "https://other.example.test"
    render(() => {
      const data = useHomePinnedData({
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
      .mockResolvedValue({ ...ready, events: [{ title: "New account" }] })
    const [user, setUser] = createSignal<User | null>({ uid: "alice" } as User)
    render(() => {
      const data = useHomePinnedData({
        user,
        graphId: () => "",
        panel: () => panel,
      })
      return <output>{JSON.stringify(data.datasets())}</output>
    })
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1))
    setUser({ uid: "bob" } as User)
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("New account")
    )
    finish?.({ ...ready, events: [{ title: "Old account private row" }] })
    await Promise.resolve()
    expect(screen.getByRole("status")).not.toHaveTextContent("Old account")
  })
})
