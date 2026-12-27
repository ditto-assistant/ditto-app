import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AuthenticatedRoute, {
  resetSignedInSincePageLoad,
} from "./AuthenticatedRoute"

const mocks = vi.hoisted(() => ({
  isLoading: false,
  location: {
    pathname: "/settings/general",
    search: "",
  },
  navigate: vi.fn(),
  user: null as { uid: string; emailVerified: boolean } | null,
}))

vi.mock("@solidjs/router", () => ({
  useLocation: () => mocks.location,
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => mocks.isLoading,
    user: () => mocks.user,
  }),
}))

describe("AuthenticatedRoute", () => {
  beforeEach(() => {
    mocks.isLoading = false
    mocks.location = {
      pathname: "/settings/general",
      search: "",
    }
    mocks.navigate.mockReset()
    mocks.user = null
    resetSignedInSincePageLoad()
  })

  /** Someone was signed in on this page, then signed out. */
  function signInThenOut() {
    mocks.user = { uid: "u1", emailVerified: true }
    const view = render(() => (
      <AuthenticatedRoute preserveRedirect={false}>
        <div>App</div>
      </AuthenticatedRoute>
    ))
    view.unmount()
    expect(mocks.navigate).not.toHaveBeenCalled()
    mocks.user = null
  }

  it.each([
    ["/settings/usage", ""],
    ["/chat/01a1c200-c449", ""],
    ["/chat/thread-1", "?graph=acme%2Feng&artifact=a1"],
    ["/chat", "?thread=t1"],
  ])(
    "returns to %s%s when it was opened signed out",
    async (pathname, search) => {
      mocks.location = { pathname, search }
      render(() => (
        <AuthenticatedRoute preserveRedirect={false}>
          <div>App</div>
        </AuthenticatedRoute>
      ))
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          `/login?authReason=signed-out&redirect=${encodeURIComponent(pathname + search)}`
        )
      )
    }
  )

  it.each(["/", "/chat", "//example.com"])(
    "adds no destination for %s",
    async (pathname) => {
      mocks.location = { pathname, search: "" }
      render(() => (
        <AuthenticatedRoute preserveRedirect={false}>
          <div>App</div>
        </AuthenticatedRoute>
      ))
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          "/login?authReason=signed-out"
        )
      )
    }
  )

  afterEach(() => {
    cleanup()
  })

  it("preserves redirects by default for auth callback routes", async () => {
    mocks.location = {
      pathname: "/agent/claim",
      search: "?token=abc",
    }

    render(() => (
      <AuthenticatedRoute>
        <div>Protected</div>
      </AuthenticatedRoute>
    ))

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?authReason=signed-out&redirect=%2Fagent%2Fclaim%3Ftoken%3Dabc"
      )
    )
  })

  it("can skip stale app-surface redirects after logout", async () => {
    signInThenOut()
    render(() => (
      <AuthenticatedRoute preserveRedirect={false}>
        <div>Protected</div>
      </AuthenticatedRoute>
    ))

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?authReason=signed-out"
      )
    )
  })

  it.each([
    "/connections/apps",
    "/settings/apps",
    "/connections",
    // Retired Customize alias (DITTO-2472).
    "/customize/apps",
  ])(
    "preserves connector selection through sign-in at %s",
    async (pathname) => {
      const search = "?connect=groupme&tab=x"
      const destination = pathname + search
      mocks.location = { pathname, search }
      render(() => (
        <AuthenticatedRoute preserveRedirect={false}>
          <div>Connection</div>
        </AuthenticatedRoute>
      ))
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          `/login?authReason=signed-out&redirect=${encodeURIComponent(destination)}`
        )
      )
    }
  )

  it("returns to a to-do link after sign-in", async () => {
    mocks.location = { pathname: "/todos", search: "?issue=LIFE-2" }
    render(() => (
      <AuthenticatedRoute preserveRedirect={false}>
        <div>To-dos</div>
      </AuthenticatedRoute>
    ))
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?authReason=signed-out&redirect=%2Ftodos%3Fissue%3DLIFE-2"
      )
    )
  })

  // The backend writes /connections/mcp; MCP is a Settings page now
  // (DITTO-2472), so its own URL and the /customize alias are kept too.
  it.each(["/connections/mcp", "/settings/mcp", "/customize/mcp"])(
    "preserves an MCP reconnect notice's server through sign-in at %s",
    async (pathname) => {
      const search = "?reconnect=srv-1"
      mocks.location = { pathname, search }
      render(() => (
        <AuthenticatedRoute preserveRedirect={false}>
          <div>MCP servers</div>
        </AuthenticatedRoute>
      ))
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          `/login?authReason=signed-out&redirect=${encodeURIComponent(pathname + search)}`
        )
      )
    }
  )

  it.each(["/settings/friends", "/settings/companies"])(
    "returns signed-out invite recipients to %s after login",
    async (pathname) => {
      mocks.location = { pathname, search: "" }
      render(() => (
        <AuthenticatedRoute preserveRedirect={false}>
          <div>Invitation destination</div>
        </AuthenticatedRoute>
      ))
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
          `/login?authReason=signed-out&redirect=${encodeURIComponent(pathname)}`
        )
      )
    }
  )

  // FB-114: a Space link keeps its Space, and only its Space, through
  // sign-in; the stale path (a thread id) is still dropped.
  it("keeps a Space link's Space through sign-in after logout", async () => {
    signInThenOut()
    mocks.location = {
      pathname: "/chat/thread-1",
      search: "?graph=acme%2Feng&artifact=a1",
    }
    render(() => (
      <AuthenticatedRoute preserveRedirect={false}>
        <div>Space</div>
      </AuthenticatedRoute>
    ))
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        `/login?authReason=signed-out&redirect=${encodeURIComponent("/?graph=acme%2Feng")}`
      )
    )
  })

  it("does not carry Personal Space through sign-in", async () => {
    mocks.location = { pathname: "/", search: "?graph=main" }
    render(() => (
      <AuthenticatedRoute preserveRedirect={false}>
        <div>Main</div>
      </AuthenticatedRoute>
    ))
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?authReason=signed-out"
      )
    )
  })
})
