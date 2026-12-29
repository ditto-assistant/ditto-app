/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemo, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { KeyStorageStatus } from "@/api/keyStorage"

const fetchDittoAPIOrThrow = vi.hoisted(() => vi.fn())
const mockUser = vi.hoisted(() => ({
  uid: "keys-user",
  getIdToken: async () => "test-token",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow,
  fetchDittoAPI: async () => ({ ok: { keys: [] } }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mockUser,
    isAuthenticated: () => true,
  }),
}))

import {
  useDeleteUserKeys,
  useSavedKeys,
  useUpdateUserKeys,
  useUpsertUserKeys,
} from "./useKeyStorage"
import { OPENROUTER_MODELS_SYNC_QUERY_KEY } from "./useModelsSync"

let client: QueryClient | undefined

beforeEach(() => {
  fetchDittoAPIOrThrow.mockReset()
})

afterEach(() => {
  cleanup()
  client?.clear()
  client = undefined
})

describe("useSavedKeys", () => {
  it("publishes detached key snapshots and updates when a refetch reconciles in place", async () => {
    const initial: KeyStorageStatus[] = [
      {
        id: "key-1",
        provider: "openai",
        label: "",
        configured: true,
        enabled: true,
        modelAllow: [],
        modelDeny: [],
      },
    ]
    const updated: KeyStorageStatus[] = [
      {
        id: "key-1",
        provider: "openai",
        label: "",
        configured: true,
        enabled: false,
        modelAllow: [],
        modelDeny: [],
      },
    ]
    fetchDittoAPIOrThrow
      .mockResolvedValueOnce({ keys: initial })
      .mockResolvedValueOnce({ keys: updated })

    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    let savedKeys!: ReturnType<typeof useSavedKeys>
    let serialized!: () => string

    render(() => (
      <QueryClientProvider client={client!}>
        {(() => {
          savedKeys = useSavedKeys()
          serialized = createMemo(() => JSON.stringify(savedKeys()))
          return null
        })()}
      </QueryClientProvider>
    ))

    await waitFor(() => expect(savedKeys()).toEqual(initial))
    const retained = savedKeys()

    await client.refetchQueries({ queryKey: ["keyStorage", "keys-user"] })
    await waitFor(() => expect(serialized()).toBe(JSON.stringify(updated)))
    flush()

    // The previously retained snapshot must stay detached from in-place reconciliation.
    expect(savedKeys()).not.toBe(retained)
    expect(retained).toEqual(initial)
    expect(savedKeys()).toEqual(updated)
  })
})

describe("a changed key", () => {
  // The labels in the list depend on whose key answers.
  it.each([
    ["added", () => useUpsertUserKeys(), [{ provider: "openai", key: "k" }]],
    [
      "switched",
      () => useUpdateUserKeys(),
      [{ provider: "openai", enabled: false }],
    ],
    ["removed", () => useDeleteUserKeys(), ["openai"]],
  ])("refreshes the synced model list when %s", async (_name, hook, input) => {
    client = new QueryClient()
    const list = [...OPENROUTER_MODELS_SYNC_QUERY_KEY, "keys-user"]
    client.setQueryData(list, { models: [], syncedAt: 1 })
    let mutation!: { mutateAsync?: unknown; mutate: (value: any) => unknown }
    render(() => (
      <QueryClientProvider client={client!}>
        {(() => {
          mutation = hook() as typeof mutation
          return null
        })()}
      </QueryClientProvider>
    ))
    expect(client.getQueryState(list)?.isInvalidated).toBe(false)
    void mutation.mutate(input)
    await waitFor(() =>
      expect(client!.getQueryState(list)?.isInvalidated).toBe(true)
    )
  })
})
