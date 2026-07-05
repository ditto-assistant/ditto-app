/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type Setter } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import { ThreadProvider, useThreads } from "./useThreads"

const authMocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  accountScopedStateVersion: () => 0 as number,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: authMocks.user,
    accountScopedStateVersion: authMocks.accountScopedStateVersion,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    data: { items: [] },
    isPending: false,
    isLoading: false,
    isFetching: false,
  }),
}))

type ThreadsContext = ReturnType<typeof useThreads>

let queryClient: QueryClient
let setAccountScopedStateVersion: Setter<number>

function makeSession(id: string): Session {
  return {
    id,
    type: "chat",
    title: "Work",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-07-03T00:00:00.000Z",
    updatedAt: "2026-07-03T00:00:00.000Z",
  }
}

function renderThreadProvider() {
  let threads!: ThreadsContext

  const Harness = () => {
    threads = useThreads()
    return null
  }

  render(() => (
    <QueryClientProvider client={queryClient}>
      <ThreadProvider>
        <Harness />
      </ThreadProvider>
    </QueryClientProvider>
  ))

  return () => threads
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const [version, setVersion] = createSignal(0)
  authMocks.accountScopedStateVersion = version
  setAccountScopedStateVersion = setVersion
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("ThreadProvider", () => {
  it("clears selected and edited thread state when account-scoped state resets", async () => {
    const threads = renderThreadProvider()

    threads().setActiveThreadId("thread-1")
    threads().setEditingSession(makeSession("thread-1"))

    expect(threads().activeThreadId()).toBe("thread-1")
    expect(threads().editingSession()?.id).toBe("thread-1")

    setAccountScopedStateVersion(1)

    await waitFor(() => {
      expect(threads().activeThreadId()).toBeNull()
      expect(threads().editingSession()).toBeNull()
    })
  })
})
