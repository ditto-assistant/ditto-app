import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  appendAuthAPIBaseOverride,
  buildAuthGateLoginPath,
} from "@/lib/authGateLoginPath"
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

  it("preserves staging backend overrides in auth redirects", async () => {
    mocks.location = {
      pathname: "/agent/claim",
      search: "?stagingApi=staging-api-4&token=abc",
    }

    render(() => (
      <AuthenticatedRoute>
        <div>Protected</div>
      </AuthenticatedRoute>
    ))

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?authReason=signed-out&stagingApi=staging-api-4&redirect=%2Fagent%2Fclaim%3FstagingApi%3Dstaging-api-4%26token%3Dabc"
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
})

describe("buildAuthGateLoginPath", () => {
  it("preserves the Staging 4 backend override during signed-out redirects", () => {
    expect(
      buildAuthGateLoginPath("signed-out", "?stagingApi=staging-api-4")
    ).toBe("/login?authReason=signed-out&stagingApi=staging-api-4")
  })

  it("normalizes supported backend aliases into shareable login redirects", () => {
    expect(
      buildAuthGateLoginPath(
        "email-verification-required",
        "?apiBase=staging-4"
      )
    ).toBe(
      "/login?authReason=email-verification-required&stagingApi=staging-api-4"
    )
  })

  it("omits unsupported backend overrides from login redirects", () => {
    expect(
      buildAuthGateLoginPath("signed-out", "?stagingApi=https://example.com")
    ).toBe("/login?authReason=signed-out")
  })

  it("preserves backend overrides on post-login redirect targets", () => {
    expect(appendAuthAPIBaseOverride("/", "?stagingApi=staging-api-4")).toBe(
      "/?stagingApi=staging-api-4"
    )
    expect(
      appendAuthAPIBaseOverride(
        "/mcp/newkey?provider=openclaw",
        "?stagingApi=staging-api-4"
      )
    ).toBe("/mcp/newkey?provider=openclaw&stagingApi=staging-api-4")
  })
})
