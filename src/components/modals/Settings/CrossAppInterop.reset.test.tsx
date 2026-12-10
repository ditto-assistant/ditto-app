import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CrossAppInterop from "./CrossAppInterop"

const state = vi.hoisted(() => ({
  uid: "a",
  revision: (() => 0) as () => number,
  fetch: vi.fn<(key: string) => Promise<unknown>>(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return state.uid ? { uid: state.uid } : undefined
    },
  }),
}))
vi.mock("@/lib/useDittoQuery", async () => {
  const { useQuery } = await import("@tanstack/solid-query")
  return {
    useDittoQuery: (options: { queryKey: string | string[] }) =>
      useQuery(() => {
        state.revision()
        const key =
          typeof options.queryKey === "string"
            ? options.queryKey
            : options.queryKey[0]
        return {
          queryKey: [key, state.uid],
          queryFn: () => state.fetch(key),
          staleTime: Infinity,
          retry: false,
        }
      }),
  }
})
const confirm = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: confirm }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const apps = {
  apps: [
    { appId: "one", name: "One" },
    { appId: "two", name: "Two" },
    { appId: "three", name: "Three" },
  ],
}
const grants = {
  grants: [
    {
      id: 1,
      granteeAppID: "one",
      granterAppID: "two",
      scope: "memories:read:app",
      status: "active",
      allowAll: false,
    },
    {
      id: 2,
      granteeAppID: "three",
      granterAppID: "two",
      scope: "memories:read:app",
      status: "active",
      allowAll: false,
    },
  ],
}
let client: QueryClient
let setRevision: (n: number) => number
beforeEach(() => {
  client = new QueryClient()
  state.uid = "a"
  const [revision, update] = createSignal(0)
  state.revision = revision
  setRevision = update
  confirm.mockReset()
  state.fetch.mockReset()
  state.fetch.mockImplementation(() => new Promise(() => {}))
  client.setQueryData(["storeApps", "a"], structuredClone(apps))
  client.setQueryData(["crossAppGrants", "a"], structuredClone(grants))
})
afterEach(() => {
  cleanup()
  client.clear()
})
function mount() {
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>Suspended</p>}>
        <CrossAppInterop />
      </Loading>
    </QueryClientProvider>
  ))
  const grantee = screen.getByLabelText("App to grant access to")
  const granter = screen.getByLabelText("Workspace the app can read")
  fireEvent.change(grantee, { target: { value: "one" } })
  flush()
  fireEvent.change(granter, { target: { value: "two" } })
  flush()
  granter.focus()
  return { grantee, granter }
}
describe("Cross-app access query resets", () => {
  it.each(["storeApps", "crossAppGrants"])(
    "keeps populated draft and distinct grant rows through %s pending and fresh responses",
    async (key) => {
      const { grantee, granter } = mount()
      const rowOne = screen.getByRole("button", { name: "Revoke One access" })
      const rowThree = screen.getByRole("button", {
        name: "Revoke Three access",
      })
      let resolve!: (value: unknown) => void
      state.fetch.mockImplementation(
        () =>
          new Promise((done) => {
            resolve = done
          })
      )
      void client.resetQueries({ queryKey: [key, "a"], exact: true })
      await waitFor(() => {
        expect(client.getQueryState([key, "a"])).toMatchObject({
          status: "pending",
          fetchStatus: "fetching",
        })
        expect(screen.queryByText("Suspended")).toBeNull()
        expect(screen.getByLabelText("App to grant access to")).toBe(grantee)
        expect(screen.getByLabelText("Workspace the app can read")).toBe(
          granter
        )
        expect(grantee).toHaveValue("one")
        expect(granter).toHaveValue("two")
        expect(document.activeElement).toBe(granter)
        expect(screen.getByRole("button", { name: "Revoke One access" })).toBe(
          rowOne
        )
        expect(
          screen.getByRole("button", { name: "Revoke Three access" })
        ).toBe(rowThree)
      })
      resolve(
        key === "storeApps"
          ? {
              apps: apps.apps.map((a) => ({ ...a, name: a.name + " Updated" })),
            }
          : {
              grants: grants.grants
                .map((g) => ({ ...g, grantedAt: new Date() }))
                .reverse(),
            }
      )
      await waitFor(() =>
        expect(client.getQueryState([key, "a"])).toMatchObject({
          status: "success",
          fetchStatus: "idle",
        })
      )
      await waitFor(() => {
        expect(
          screen.getByRole("button", {
            name:
              key === "storeApps"
                ? "Revoke One Updated access"
                : "Revoke One access",
          })
        ).toBe(rowOne)
        expect(
          screen.getByRole("button", {
            name:
              key === "storeApps"
                ? "Revoke Three Updated access"
                : "Revoke Three access",
          })
        ).toBe(rowThree)
        expect(grantee).toHaveValue("one")
        expect(granter).toHaveValue("two")
        expect(document.activeElement).toBe(granter)
      })
    }
  )
  it("clears old account data and drafts even when the next account has the same app IDs", async () => {
    mount()
    client.setQueryData(["storeApps", "b"], structuredClone(apps))
    client.setQueryData(["crossAppGrants", "b"], { grants: [] })
    state.uid = "b"
    setRevision(1)
    flush()
    await waitFor(() => {
      expect(screen.getByLabelText("App to grant access to")).toHaveValue("")
      expect(screen.getByLabelText("Workspace the app can read")).toHaveValue(
        ""
      )
      expect(
        screen.queryByRole("button", { name: "Revoke One access" })
      ).toBeNull()
    })
  })
  it("applies authoritative empty options and grants and clears both on denied access", async () => {
    mount()
    client.setQueryData(
      ["storeApps", "a"],
      { apps: [] },
      { updatedAt: Date.now() + 1 }
    )
    client.setQueryData(
      ["crossAppGrants", "a"],
      { grants: [] },
      { updatedAt: Date.now() + 1 }
    )
    await waitFor(() => {
      expect(screen.queryByLabelText("App to grant access to")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Revoke One access" })
      ).toBeNull()
    })
    client.setQueryData(["storeApps", "a"], structuredClone(apps), {
      updatedAt: Date.now() + 2,
    })
    client.setQueryData(["crossAppGrants", "a"], structuredClone(grants), {
      updatedAt: Date.now() + 2,
    })
    await screen.findByRole("button", { name: "Revoke One access" })
    state.fetch.mockRejectedValue(new Error("HTTP 403"))
    await client.refetchQueries({
      queryKey: ["crossAppGrants", "a"],
      exact: true,
    })
    await waitFor(() => {
      expect(screen.queryByLabelText("App to grant access to")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Revoke One access" })
      ).toBeNull()
    })
  })

  // A click handler has no reactive owner. Building the confirmation's <T>
  // content there throws NoOwnerError in production Solid; dev Solid only
  // warns, so the warning is the signal (DITTO-1936).
  it("asks to revoke or allow all from ownerless clicks", () => {
    const { granter } = mount()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    fireEvent.click(screen.getByRole("button", { name: "Revoke One access" }))
    fireEvent.change(granter, { target: { value: "__all__" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Grant access" }))
    const ownerless = warn.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("NO_OWNER"))
    )
    warn.mockRestore()
    expect(ownerless).toEqual([])
    expect(confirm).toHaveBeenCalledTimes(2)
    for (const [config] of confirm.mock.calls) {
      expect(config.content).toBeTypeOf("function")
    }
  })
})
