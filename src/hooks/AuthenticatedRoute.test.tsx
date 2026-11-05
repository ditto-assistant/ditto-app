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

  it("preserves the live home preview through personal sign-in", async () => {
    mocks.location = { pathname: "/", search: "?continueHome=1" }
    render(() => (
      <AuthenticatedRoute preserveRedirect={false}>
        <div>Home</div>
      </AuthenticatedRoute>
    ))
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?authReason=signed-out&redirect=%2F%3FcontinueHome%3D1"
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

  it.each(["/connections/apps", "/settings/apps", "/connections"])(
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

  it("preserves an MCP reconnect notice's server through sign-in", async () => {
    const pathname = "/connections/mcp"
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
  })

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
