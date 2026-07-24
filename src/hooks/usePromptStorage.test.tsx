/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { usePromptStorage } from "./usePromptStorage"

const api = vi.hoisted(() => ({
  save: vi.fn(async (..._args: unknown[]) => ({ ok: {} })),
  remove: vi.fn(async (..._args: unknown[]) => ({ ok: {} })),
}))

let currentUser: () => { uid: string } | null
let currentVersion: () => number

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => currentUser(),
    accountScopedStateVersion: () => currentVersion(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => null }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    status: "main",
    label: "Main memory",
    canWrite: true,
    ready: true,
  }),
}))
vi.mock("@/api/userDrafts", () => ({
  MAIN_SESSION_ID: "main",
  AgentDraftSchema: {},
  agentDraftPath: (id: string, kg: string) => `/draft/${id}?kg=${kg}`,
  saveAgentDraft: (id: string, kg: string, prompt: string) =>
    api.save(id, kg, prompt),
  deleteAgentDraft: (id: string, kg: string) => api.remove(id, kg),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isPending: false, data: undefined, error: null }),
}))

describe("usePromptStorage account-bound debounce", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.useFakeTimers()
    api.save.mockClear()
    api.remove.mockClear()
    queryClient = new QueryClient()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.useRealTimers()
  })

  it("cancels an A draft before it can execute with B authentication", async () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-a",
    })
    const [version, setVersion] = createSignal(0)
    currentUser = user
    currentVersion = version
    let storage!: ReturnType<typeof usePromptStorage>

    const Harness = () => {
      storage = usePromptStorage()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    storage.savePrompt("A private draft")
    setUser({ uid: "user-b" })
    setVersion(1)
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).not.toHaveBeenCalled()

    storage.savePrompt("B private draft")
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.save).toHaveBeenCalledWith("main", "", "B private draft")
  })
})
