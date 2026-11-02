import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { usePromptStorage } from "./usePromptStorage"
import {
  closeConnectorDittoChat,
  openConnectorDittoChat,
} from "@/components/shell/connectorDittoChatState"

const api = vi.hoisted(() => ({
  save: vi.fn(async (..._args: unknown[]) => ({ ok: {} })),
  remove: vi.fn(async (..._args: unknown[]) => ({ ok: {} })),
}))

let currentUser: () => { uid: string } | null
let currentVersion: () => number
let currentThread: () => string | null

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => currentUser(),
    accountScopedStateVersion: () => currentVersion(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => currentThread() }),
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
  saveAgentDraft: (
    id: string,
    kg: string,
    prompt: string,
    metadata?: unknown
  ) =>
    metadata === undefined
      ? api.save(id, kg, prompt)
      : api.save(id, kg, prompt, metadata),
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
    currentThread = () => null
    closeConnectorDittoChat()
    queryClient = new QueryClient()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    closeConnectorDittoChat()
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
    flush()
    expect(api.save).not.toHaveBeenCalled()

    storage.savePrompt("B private draft")
    await vi.advanceTimersByTimeAsync(350)
    flush()
    expect(api.save).toHaveBeenCalledTimes(1)
    flush()
    expect(api.save).toHaveBeenCalledWith("main", "", "B private draft")
  })

  it("marks private connector drafts and changes composer scope by destination", async () => {
    currentThread = () => "connector-session"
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

    const providerScope = storage.scopeKey()
    openConnectorDittoChat("connector-session")
    flush()
    expect(storage.scopeKey()).not.toBe(providerScope)

    storage.savePrompt("private question")
    flush()
    expect(storage.hydration()?.prompt).toBe("private question")
    flush()
    expect(storage.hydration()?.meta?.composerMode).toBe("ditto")

    await vi.advanceTimersByTimeAsync(350)
    flush()
    expect(api.save).toHaveBeenCalledWith(
      "connector-session",
      "",
      "private question",
      { composerMode: "ditto" }
    )

    closeConnectorDittoChat()
    flush()
    expect(storage.hydration()?.prompt).toBe("private question")
    flush()
    expect(storage.scopeKey()).toBe(providerScope)
  })

  it("does not hydrate a provider draft into the regular Ditto composer", () => {
    currentThread = () => "connector-session"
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

    storage.savePrompt("post this to Slack", { composerMode: "thread" })
    flush()
    expect(storage.hydration()?.prompt).toBe("")
  })
})
