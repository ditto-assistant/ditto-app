import { createSignal } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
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

it("starts independent pinned reads together and preserves recipe order", async () => {
  let finish: ((value: unknown) => void) | undefined
  mocks.read
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce({ ...ready, id: "second" })
  render(() => {
    const data = useHomePinnedData({
      user: () => ({ uid: "alice" }) as User,
      graphId: () => "",
      panel: () => ({
        ...panel,
        dataRequests: [
          { sourceId: "saved-first", request },
          { sourceId: "saved-second", request: { ...request, id: "second" } },
        ],
      }),
    })
    return <output>{JSON.stringify(data.datasets())}</output>
  })
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2))
  expect(screen.getByRole("status")).not.toHaveTextContent("saved-second")
  finish?.(ready)
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("saved-first")
  )
  const result = JSON.parse(screen.getByRole("status").textContent ?? "[]")
  expect(result.map((entry: { id: string }) => entry.id)).toEqual([
    "saved-first",
    "saved-second",
  ])
})

it("retains cached rows alongside a background refresh error", async () => {
  mocks.read
    .mockResolvedValueOnce(ready)
    .mockRejectedValueOnce(new Error("offline"))
  render(() => {
    const data = useHomePinnedData({
      user: () => ({ uid: "alice" }) as User,
      graphId: () => "",
      panel: () => panel,
    })
    return (
      <>
        <output>{JSON.stringify(data.datasets())}</output>
        <p>{data.error()}</p>
        <button onClick={data.refresh}>Refresh</button>
      </>
    )
  })
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("saved-source")
  )
  await fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await waitFor(() =>
    expect(screen.getByText(/could not be refreshed/)).toBeInTheDocument()
  )
  expect(screen.getByRole("status")).toHaveTextContent("saved-source")
})

it("contains initial read failures without removing the surrounding surface", async () => {
  mocks.read.mockRejectedValue(new Error("offline"))
  render(() => {
    const data = useHomePinnedData({
      user: () => ({ uid: "alice" }) as User,
      graphId: () => "",
      panel: () => panel,
    })
    return (
      <div>
        <output>{JSON.stringify(data.datasets())}</output>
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
