import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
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
  AgentDraftSchema: {},
  agentDraftPath: (id: string) => `/draft/${id}`,
  saveAgentDraft: (...args: unknown[]) => mocks.save(...args),
  deleteAgentDraft: (...args: unknown[]) => mocks.remove(...args),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetch(...args),
}))

import { ComposeProvider, useComposeContext } from "@/contexts/ComposeContext"

let client: QueryClient
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  mocks.fetch.mockReset()
  mocks.save.mockReset().mockResolvedValue({ ok: {} })
  mocks.remove.mockReset().mockResolvedValue({ ok: {} })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.useRealTimers()
})

describe("account draft restoration", () => {
  it.each(["user-first", "version-first"])(
    "restores a late account draft after %s",
    async (order) => {
      const [user, setUser] = createSignal<{ uid: string } | null>({
        uid: "user-b",
      })
      const [version, setVersion] = createSignal(0)
      currentUser = user
      currentVersion = version
      let resolveA!: (value: unknown) => void
      const responseA = new Promise((resolve) => {
        resolveA = resolve
      })
      mocks.fetch.mockImplementation((_url, _schema, options) =>
        options.user.uid === "user-a"
          ? responseA
          : Promise.resolve({ prompt: "B draft", updatedAt: 1000 })
      )
      let compose!: ReturnType<typeof useComposeContext>
      const Probe = () => {
        compose = useComposeContext()
        return null
      }
      render(() => (
        <QueryClientProvider client={client}>
          <ComposeProvider>
            <Probe />
          </ComposeProvider>
        </QueryClientProvider>
      ))
      await waitFor(() => expect(compose.message()).toBe("B draft"))
      compose.setMessage("B unsent edits")
      flush()
      if (order === "user-first") {
        setUser({ uid: "user-a" })
        flush()
        setVersion(1)
      } else {
        setVersion(1)
        flush()
        setUser({ uid: "user-a" })
      }
      flush()
      resolveA({ prompt: "A saved draft", updatedAt: 2000 })
      await waitFor(() => expect(compose.message()).toBe("A saved draft"), {
        timeout: 5000,
      })
    }
  )

  it("recovers from a blank saved query with a reused account generation", async () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-b",
    })
    const [version, setVersion] = createSignal(0)
    currentUser = user
    currentVersion = version
    client.setQueryData(["agentDraft", 1, "user-a", "main", "", "user-a"], {
      prompt: "",
      updatedAt: 0,
    })
    mocks.fetch.mockImplementation((_url, _schema, options) =>
      Promise.resolve(
        options.user.uid === "user-a"
          ? { prompt: "A saved draft", updatedAt: 2000 }
          : { prompt: "B draft", updatedAt: 1000 }
      )
    )
    let compose!: ReturnType<typeof useComposeContext>
    const Probe = () => {
      compose = useComposeContext()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <ComposeProvider>
          <Probe />
        </ComposeProvider>
      </QueryClientProvider>
    ))
    await waitFor(() => expect(compose.message()).toBe("B draft"))
    setUser({ uid: "user-a" })
    setVersion(1)
    flush()
    await waitFor(() => expect(compose.message()).toBe("A saved draft"), {
      timeout: 2500,
    })
  })

  it("does not overwrite text typed while the account draft refresh is in flight", async () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-b",
    })
    const [version, setVersion] = createSignal(0)
    currentUser = user
    currentVersion = version
    client.setQueryData(["agentDraft", 1, "user-a", "main", "", "user-a"], {
      prompt: "",
      updatedAt: 0,
    })
    let resolveA!: (value: unknown) => void
    const responseA = new Promise((resolve) => {
      resolveA = resolve
    })
    mocks.fetch.mockImplementation((_url, _schema, options) =>
      options.user.uid === "user-a"
        ? responseA
        : Promise.resolve({ prompt: "B draft", updatedAt: 1000 })
    )
    let compose!: ReturnType<typeof useComposeContext>
    const Probe = () => {
      compose = useComposeContext()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <ComposeProvider>
          <Probe />
        </ComposeProvider>
      </QueryClientProvider>
    ))
    await waitFor(() => expect(compose.message()).toBe("B draft"))
    setUser({ uid: "user-a" })
    setVersion(1)
    flush()
    await waitFor(() =>
      expect(
        mocks.fetch.mock.calls.some(
          ([, , options]) => options.user.uid === "user-a"
        )
      ).toBe(true)
    )
    compose.setMessage("new text typed in A")
    flush()
    resolveA({ prompt: "older server text", updatedAt: 1000 })
    await waitFor(() =>
      expect(
        client.getQueryState(["agentDraft", 1, "user-a", "main", "", "user-a"])
          ?.fetchStatus
      ).toBe("idle")
    )
    expect(compose.message()).toBe("new text typed in A")
  })

  it("starts only one request when switching to an uncached account", async () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-b",
    })
    const [version, setVersion] = createSignal(0)
    currentUser = user
    currentVersion = version
    let resolveA!: (value: unknown) => void
    const responseA = new Promise((resolve) => {
      resolveA = resolve
    })
    mocks.fetch.mockImplementation((_url, _schema, options) =>
      options.user.uid === "user-a"
        ? responseA
        : Promise.resolve({ prompt: "B draft", updatedAt: 1000 })
    )
    let compose!: ReturnType<typeof useComposeContext>
    const Probe = () => {
      compose = useComposeContext()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <ComposeProvider>
          <Probe />
        </ComposeProvider>
      </QueryClientProvider>
    ))
    await waitFor(() => expect(compose.message()).toBe("B draft"))
    setUser({ uid: "user-a" })
    setVersion(1)
    flush()
    await waitFor(() =>
      expect(
        mocks.fetch.mock.calls.filter(
          ([, , options]) => options.user.uid === "user-a"
        )
      ).toHaveLength(1)
    )
    resolveA({ prompt: "A draft", updatedAt: 2000 })
    await waitFor(() => expect(compose.message()).toBe("A draft"))
    expect(
      mocks.fetch.mock.calls.filter(
        ([, , options]) => options.user.uid === "user-a"
      )
    ).toHaveLength(1)
  })
})
