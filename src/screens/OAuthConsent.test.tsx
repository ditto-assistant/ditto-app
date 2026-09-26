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
import OAuthConsent, { isAccountAgentID } from "./OAuthConsent"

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
  navigate: vi.fn(),
  location: {
    pathname: "/oauth/consent",
    search: "?client_id=example-app&state=state",
    hash: "",
  },
  switchAccount: vi.fn(),
  addAccount: vi.fn(),
  initialAgentId: "main",
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useSearchParams: () => [mocks.params],
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user",
      email: "personal@example.com",
      displayName: "Personal User",
      photoURL: null,
    }),
    isLoading: () => false,
    accountSessions: () => [
      {
        id: "default",
        uid: "user",
        email: "personal@example.com",
        displayName: "Personal User",
        photoURL: null,
        lastActiveAt: 2,
      },
      {
        id: "work",
        uid: "work-uid",
        email: "work@example.com",
        displayName: "Work User",
        photoURL: null,
        lastActiveAt: 1,
      },
    ],
    activeAccountID: () => "default",
    switchAccount: mocks.switchAccount,
    addAccount: mocks.addAccount,
  }),
}))
vi.mock("@/components/agents/AgentConnectionForm", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/agents/AgentConnectionForm")
    >()
  return {
    ...actual,
    defaultAgentConnectionValue: (
      overrides: Parameters<typeof actual.defaultAgentConnectionValue>[0]
    ) =>
      actual.defaultAgentConnectionValue({
        ...overrides,
        agentId: mocks.initialAgentId,
      }),
  }
})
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
    mocks.navigate.mockReset()
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
    mocks.addAccount.mockReset()
    mocks.addAccount.mockResolvedValue(undefined)
    mocks.initialAgentId = "main"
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

  it("shows which account is connecting and switches to a saved one", async () => {
    mocks.params.scope = "mcp:read mcp:write"
    // A previously chosen agent belongs to the account that listed it.
    mocks.initialAgentId = "agent-from-personal"
    render(withQuery(() => <OAuthConsent />))

    expect(screen.getByText("Connecting as")).toBeInTheDocument()
    expect(screen.getByText("Personal User")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    expect(
      screen.queryByRole("button", { name: "Use Personal User" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    await waitFor(() =>
      expect(mocks.switchAccount).toHaveBeenCalledWith("work")
    )

    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0].agent_id).toBe("main")
  })

  it("adds an account and returns to the full consent URL", async () => {
    render(withQuery(() => <OAuthConsent />))

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))

    await waitFor(() => expect(mocks.addAccount).toHaveBeenCalledOnce())
    expect(mocks.navigate).toHaveBeenCalledWith(
      "/login?redirect=%2Foauth%2Fconsent%3Fclient_id%3Dexample-app%26state%3Dstate"
    )
    expect(mocks.authorize).not.toHaveBeenCalled()
  })
})

describe("isAccountAgentID", () => {
  it("keeps the choices every account has across a switch", () => {
    expect(isAccountAgentID("main")).toBe(false)
    expect(isAccountAgentID("__new__")).toBe(false)
    expect(isAccountAgentID("agent-123")).toBe(true)
  })
})
