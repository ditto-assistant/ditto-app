/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { describe, expect, it, vi } from "vitest"
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  return { promise: new Promise((done) => (resolve = done)), resolve }
}
const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  uid: "sharing-user",
  revision: (() => 0) as () => number,
  error: undefined as Error | undefined,
  data: undefined as unknown,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return { uid: state.uid }
    },
  }),
}))
vi.mock("@/hooks/useAppGrants", () => ({
  useAppGrants: () =>
    useQuery(() => {
      state.revision()
      return {
        queryKey: ["app-grants", state.uid],
        queryFn: () =>
          (state.error
            ? Promise.reject(state.error)
            : state.pending?.promise) ??
          (state.data && Promise.resolve(state.data)) ??
          Promise.resolve({
            pending: [
              {
                id: 1,
                appID: "app-1",
                scope: "memories:read:main",
                kgID: "main",
                isMain: true,
                status: "pending",
                grantedAt: new Date(),
                appName: "Planner",
                adminEmail: "owner@example.com",
              },
            ],
            grants: [],
            apps: [{ appID: "app-1", name: "Planner" }],
          }),
        retry: false,
        staleTime: Infinity,
      }
    }),
  useApproveAppGrants: () => ({ isPending: false, mutate: vi.fn() }),
  useDeclineAppGrants: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeAppGrants: () => ({ isPending: false, mutate: vi.fn() }),
  scopeLabel: (s: string) => s,
}))
const confirm = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: confirm }),
}))
import AppDataSharing from "./AppDataSharing"
describe("AppDataSharing query reset", () => {
  it("keeps a selected pending scope card through reset and accepts an empty authority", async () => {
    const [revision, setRevision] = createSignal(0)
    state.revision = revision
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="suspended">Loading</p>}>
          <AppDataSharing />
        </Loading>
      </QueryClientProvider>
    ))
    const scope = await screen.findByRole("button", {
      name: /memories:read:main/i,
    })
    await fireEvent.click(scope)
    expect(scope).toHaveAttribute("aria-pressed", "true")
    scope.focus()
    const pending = deferred<unknown>()
    state.pending = pending
    void client.resetQueries({ queryKey: ["app-grants", "sharing-user"] })
    await waitFor(() =>
      expect(
        client.getQueryState(["app-grants", "sharing-user"])
      ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
    )
    expect(screen.queryByTestId("suspended")).toBeNull()
    expect(screen.getByRole("button", { name: /memories:read:main/i })).toBe(
      scope
    )
    expect(scope).toHaveAttribute("aria-pressed", "true")
    const refreshed = {
      pending: [
        {
          id: 1,
          appID: "app-1",
          scope: "memories:read:main",
          kgID: "main",
          isMain: true,
          status: "pending",
          appName: "Planner updated",
          adminEmail: "new@example.com",
        },
      ],
      grants: [],
      apps: [],
    }
    pending.resolve(refreshed)
    await screen.findByText("Planner updated")
    expect(screen.getByRole("button", { name: /memories:read:main/i })).toBe(
      scope
    )
    expect(scope).toHaveAttribute("aria-pressed", "true")
    expect(document.activeElement).toBe(scope)
    client.setQueryData(["app-grants", "other-user"], {
      ...refreshed,
      pending: refreshed.pending.map((g) => ({
        ...g,
        appName: "Other user planner",
      })),
    })
    state.uid = "other-user"
    setRevision(1)
    await screen.findByText("Other user planner")
    expect(
      screen.getByRole("button", { name: /memories:read:main/i })
    ).toHaveAttribute("aria-pressed", "false")
    client.setQueryData(
      ["app-grants", "other-user"],
      { pending: [], grants: [], apps: [] },
      { updatedAt: Date.now() + 1 }
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /memories:read:main/i })
      ).toBeNull()
    )
    expect(
      screen.getByText("No apps have access to your memories.")
    ).toBeInTheDocument()
    // A new response must not reuse an object retained by the keyed query projection.
    client.setQueryData(
      ["app-grants", "other-user"],
      structuredClone(refreshed),
      {
        updatedAt: Date.now() + 2,
      }
    )
    await screen.findByText("Planner updated")
    state.error = new Error("HTTP 401")
    await client.refetchQueries({
      queryKey: ["app-grants", "other-user"],
      exact: true,
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /memories:read:main/i })
      ).toBeNull()
    )
    client.clear()
  })

  // A click handler has no reactive owner. Building the confirmation's <T>
  // content there throws NoOwnerError in production Solid; dev Solid only
  // warns, so the warning is the signal (DITTO-1936).
  it("asks to disconnect an app from an ownerless click", async () => {
    state.uid = "disconnect-user"
    state.revision = () => 0
    state.error = undefined
    state.pending = undefined
    state.data = {
      pending: [],
      grants: [
        {
          id: 2,
          appID: "app-1",
          scope: "memories:read:main",
          kgID: "main",
          isMain: true,
          status: "active",
          grantedAt: new Date(),
          appName: "Planner",
        },
      ],
      apps: [{ appID: "app-1", name: "Planner" }],
    }
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <AppDataSharing />
        </Loading>
      </QueryClientProvider>
    ))
    const disconnect = await screen.findByRole("button", {
      name: "Disconnect",
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await fireEvent.click(disconnect)
    const ownerless = warn.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("NO_OWNER"))
    )
    warn.mockRestore()
    expect(ownerless).toEqual([])
    expect(confirm).toHaveBeenCalledOnce()
    expect(confirm.mock.calls[0]![0].content).toBeTypeOf("function")
    client.clear()
  })
})
