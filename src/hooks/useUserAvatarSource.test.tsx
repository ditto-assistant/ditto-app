import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { userQueryKey, useUserAvatarSource } from "./useUser"

const state = vi.hoisted(() => ({
  uid: "a",
  photo: "auth-a",
  revision: (() => 0) as () => number,
  fetch: vi.fn(() => new Promise<{ avatarURL: string }>(() => {})),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return state.uid ? { uid: state.uid, photoURL: state.photo } : undefined
    },
  }),
}))
// Keep the real Solid Query resource and observer lifecycle. Only replace the
// transport/schema wrapper so a reset remains deliberately unresolved.
vi.mock("@/lib/useDittoQuery", async () => {
  const { useQuery } = await import("@tanstack/solid-query")
  return {
    useDittoQuery: () =>
      useQuery(() => {
        state.revision()
        return {
          queryKey: ["user", state.uid],
          queryFn: state.fetch,
          staleTime: Infinity,
          retry: false,
        }
      }),
  }
})
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let client: QueryClient
afterEach(() => {
  cleanup()
  client.clear()
})
describe("useUserAvatarSource", () => {
  it("keeps its parent mounted through a real query reset and observes scoped avatar changes", async () => {
    client = new QueryClient()
    const [revision, setRevision] = createSignal(0)
    state.revision = revision
    state.uid = "a"
    state.photo = "auth-a"
    client.setQueryData(
      userQueryKey("a"),
      { avatarURL: "avatar-a" },
      { updatedAt: 1 }
    )
    const View = () => {
      const avatar = useUserAvatarSource()
      return <p>{avatar()}</p>
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p>Suspended</p>}>
          <View />
        </Loading>
      </QueryClientProvider>
    ))
    const original = screen.getByText("avatar-a")
    client.setQueryData(
      userQueryKey("a"),
      { avatarURL: "avatar-a2" },
      { updatedAt: 2 }
    )
    flush()
    expect(await screen.findByText("avatar-a2")).toBe(original)

    void client.resetQueries({ queryKey: userQueryKey("a"), exact: true })
    await waitFor(() => {
      flush()
      expect(state.fetch).toHaveBeenCalled()
      flush()
      expect(client.getQueryState(userQueryKey("a"))?.status).toBe("pending")
      flush()
      expect(client.getQueryState(userQueryKey("a"))?.fetchStatus).toBe(
        "fetching"
      )
      flush()
      expect(screen.getByText("auth-a")).toBe(original)
      flush()
      expect(screen.queryByText("Suspended")).toBeNull()
    })

    client.setQueryData(
      userQueryKey("b"),
      { avatarURL: "avatar-b" },
      { updatedAt: 3 }
    )
    state.uid = "b"
    state.photo = "auth-b"
    setRevision(1)
    flush()
    flush()
    expect(await screen.findByText("avatar-b")).toBe(original)
    flush()
    expect(screen.queryByText("auth-a")).toBeNull()
    client.setQueryData(userQueryKey("b"), { avatarURL: "" }, { updatedAt: 4 })
    flush()
    expect(await screen.findByText("auth-b")).toBe(original)
    flush()
    expect(screen.queryByText("Suspended")).toBeNull()

    // Old bundled defaults may remain in persisted profiles. They must not
    // override an actual auth photo or suspend the always-mounted chat shell.
    client.setQueryData(
      userQueryKey("b"),
      {
        avatarURL: "/assets/brand-kit/svg/ditto-face.svg",
      },
      { updatedAt: 5 }
    )
    flush()
    expect(await screen.findByText("auth-b")).toBe(original)
    state.photo = "/icons/round/ditto-avatar-192x192.png"
    setRevision(2)
    flush()
    await waitFor(() => expect(original.textContent).toBe(""))
    flush()
    expect(original.isConnected).toBe(true)
    flush()
    expect(screen.queryByText("Suspended")).toBeNull()
  })
})
