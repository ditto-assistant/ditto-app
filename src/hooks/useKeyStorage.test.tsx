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
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mockUser,
    isAuthenticated: () => true,
  }),
}))

import { useSavedKeys } from "./useKeyStorage"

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
