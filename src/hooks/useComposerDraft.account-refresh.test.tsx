import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
  fetch: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
}))
let currentUser: () => { uid: string } | null
let currentVersion: () => number
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => currentUser(),
    accountScopedStateVersion: () => currentVersion(),
  }),
}))
vi.mock("@/api/userDrafts", () => ({
  AgentDraftSchema: {},
  agentDraftPath: (id: string) => `/draft/${id}`,
  saveAgentDraft: (...args: unknown[]) => api.save(...args),
  deleteAgentDraft: (...args: unknown[]) => api.remove(...args),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => api.fetch(...args),
}))
import { useComposerDraft } from "./useComposerDraft"

let client: QueryClient
beforeEach(() => {
  localStorage.clear()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  api.fetch.mockReset()
  api.save.mockReset().mockResolvedValue({ ok: {} })
  api.remove.mockReset().mockResolvedValue({ ok: {} })
})
afterEach(() => {
  cleanup()
  client.clear()
})

const mount = (enabled: () => boolean) => {
  let draft!: ReturnType<typeof useComposerDraft>
  const Probe = () => {
    draft = useComposerDraft({ agentID: () => "main", kgID: () => "", enabled })
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  return { draft: () => draft, unmount: view.unmount }
}
const key = (uid: string, version: number) => [
  "agentDraft",
  version,
  uid,
  "main",
  "",
  uid,
]

describe("cached draft refresh across account lifecycles", () => {
  it("refreshes a persisted cached draft on the first mount", async () => {
    currentUser = () => ({ uid: "user-a" })
    currentVersion = () => 0
    client.setQueryData(key("user-a", 0), { prompt: "", updatedAt: 0 })
    api.fetch.mockResolvedValue({
      prompt: "saved server draft",
      updatedAt: 2000,
    })
    const { draft } = mount(() => true)
    await waitFor(
      () => expect(draft().hydration()?.prompt).toBe("saved server draft"),
      { timeout: 2500 }
    )
    expect(api.fetch).toHaveBeenCalledTimes(1)
  })

  it("does not repeatedly refresh the same cached query on remount", async () => {
    currentUser = () => ({ uid: "user-a" })
    currentVersion = () => 0
    client.setQueryData(key("user-a", 0), { prompt: "", updatedAt: 0 })
    api.fetch.mockResolvedValue({
      prompt: "saved server draft",
      updatedAt: 2000,
    })
    const first = mount(() => true)
    await waitFor(() =>
      expect(first.draft().hydration()?.prompt).toBe("saved server draft")
    )
    first.unmount()
    const second = mount(() => true)
    await waitFor(() =>
      expect(second.draft().hydration()?.prompt).toBe("saved server draft")
    )
    // The mount refresh is queued as a microtask; observe it before checking
    // that the remount did not start a second fetch.
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    flush()
    expect(api.fetch).toHaveBeenCalledTimes(1)
  })

  it("does not repeat a cold query that was already fetching on mount", async () => {
    currentUser = () => ({ uid: "user-a" })
    currentVersion = () => 0
    let resolveFetch!: (value: unknown) => void
    api.fetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )
    const first = mount(() => true)
    await waitFor(() =>
      expect(client.getQueryState(key("user-a", 0))?.fetchStatus).toBe(
        "fetching"
      )
    )
    await Promise.resolve()
    resolveFetch({ prompt: "fetched once", updatedAt: 2000 })
    await waitFor(() =>
      expect(first.draft().hydration()?.prompt).toBe("fetched once")
    )
    first.unmount()
    const second = mount(() => true)
    await waitFor(() =>
      expect(second.draft().hydration()?.prompt).toBe("fetched once")
    )
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    flush()
    expect(api.fetch).toHaveBeenCalledTimes(1)
  })

  it("refreshes a previously seen account when it changes before the first microtask", async () => {
    const [uid, setUID] = createSignal("user-b")
    const [version, setVersion] = createSignal(1)
    currentUser = () => ({ uid: uid() })
    currentVersion = version
    client.setQueryData(key("user-b", 1), { prompt: "", updatedAt: 0 })
    api.fetch
      .mockResolvedValueOnce({ prompt: "first B", updatedAt: 2000 })
      .mockResolvedValue({ prompt: "new B", updatedAt: 3000 })
    const first = mount(() => true)
    await waitFor(() =>
      expect(first.draft().hydration()?.prompt).toBe("first B")
    )
    first.unmount()
    client.setQueryData(key("user-b", 1), { prompt: "stale B", updatedAt: 0 })
    client.setQueryData(key("user-a", 0), { prompt: "cached A", updatedAt: 0 })
    setUID("user-a")
    setVersion(0)
    const second = mount(() => true)
    setUID("user-b")
    setVersion(1)
    flush()
    await waitFor(() =>
      expect(second.draft().hydration()?.prompt).toBe("new B")
    )
    expect(api.fetch).toHaveBeenCalledTimes(2)
  })

  it("marks a cached new-account draft stale while disabled, then refreshes when enabled", async () => {
    const [uid, setUID] = createSignal("user-b")
    const [version, setVersion] = createSignal(0)
    const [enabled, setEnabled] = createSignal(true)
    currentUser = () => ({ uid: uid() })
    currentVersion = version
    client.setQueryData(key("user-a", 1), { prompt: "", updatedAt: 0 })
    api.fetch.mockImplementation((_url, _schema, options) =>
      Promise.resolve({
        prompt: options.user.uid === "user-a" ? "saved A" : "saved B",
        updatedAt: 2000,
      })
    )
    const { draft } = mount(enabled)
    await waitFor(() => expect(draft().hydration()?.prompt).toBe("saved B"))
    setEnabled(false)
    setUID("user-a")
    setVersion(1)
    flush()
    await waitFor(() =>
      expect(client.getQueryState(key("user-a", 1))?.isInvalidated).toBe(true)
    )
    expect(
      api.fetch.mock.calls.filter(
        ([, , options]) => options.user.uid === "user-a"
      )
    ).toHaveLength(0)
    setEnabled(true)
    flush()
    await waitFor(() => expect(draft().hydration()?.prompt).toBe("saved A"))
  })
})
