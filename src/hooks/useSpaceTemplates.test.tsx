import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { publishResponse, spawnResult } from "@/test/spaceTemplateFixtures"

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  notifyError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/api/spaceTemplates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/spaceTemplates")>()),
  spawnSpaceTemplate: mocks.spawn,
  publishSpaceTemplate: mocks.publish,
  unpublishSpaceTemplate: mocks.unpublish,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "uid-1" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, info: vi.fn(), error: vi.fn() },
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))

import {
  createIdempotencyKeys,
  usePublishSpaceTemplate,
  useSpawnSpaceTemplate,
  useUnpublishSpaceTemplate,
} from "./useSpaceTemplates"

const renderWithClient = <T,>(hook: () => T) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const { result } = renderHook(hook, {
    wrapper: (props) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    ),
  })
  return { result, client, invalidate }
}

const keyOf = (call: number) => mocks.spawn.mock.calls[call][2] as string
const invalidatedKeys = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map(
    ([filters]) => (filters as { queryKey: unknown[] }).queryKey
  )

let uuid = 0
beforeEach(() => {
  uuid = 0
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => `uuid-${++uuid}` as ReturnType<typeof crypto.randomUUID>
  )
  mocks.spawn.mockReset()
  mocks.publish.mockReset()
  mocks.unpublish.mockReset()
  mocks.notifyError.mockReset()
  mocks.toastSuccess.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("createIdempotencyKeys", () => {
  it("keeps one key per request until the inputs change or it is reset", () => {
    let n = 0
    const keys = createIdempotencyKeys(() => `k${++n}`)
    expect(keys.keyFor("a")).toBe("k1")
    expect(keys.keyFor("a")).toBe("k1")
    expect(keys.keyFor("b")).toBe("k2")
    keys.reset()
    expect(keys.keyFor("b")).toBe("k3")
  })

  it("forgets only one submission's key", () => {
    let n = 0
    const keys = createIdempotencyKeys(() => `k${++n}`)
    expect(keys.keyFor("a")).toBe("k1")
    expect(keys.keyFor("b")).toBe("k2")
    keys.forget("b")
    expect(keys.keyFor("a")).toBe("k1")
    expect(keys.keyFor("b")).toBe("k3")
  })

  it("keeps a failed submission's key while other inputs are tried", () => {
    let n = 0
    const keys = createIdempotencyKeys(() => `k${++n}`)
    expect(keys.keyFor("a")).toBe("k1")
    expect(keys.keyFor("b")).toBe("k2")
    // Back to the first inputs: the first request may still have landed.
    expect(keys.keyFor("a")).toBe("k1")
  })

  it("never drops an unresolved submission's key for age", () => {
    let n = 0
    const keys = createIdempotencyKeys(() => `k${++n}`)
    expect(keys.keyFor("first")).toBe("k1")
    for (let i = 0; i < 20; i++) keys.keyFor(`other-${i}`)
    // Its response may have been lost after the Space was made: same key.
    expect(keys.keyFor("first")).toBe("k1")
  })
})

describe("useSpawnSpaceTemplate", () => {
  const request = { templateId: "tpl-research", name: "Copy", version: 2 }

  it("reuses the Idempotency-Key when the same submission is retried", async () => {
    mocks.spawn
      .mockResolvedValueOnce({ err: new TypeError("Failed to fetch") })
      .mockResolvedValueOnce({ err: new TypeError("Failed to fetch") })
      .mockResolvedValueOnce({ ok: spawnResult() })
    const { result } = renderWithClient(() => useSpawnSpaceTemplate())

    await expect(result.spawn(request)).rejects.toThrow()
    expect(mocks.notifyError).toHaveBeenCalledTimes(1)
    // The person presses Create again: same inputs, same key.
    await expect(result.spawn({ ...request })).rejects.toThrow()
    expect(keyOf(1)).toBe(keyOf(0))

    // The toast's Try again replays the very same request.
    const { onRetry } = mocks.notifyError.mock.calls[1][2] as {
      onRetry: () => void
    }
    onRetry()
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(3))
    expect(keyOf(2)).toBe(keyOf(0))
    expect(mocks.spawn.mock.calls[0][1]).toEqual({ name: "Copy", version: 2 })
  })

  it("uses a new key when the inputs change or the dialog starts over", async () => {
    mocks.spawn.mockResolvedValue({ err: new TypeError("Failed to fetch") })
    const { result } = renderWithClient(() => useSpawnSpaceTemplate())

    await result.spawn(request).catch(() => {})
    await result.spawn({ ...request, name: "Another name" }).catch(() => {})
    expect(keyOf(1)).not.toBe(keyOf(0))

    result.startOver()
    await result.spawn({ ...request, name: "Another name" }).catch(() => {})
    expect(keyOf(2)).not.toBe(keyOf(1))
  })

  it("retries an idempotency conflict with a new key, and finishes through onSpawned", async () => {
    mocks.spawn
      .mockResolvedValueOnce({
        err: new DittoBackendError({
          status: 409,
          message: "conflict",
          code: "idempotency_conflict",
        }),
      })
      .mockResolvedValueOnce({ ok: spawnResult() })
    const onSpawned = vi.fn()
    const { result } = renderWithClient(() =>
      useSpawnSpaceTemplate({ onSpawned })
    )
    await result.spawn(request).catch(() => {})
    const { onRetry } = mocks.notifyError.mock.calls[0][2] as {
      onRetry: () => void
    }
    onRetry()
    await vi.waitFor(() => expect(onSpawned).toHaveBeenCalledTimes(1))
    expect(keyOf(1)).not.toBe(keyOf(0))
  })

  it("drops the key after an idempotency conflict", async () => {
    mocks.spawn.mockResolvedValue({
      err: new DittoBackendError({
        status: 409,
        message: "conflict",
        code: "idempotency_conflict",
      }),
    })
    const { result } = renderWithClient(() => useSpawnSpaceTemplate())
    await result.spawn(request).catch(() => {})
    await result.spawn(request).catch(() => {})
    expect(keyOf(1)).not.toBe(keyOf(0))
  })

  it("refreshes Spaces, plan usage and templates after creating", async () => {
    mocks.spawn.mockResolvedValue({
      ok: spawnResult({
        space: {
          appID: "app-org",
          name: "Org copy",
          ownerCompanyID: "org-1",
        },
      }),
    })
    const { result, invalidate } = renderWithClient(() =>
      useSpawnSpaceTemplate()
    )
    const created = await result.spawn({ ...request, companyId: "org-1" })
    expect(created.space.appID).toBe("app-org")
    expect(mocks.spawn.mock.calls[0][1]).toEqual({
      name: "Copy",
      companyId: "org-1",
      version: 2,
    })
    expect(invalidatedKeys(invalidate)).toEqual(
      expect.arrayContaining([
        ["accessibleKnowledgeGraphs"],
        ["dedicatedGraphs"],
        ["entitlements"],
        ["spaceTemplates"],
        ["companyGraphs", "org-1"],
      ])
    )
    // A created Space is done: the next submission is a new request.
    await result.spawn(request)
    expect(keyOf(1)).not.toBe(keyOf(0))
  })

  it("switches by the access list's alias once it lists the new Space", () => {
    const { result, client } = renderWithClient(() => useSpawnSpaceTemplate())
    const space = spawnResult().space
    expect(result.aliasFor(space)).toBe("app-new")
    client.setQueryData(["accessibleKnowledgeGraphs", "uid-1"], {
      knowledgeGraphs: [{ alias: "research-copy", appID: "app-new" }],
    })
    expect(result.aliasFor(space)).toBe("research-copy")
  })
})

