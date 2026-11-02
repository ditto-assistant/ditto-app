import { renderHook, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-a" }),
  fetch: vi.fn(),
  fetchQuery: vi.fn(({ queryFn }: { queryFn: () => Promise<unknown> }) =>
    queryFn()
  ),
}))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.user }) }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
vi.mock("@tanstack/solid-query", async (original) => ({
  ...(await original<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ fetchQuery: mocks.fetchQuery }),
}))

import { useResolvedAccessibleKnowledgeGraphAlias } from "./useAccessibleKnowledgeGraphs"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

describe("redirected graph alias lookup", () => {
  beforeEach(() => {
    mocks.fetch.mockReset()
    mocks.fetchQuery.mockClear()
    mocks.user = () => ({ uid: "user-a" })
  })

  it("fetches enabled aliases and exposes success and failure", async () => {
    const first = deferred<{ alias: string }>()
    const second = deferred<{ alias: string }>()
    mocks.fetch
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const [alias, setAlias] = createSignal("old/graph")
    const [enabled, setEnabled] = createSignal(false)
    const hook = renderHook(() =>
      useResolvedAccessibleKnowledgeGraphAlias(alias, enabled)
    )
    expect(mocks.fetch).not.toHaveBeenCalled()
    setEnabled(true)
    flush()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    expect(mocks.fetch.mock.calls[0]?.[0]).toContain("alias=old%2Fgraph")
    expect(hook.result.isPending).toBe(true)
    first.resolve({ alias: "canonical" })
    await waitFor(() => expect(hook.result.data?.alias).toBe("canonical"))
    expect(hook.result.isSuccess).toBe(true)
    setAlias("other")
    flush()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    second.reject(new Error("not found"))
    await waitFor(() => expect(hook.result.isPending).toBe(false))
    expect(hook.result.isSuccess).toBe(false)
    expect(hook.result.data).toBeUndefined()
    hook.cleanup()
  })

  it("ignores an old response after switching away and back to the same alias", async () => {
    const old = deferred<{ alias: string }>()
    const other = deferred<{ alias: string }>()
    const fresh = deferred<{ alias: string }>()
    mocks.fetch
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(other.promise)
      .mockReturnValueOnce(fresh.promise)
    const [alias, setAlias] = createSignal("a")
    const hook = renderHook(() =>
      useResolvedAccessibleKnowledgeGraphAlias(alias, () => true)
    )
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    setAlias("b")
    flush()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    setAlias("a")
    flush()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(3))
    fresh.resolve({ alias: "fresh" })
    await waitFor(() => expect(hook.result.data?.alias).toBe("fresh"))
    old.resolve({ alias: "stale" })
    other.resolve({ alias: "other" })
    await Promise.resolve()
    flush()
    expect(hook.result.data?.alias).toBe("fresh")
    hook.cleanup()
  })

  it("never exposes an old account's answer after an account switch", async () => {
    const old = deferred<{ alias: string }>()
    const fresh = deferred<{ alias: string }>()
    mocks.fetch
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise)
    const [user, setUser] = createSignal({ uid: "user-a" })
    mocks.user = user
    const hook = renderHook(() =>
      useResolvedAccessibleKnowledgeGraphAlias(
        () => "team/graph",
        () => true
      )
    )
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    setUser({ uid: "user-b" })
    flush()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    expect(mocks.fetch.mock.calls[1]?.[2]).toMatchObject({
      user: { uid: "user-b" },
    })
    old.resolve({ alias: "old-account" })
    await Promise.resolve()
    flush()
    expect(hook.result.data).toBeUndefined()
    fresh.resolve({ alias: "new-account" })
    await waitFor(() => expect(hook.result.data?.alias).toBe("new-account"))
    hook.cleanup()
  })
})
