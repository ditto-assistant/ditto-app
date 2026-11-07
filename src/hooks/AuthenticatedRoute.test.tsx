import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AuthenticatedRoute from "./AuthenticatedRoute"

const mocks = vi.hoisted(() => ({
  isLoading: false,
  location: {
    pathname: "/settings/general",
    search: "",
  },
  navigate: vi.fn(),
  user: null,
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
  })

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
})