describe("usePublishSpaceTemplate", () => {
  it("does not refresh the list for a dry run, and does for a publish", async () => {
    mocks.publish.mockResolvedValueOnce({
      ok: publishResponse({ dryRun: true, template: null, version: null }),
    })
    mocks.publish.mockResolvedValueOnce({ ok: publishResponse() })
    const { result, invalidate } = renderWithClient(() =>
      usePublishSpaceTemplate()
    )
    await result.mutate({
      spaceAppId: "app-research",
      visibility: "private",
      dryRun: true,
    })
    expect(invalidate).not.toHaveBeenCalled()
    await result.mutate({ spaceAppId: "app-research", visibility: "private" })
    expect(invalidatedKeys(invalidate)).toEqual([["spaceTemplates"]])
  })

  it("leaves failures to the dialog, which shows them in place", async () => {
    const boom = new Error("boom")
    mocks.publish.mockResolvedValue({ err: boom })
    const { result } = renderWithClient(() => usePublishSpaceTemplate())
    await expect(
      result.mutate({ spaceAppId: "a", visibility: "private", dryRun: true })
    ).rejects.toBe(boom)
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })
})

describe("useUnpublishSpaceTemplate", () => {
  it("refreshes templates and confirms", async () => {
    mocks.unpublish.mockResolvedValue({
      ok: { template: publishResponse().template },
    })
    const { result, invalidate } = renderWithClient(() =>
      useUnpublishSpaceTemplate()
    )
    await result.mutate("tpl-research")
    expect(invalidatedKeys(invalidate)).toEqual([["spaceTemplates"]])
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Template no longer offered"
    )
  })
})
