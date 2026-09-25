import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "solid-js"
import OAuthConsent from "./OAuthConsent"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  profile: null as null | {
    appID: string
    name: string
    enabled: boolean
    rationale: Record<string, string>
    endpoints: never[]
  },
  params: {
    client_id: "example-app",
    redirect_uri: "https://example.com/callback",
    state: "state",
    code_challenge: "challenge",
    code_challenge_method: "S256",
    response_type: "code",
    scope: "credits:spend",
  },
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [mocks.params],
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user" }), isLoading: () => false }),
}))
vi.mock("@/lib/authAccess", () => ({
  canAccessAuthenticatedRoutes: () => true,
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
}))
vi.mock("@/api/oauth", () => ({
  createOAuthAuthorize: (...args: unknown[]) => mocks.authorize(...args),
  getConsentProfile: () => Promise.resolve(mocks.profile),
}))

describe("OAuth spending consent UI", () => {
  beforeEach(() => {
    mocks.authorize.mockReset()
    mocks.authorize.mockResolvedValue({
      err: new Error("Test stops before redirect"),
    })
    mocks.params.scope = "credits:spend"
    mocks.profile = null
  })
  afterEach(cleanup)
  it("hides app permissions and spending consent for MCP connections", async () => {
    render(withQuery(() => <OAuthConsent />))
    expect(
      screen.queryByRole("checkbox", { name: "Spend your Ditto credits" })
    ).toBeNull()
    expect(screen.queryByLabelText("Requested permissions")).toBeNull()
    expect(screen.queryByLabelText("Daily spending limit (USD)")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0].scope).toBe("openid")
    expect(screen.queryByText("Writes into agent")).toBeNull()
    expect(screen.queryByText("Session ends after")).toBeNull()
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty("agent_id")
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty(
      "session_cooldown_seconds"
    )
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty(
      "spend_limit_tokens"
    )
  })
  it("shows app permissions and submits an explicit app spending opt-in", async () => {
    mocks.profile = {
      appID: "example-app",
      name: "Example App",
      enabled: true,
      rationale: {},
      endpoints: [],
    }
    mocks.params.scope = "openid credits:spend"
    render(withQuery(() => <OAuthConsent />))
    expect(await screen.findByLabelText("Requested permissions")).toBeVisible()
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Spend your Ditto credits" })
    )
    fireEvent.change(screen.getByLabelText("Daily spending limit (USD)"), {
      target: { value: "5" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty("agent_id")
    expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
      scope: "openid credits:spend",
      spend_limit_tokens: 5_000_000_000,
    })
  })
})
