/// <reference lib="dom" />
import { render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, Suspense } from "solid-js"
import { describe, expect, it, vi } from "vitest"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  return { promise: new Promise((done) => (resolve = done)), resolve }
}
const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  uid: "grant-user",
  revision: (() => 0) as () => number,
  error: undefined as Error | undefined,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return { uid: state.uid }
    },
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useOAuthGrants: () =>
    useQuery(() => {
      state.revision()
      return {
        queryKey: ["oauth-grants", state.uid],
        queryFn: () =>
          (state.error
            ? Promise.reject(state.error)
            : state.pending?.promise) ??
          Promise.resolve({
            grants: [
              {
                id: "grant-1",
                name: "Spend app",
                clientId: "client",
                scope: "credits:spend",
                spentTokens: 1,
                spendLimitTokens: 2,
              },
            ],
          }),
        retry: false,
        staleTime: Infinity,
      }
    }),
  useRevokeOAuthGrant: () => ({ isPending: false, mutate: vi.fn() }),
}))
import AppSpendingGrants from "./AppSpendingGrants"

describe("AppSpendingGrants query reset", () => {
  it("keeps its populated grant row mounted through a delayed reset", async () => {
    const [revision, setRevision] = createSignal(0)
    state.revision = revision
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Suspense fallback={<p data-testid="suspended">Loading</p>}>
          <AppSpendingGrants />
        </Suspense>
      </QueryClientProvider>
    ))
    const row = await screen.findByRole("button", { name: "Revoke Spend app" })
    row.focus()
    const pending = deferred<unknown>()
    state.pending = pending
    void client.resetQueries({ queryKey: ["oauth-grants", "grant-user"] })
    await waitFor(() =>
      expect(
        client.getQueryState(["oauth-grants", "grant-user"])
      ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
    )
    expect(screen.queryByTestId("suspended")).toBeNull()
    expect(screen.getByRole("button", { name: "Revoke Spend app" })).toBe(row)
    pending.resolve({
      grants: [
        {
          id: "grant-1",
          name: "Spend app refreshed",
          clientId: "client",
          scope: "credits:spend",
          spentTokens: 1,
          spendLimitTokens: 2,
        },
      ],
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Revoke Spend app refreshed" })
      ).toBe(row)
    )
    expect(document.activeElement).toBe(row)
    client.setQueryData(["oauth-grants", "other-user"], {
      grants: [
        {
          id: "grant-2",
          name: "Other app",
          clientId: "other",
          scope: "credits:spend",
        },
      ],
    })
    state.uid = "other-user"
    setRevision(1)
    await screen.findByRole("button", { name: "Revoke Other app" })
    expect(
      screen.queryByRole("button", { name: "Revoke Spend app refreshed" })
    ).toBeNull()
    state.error = new Error("HTTP 403")
    await client.refetchQueries({
      queryKey: ["oauth-grants", "other-user"],
      exact: true,
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Revoke Other app" })
      ).toBeNull()
    )
    client.clear()
  })
})
