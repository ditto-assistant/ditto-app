import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { connectionDurationSeconds } from "@/api/chatAgents"
import OAuthConsent, {
  consentCanLinkAccounts,
  consentScopeLabel,
  consentScopeLine,
  consentScopes,
  grantedConsentScopes,
  isAccountAgentID,
  oauthClientDisplayName,
  orgScopeNarrowedTo,
  skipsConsent,
  urlClientHosts,
  usesAgentConnection,
} from "./OAuthConsent"
// Copy of backend pkg/oauth/testdata/consent_scopes.json (its
// TestConsentScopesFixture fails when the backend's scope lists change).
import backendScopes from "./consent-scopes.json"
import type { JSX } from "@solidjs/web"

const withQuery = (
  ui: () => JSX.Element,
  onClient?: (client: QueryClient) => void
) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onClient?.(queryClient)
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const mocks = vi.hoisted(() => ({
  featureFetch: vi.fn(),
  features: {} as Record<string, boolean>,
  setUid: (_uid: string) => {},
  authorize: vi.fn(),
  requirements: vi.fn(),
  deny: vi.fn(),
  profile: null as null | {
    appID: string
    name: string
    enabled: boolean
    rationale: Record<string, string>
    endpoints: never[]
  },
  agentsFetch: vi.fn(),
  profileGate: null as Promise<void> | null,
  contextGate: null as Promise<void> | null,
  context: null as null | {
    isApp: boolean
    allowed: boolean
    member: boolean
    external: boolean
    trusted: boolean
    visibility?: string
    ownerName?: string
    canLinkAccounts?: boolean
  },
  params: {
    client_id: "example-app",
    redirect_uri: "https://example.com/callback",
    state: "state",
    code_challenge: "challenge",
    code_challenge_method: "S256",
    response_type: "code",
    scope: "credits:spend",
    nonce: "nonce-value",
    resource: "",
    _api_base: "",
  },
  navigate: vi.fn(),
  location: {
    pathname: "/oauth/consent",
    search: "?client_id=example-app&state=state",
    hash: "",
  },
  switchAccount: vi.fn(),
  addAccount: vi.fn(),
  approveLink: vi.fn(),
  restoreUser: vi.fn(),
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useSearchParams: () => [mocks.params],
}))
vi.mock("@/hooks/useAuth", async () => {
  const { createSignal } = await import("solid-js")
  const [uid, setUid] = createSignal("user")
  mocks.setUid = setUid
  return {
    useAuth: () => ({
      user: () => ({
        uid: uid(),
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
  }
})
vi.mock("@/lib/firebase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/firebase")>()),
  restoreAccountSessionUser: (...args: unknown[]) => mocks.restoreUser(...args),
}))
vi.mock("@/lib/authAccess", () => ({
  canAccessAuthenticatedRoutes: () => true,
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => {
    if (String(args[0]).endsWith("/api/v5/features")) {
      mocks.featureFetch(...args)
      return Promise.resolve({ features: mocks.features })
    }
    return mocks.agentsFetch(...args)
  },
}))
vi.mock("@/api/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/oauth")>()),
  createOAuthAuthorize: (...args: unknown[]) => mocks.authorize(...args),
  approveAccountLink: (...args: unknown[]) => mocks.approveLink(...args),
  getConnectionRequirements: (...args: unknown[]) =>
    mocks.requirements(...args),
  denyOAuthAuthorize: (...args: unknown[]) => mocks.deny(...args),
  getConsentProfile: () =>
    (mocks.profileGate ?? Promise.resolve()).then(() => mocks.profile),
  getConsentContext: () =>
    (mocks.contextGate ?? Promise.resolve()).then(() => mocks.context),
}))

/** Continue stays disabled until the app's audience is known; wait for that. */
async function clickContinue() {
  const button = await screen.findByRole("button", { name: "Continue" })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
  flush()
}

const consentAgents = {
  agents: [
    { id: "main", name: "Main Agent", status: "active", kind: "main" },
    { id: "research", name: "Research", status: "active", kind: "chat" },
    { id: "writing", name: "Writing", status: "active", kind: "chat" },
    { id: "archived", name: "Archived", status: "archived", kind: "chat" },
  ],
}

describe("OAuth connector prerequisites", () => {
  beforeEach(() => {
    mocks.contextGate = null
    mocks.context = {
      isApp: true,
      allowed: true,
      member: false,
      external: false,
      trusted: false,
    }
    mocks.params.scope = "openid connection:github:read connection:linear:read"
    mocks.params.client_id = "example-app"
    mocks.profile = null
    mocks.authorize.mockReset()
    mocks.authorize.mockResolvedValue({
      err: new Error("Stop before redirect"),
    })
    mocks.requirements.mockReset()
  })
  afterEach(cleanup)
  it("requires a fresh recheck after connecting and preserves both named permissions", async () => {
    const result = {
      sub: "user",
      checkedAt: new Date().toISOString(),
      ready: false,
      requirements: [
        {
          app: "github",
          name: "GitHub",
          status: "missing",
          connectUrl:
            "https://app.heyditto.ai/connections/apps?connect=github&connectSource=ditto",
        },
        { app: "linear", name: "Linear", status: "connected" },
      ],
    }
    mocks.requirements.mockResolvedValue(result)
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByRole("link", { name: "Connect GitHub" })
    ).toHaveAttribute("target", "_blank")
    const proceed = screen.getByRole("button", { name: "Continue" })
    expect(proceed).toBeDisabled()
    expect(
      screen.getByText(
        "Check your GitHub connection and public account identity"
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Check your Linear connection and public account identity"
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Connect to")).not.toBeInTheDocument()
    mocks.requirements.mockResolvedValue({
      ...result,
      ready: true,
      requirements: result.requirements.map((r) => ({
        ...r,
        status: "connected",
      })),
    })
    fireEvent.click(screen.getByRole("button", { name: "Check connections" }))
    await waitFor(() => expect(proceed).toBeEnabled())
    fireEvent.click(proceed)
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
  })
  it("keeps Continue disabled when connection status cannot be verified", async () => {
    mocks.requirements.mockRejectedValue(new Error("temporary outage"))
    render(withQuery(() => <OAuthConsent />))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Try again before continuing"
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(mocks.authorize).not.toHaveBeenCalled()
  })
  it.each([
    "connection:github:write",
    "connection:GitHub:read",
    "connection:github:read connection:linear:write",
  ])(
    "rejects malformed connection permissions with developer guidance: %s",
    async (scope) => {
      mocks.params.scope = "openid " + scope
      render(withQuery(() => <OAuthConsent />))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "This app requested an unsupported connection permission"
      )
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Check connections" })
      ).toBeDisabled()
      expect(mocks.requirements).not.toHaveBeenCalled()
      expect(mocks.authorize).not.toHaveBeenCalled()
    }
  )
  it.each([
    { requirements: [] },
    { requirements: [{ app: "linear", name: "Linear", status: "connected" }] },
  ])("rejects incomplete ready responses: %j", async ({ requirements }) => {
    mocks.requirements.mockResolvedValue({
      sub: "user",
      checkedAt: new Date().toISOString(),
      ready: true,
      requirements,
    })
    let client!: QueryClient
    render(
      withQuery(
        () => <OAuthConsent />,
        (value) => {
          client = value
        }
      )
    )
    await waitFor(() =>
      expect(
        client.getQueryData([
          "oauth-connection-requirements",
          "example-app",
          mocks.params.scope,
          "user",
          "",
        ])
      ).toMatchObject({ ready: true })
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(mocks.authorize).not.toHaveBeenCalled()
  })
  it("blocks Continue while a successful readiness result is being rechecked", async () => {
    const ready = {
      sub: "user",
      checkedAt: new Date().toISOString(),
      ready: true,
      requirements: [
        { app: "github", name: "GitHub", status: "connected" },
        { app: "linear", name: "Linear", status: "connected" },
      ],
    }
    mocks.requirements.mockResolvedValue(ready)
    render(withQuery(() => <OAuthConsent />))
    const proceed = await screen.findByRole("button", { name: "Continue" })
    await waitFor(() => expect(proceed).toBeEnabled())
    let finish!: (value: typeof ready) => void
    mocks.requirements.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    fireEvent.click(screen.getByRole("button", { name: "Check connections" }))
    await waitFor(() => expect(proceed).toBeDisabled())
    finish({ ...ready, ready: false })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Check connections" })
      ).toBeEnabled()
    )
    expect(proceed).toBeDisabled()
    expect(mocks.authorize).not.toHaveBeenCalled()
  })
  it.each(["missing", "failed"])(
    "lets an unknown app context retry after a %s response",
    async (failure) => {
      mocks.context = null
      if (failure === "failed")
        mocks.contextGate = Promise.reject(new Error("unavailable"))
      mocks.requirements.mockResolvedValue({
        sub: "user",
        checkedAt: new Date().toISOString(),
        ready: true,
        requirements: [
          { app: "github", name: "GitHub", status: "connected" },
          { app: "linear", name: "Linear", status: "connected" },
        ],
      })
      render(withQuery(() => <OAuthConsent />))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Ditto couldn't check this app"
      )
      expect(
        screen.queryByText(/This app cannot request/)
      ).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      mocks.contextGate = null
      mocks.context = {
        isApp: true,
        allowed: true,
        member: false,
        external: false,
        trusted: false,
      }
      fireEvent.click(screen.getByRole("button", { name: "Retry app check" }))
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
      )
    }
  )
  it.each(["https://example.com/client.json", "unregistered-client"])(
    "explains unsupported connection consent for %s without waiting forever",
    async (clientId) => {
      mocks.params.client_id = clientId
      mocks.context = {
        isApp: false,
        allowed: true,
        member: false,
        external: false,
        trusted: false,
      }
      render(withQuery(() => <OAuthConsent />))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "This app cannot request connection details"
      )
      expect(
        screen.queryByText("Checking required app connections…")
      ).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Check connections" })
      ).toBeDisabled()
      expect(mocks.requirements).not.toHaveBeenCalled()
      expect(mocks.authorize).not.toHaveBeenCalled()
    }
  )
  it.each([
    "javascript:void(0)",
    "data:text/plain,fixture",
    "//example.com/connect",
  ])("does not render a Connect link for %s", async (connectUrl) => {
    mocks.requirements.mockResolvedValue({
      sub: "user",
      checkedAt: new Date().toISOString(),
      ready: false,
      requirements: [
        { app: "github", name: "GitHub", status: "missing", connectUrl },
      ],
    })
    render(withQuery(() => <OAuthConsent />))
    await screen.findByText(
      "Connect GitHub in Ditto before continuing to this app."
    )
    expect(
      screen.queryByRole("link", { name: "Connect GitHub" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
  })
})

describe("OAuth multi-agent consent UI", () => {
  beforeEach(() => {
    mocks.context = null
    mocks.featureFetch.mockReset()
    mocks.features = {}
    mocks.setUid("user")
    mocks.authorize.mockReset()
    mocks.authorize.mockResolvedValue({
      err: new Error("Stop before redirect"),
    })
    mocks.agentsFetch.mockReset()
    mocks.agentsFetch.mockResolvedValue(consentAgents)
    mocks.params.scope = "memory:read memory:write offline_access"
    mocks.params.client_id = "example-app"
    mocks.params.redirect_uri = "https://example.com/callback"
    mocks.params._api_base = ""
  })
  afterEach(cleanup)

  it("connects to partner guidance without agents, memory access or spending", async () => {
    mocks.params.scope = "partner:guide offline_access"
    mocks.params.resource = "https://api.heyditto.ai/mcp/partners"
    render(withQuery(() => <OAuthConsent />))
    expect(await screen.findByText("Connect to Ditto Partners")).toBeVisible()
    expect(
      screen.getByText(
        "Use your Ditto account to access partner guides and workflows"
      )
    ).toBeVisible()
    expect(screen.queryByText("Connect agents")).toBeNull()
    expect(screen.queryByText("Read your memories")).toBeNull()
    expect(screen.queryByText("Spend your Ditto credits")).toBeNull()
    // No expiry picker (DITTO-2489): partner guidance lasts until revoked.
    expect(screen.queryByRole("button", { name: /^1 week$/ })).toBeNull()
    expect(screen.queryByText("Expires")).toBeNull()
    await clickContinue()
    const body = mocks.authorize.mock.calls[0][0]
    expect(body.scope).toBe("partner:guide offline_access")
    expect(body.resource).toBe("https://api.heyditto.ai/mcp/partners")
    expect(body.agent_id).toBeUndefined()
    expect(body.agent_ids).toBeUndefined()
    expect(body.new_agent_name).toBeUndefined()
    expect(body.spend_limit_tokens).toBeUndefined()
    expect(body.authorization_never_expires).toBe(true)
    expect(body).not.toHaveProperty("authorization_duration_seconds")
    expect(mocks.agentsFetch).not.toHaveBeenCalled()
    // The lifetime copy says what the backend stores: up to 30 days until
    // it reports oauth_connections_until_revoked (DITTO-2489).
    expect(mocks.featureFetch).toHaveBeenCalled()
    expect(
      screen.getByText(/This access lasts up to 30 days unless you revoke it/)
    ).toBeVisible()
    expect(
      screen.queryByText(/This access stays until you revoke it/)
    ).toBeNull()
    mocks.params.resource = ""
  })

  it("tells partner guidance it stays until revoked once the backend does", async () => {
    mocks.params.scope = "partner:guide offline_access"
    mocks.features = { oauth_connections_until_revoked: true }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(/This access stays until you revoke it/)
    ).toBeVisible()
    expect(screen.queryByText(/lasts up to 30 days/)).toBeNull()
    await clickContinue()
    const body = mocks.authorize.mock.calls[0][0]
    expect(body.authorization_never_expires).toBe(true)
    expect(body).not.toHaveProperty("authorization_duration_seconds")
  })

  it("does not describe mixed memory scopes as partner-only access", async () => {
    mocks.params.scope = "partner:guide memory:read"
    render(withQuery(() => <OAuthConsent />))
    expect(screen.queryByText("Connect to Ditto Partners")).toBeNull()
    expect(await screen.findByText("Connect agents")).toBeVisible()
    expect(screen.queryByText(/does not grant memory access/)).toBeNull()
  })

  it("never auto-approves partner guidance even for a trusted app", () => {
    expect(usesAgentConnection("partner:guide offline_access")).toBe(false)
    expect(usesAgentConnection("partner:guide memory:read")).toBe(true)
    expect(
      skipsConsent(
        {
          isApp: true,
          allowed: true,
          trusted: true,
          member: true,
          external: false,
        },
        "partner:guide"
      )
    ).toBe(false)
  })

  it.each([false, true])(
    "names a new Codex connection and preserves its client ID (edited=%s)",
    async (edited) => {
      const clientId =
        "https://chatgpt.com/oauth/codex/C9fcT1FZX9p0/client.json"
      mocks.params.client_id = clientId
      mocks.params.redirect_uri = "http://127.0.0.1:49152/callback/C9fcT1FZX9p0"
      render(withQuery(() => <OAuthConsent />))
      expect(
        screen.getByText("ChatGPT (Codex)", { selector: "strong" })
      ).toBeVisible()
      const name = screen.getByRole("textbox", { name: "Connection name" })
      expect(name).toHaveValue("ChatGPT (Codex)")
      if (edited) {
        fireEvent.input(name, { target: { value: "My coding connection" } })
        flush()
      }
      await clickContinue()
      await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
      expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
        client_id: clientId,
        connection_name: edited ? "My coding connection" : "ChatGPT (Codex)",
      })
    }
  )

  it("automatic consent omits fixed selections whatever the feature flags say", async () => {
    mocks.params._api_base = "https://staging-api.heyditto.ai"
    render(withQuery(() => <OAuthConsent />))
    await screen.findByText(/Memories are organized automatically/)
    await waitFor(() =>
      expect(screen.queryByRole("checkbox", { name: "Research" })).toBeNull()
    )
    expect(screen.queryByRole("checkbox", { name: /organize/i })).toBeNull()
    expect(screen.queryByText("Connect agents")).toBeNull()
    await clickContinue()
    const body = mocks.authorize.mock.calls[0][0]
    expect(body.agent_id).toBeUndefined()
    expect(body.agent_ids).toBeUndefined()
    expect(body.new_agent_name).toBeUndefined()
    // Features are read only to offer partner CRM; routing never depends on them.
    expect(screen.queryByText("Optional access")).toBeNull()
    expect(mocks.agentsFetch).not.toHaveBeenCalled()
  })

  it("clears ticked CRM opt-ins when the acting account changes", async () => {
    mocks.features = { partner_program: true }
    render(withQuery(() => <OAuthConsent />))
    await screen.findByText("Optional access")
    const read = () =>
      screen.getByRole("checkbox", { name: /Read the partner leads/ })
    await fireEvent.click(read())
    expect(read()).toBeChecked()
    mocks.setUid("work-uid")
    await waitFor(() => expect(read()).not.toBeChecked())
  })

  it("asks again rather than trusting flags restored from an earlier visit", async () => {
    mocks.features = { partner_program: true }
    // Signed in only after the page mounts, as on a real load.
    mocks.setUid("")
    render(
      withQuery(
        () => <OAuthConsent />,
        (client) =>
          // What the persisted cache restored: an answer from before this
          // account joined the partner program, never stale.
          client.setQueryData(
            ["oauth-consent-features", "", "user"],
            { features: { partner_program: false } },
            { updatedAt: Date.now() - 7 * 24 * 60 * 60 * 1000 }
          )
      )
    )
    mocks.setUid("user")
    flush()
    expect(await screen.findByText("Optional access")).toBeVisible()
    expect(mocks.featureFetch).toHaveBeenCalled()
  })

  it("promises a connection until disconnected only when the backend does", async () => {
    // DITTO-2489: before the backend's rollout a consent lasts 30 days.
    const gated = render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(/lasts up to 30 days unless you disconnect it/)
    ).toBeVisible()
    expect(screen.queryByText(/stays until you disconnect it/)).toBeNull()
    gated.unmount()
    mocks.features = { oauth_connections_until_revoked: true }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(/stays until you disconnect it/)
    ).toBeVisible()
    expect(screen.queryByText(/lasts up to 30 days/)).toBeNull()
  })

  it("offers partner CRM opt-ins to a partner member on a memory connection", async () => {
    mocks.features = { partner_program: true }
    render(withQuery(() => <OAuthConsent />))
    await screen.findByText("Optional access")
    const read = screen.getByRole("checkbox", {
      name: /Read the partner leads/,
    })
    expect(read).not.toBeChecked()
    await fireEvent.click(read)
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    const body = mocks.authorize.mock.calls[0][0]
    expect(body.scope).toContain("partner:crm:read")
    expect(body.confirmed_scopes).toEqual(["partner:crm:read"])
  })

  it("automatically routes Codex's advertised MCP scope request without changing its scopes", async () => {
    mocks.params.client_id =
      "https://chatgpt.com/oauth/codex/test-client/client.json"
    mocks.params.redirect_uri = "http://127.0.0.1:62440/callback/test-client"
    mocks.params.scope = "mcp:read mcp:write offline_access"
    mocks.params.resource = "https://api.heyditto.ai/mcp"
    try {
      render(withQuery(() => <OAuthConsent />))
      expect(
        await screen.findByText(/Memories are organized automatically/)
      ).toBeVisible()
      expect(screen.getByTestId("oauth-client-hosts")).toHaveTextContent(
        "Client hosted at chatgpt.com"
      )
      expect(screen.queryByText("Connect agents")).toBeNull()
      await clickContinue()
      await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
      const body = mocks.authorize.mock.calls[0][0]
      expect(body).toMatchObject({
        client_id: mocks.params.client_id,
        redirect_uri: mocks.params.redirect_uri,
        scope: "mcp:read mcp:write offline_access",
        resource: "https://api.heyditto.ai/mcp",
      })
      expect(body.agent_id).toBeUndefined()
      expect(body.agent_ids).toBeUndefined()
      expect(body.new_agent_name).toBeUndefined()
    } finally {
      mocks.params.resource = ""
    }
  })

  it.each([
    "mcp:read memory:write offline_access",
    "memory:read mcp:write offline_access",
    "mcp:write offline_access",
  ])(
    "offers automatic routing for equivalent permissions: %s",
    async (scope) => {
      mocks.params.scope = scope
      render(withQuery(() => <OAuthConsent />))
      expect(
        await screen.findByText(/Memories are organized automatically/)
      ).toBeVisible()
    }
  )

  it.each([
    "mcp:read offline_access",
    "memory:read offline_access",
    "memory:write offline_access",
    "memory:delete memory:publish offline_access",
    "offline_access",
    "",
  ])(
    "requires both read and write authority for automatic routing: %s",
    async (scope) => {
      mocks.params.scope = scope
      render(withQuery(() => <OAuthConsent />))
      await clickContinue()
      expect(
        screen.queryByText(/Memories are organized automatically/)
      ).toBeNull()
      expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
        agent_id: "main",
        agent_ids: ["main"],
      })
    }
  )

  it.each([
    "memory:read memory:write offline_access",
    "mcp:read mcp:write offline_access",
  ])(
    "organization app consent keeps explicit agent grants: %s",
    async (scope) => {
      mocks.params.scope = scope
      mocks.context = {
        isApp: true,
        allowed: true,
        member: true,
        external: false,
        trusted: false,
      }
      render(withQuery(() => <OAuthConsent />))
      await screen.findByRole("checkbox", { name: "Research" })
      await clickContinue()
      expect(
        screen.queryByText(/Memories are organized automatically/)
      ).toBeNull()
      expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
        agent_id: "main",
        agent_ids: ["main"],
      })
    }
  )

  it("keeps explicit agent grants when consent context fails", async () => {
    mocks.contextGate = Promise.reject(new Error("Context unavailable"))
    try {
      render(withQuery(() => <OAuthConsent />))
      await clickContinue()
      expect(
        screen.queryByText(/Memories are organized automatically/)
      ).toBeNull()
      expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
        agent_id: "main",
        agent_ids: ["main"],
      })
    } finally {
      mocks.contextGate = null
    }
  })

  it("defaults to Main and submits selected agents with one explicit write destination", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    const research = await screen.findByRole("checkbox", { name: "Research" })
    expect(screen.getByRole("checkbox", { name: "Main Agent" })).toBeChecked()
    expect(screen.queryByRole("checkbox", { name: "Archived" })).toBeNull()
    fireEvent.click(research)
    flush()
    fireEvent.change(
      screen.getByRole("combobox", { name: "Agent for new sessions" }),
      {
        target: { value: "research" },
      }
    )
    flush()
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
      agent_id: "research",
      agent_ids: ["main", "research"],
      scope: mocks.params.scope,
      nonce: "nonce-value",
      state: "state",
      code_challenge: "challenge",
      code_challenge_method: "S256",
      redirect_uri: "https://example.com/callback",
    })
  })

  it("drops the previous account's agents when switching accounts", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("checkbox", { name: "Research" }))
    flush()
    fireEvent.change(
      screen.getByRole("combobox", { name: "Agent for new sessions" }),
      { target: { value: "research" } }
    )
    flush()

    expect(screen.getByText("Connecting as")).toBeInTheDocument()
    expect(screen.getByText("Personal User")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    expect(
      screen.queryByRole("button", { name: "Use Personal User" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()
    await waitFor(() =>
      expect(mocks.switchAccount).toHaveBeenCalledWith("work")
    )

    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
      agent_id: "main",
      agent_ids: ["main"],
    })
  })

  it("blocks consent until an account switch finishes", async () => {
    let finish: () => void = () => {}
    mocks.switchAccount
      .mockReset()
      .mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    try {
      render(withQuery(() => <OAuthConsent />))
      await screen.findByText(/Memories are organized automatically/)
      fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
      flush()
      const allow = screen.getByRole("button", {
        name: /^Continue$/,
      })
      await waitFor(() => expect(allow).toBeDisabled())
      fireEvent.click(allow)
      flush()
      expect(mocks.authorize).not.toHaveBeenCalled()
      finish()
      await waitFor(() => expect(allow).toBeEnabled())
      await clickContinue()
      await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    } finally {
      mocks.switchAccount.mockResolvedValue(undefined)
    }
  })

  it("requires a selected writer and at least one agent without silently replacing a removed writer", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("checkbox", { name: "Research" }))
    flush()
    fireEvent.click(screen.getByRole("checkbox", { name: "Writing" }))
    flush()
    fireEvent.click(screen.getByRole("checkbox", { name: "Main Agent" }))
    flush()
    expect(
      screen.getByRole("combobox", { name: "Agent for new sessions" })
    ).toHaveValue("")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    fireEvent.click(screen.getByRole("checkbox", { name: "Writing" }))
    flush()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    fireEvent.click(screen.getByRole("checkbox", { name: "Research" }))
    flush()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(mocks.authorize).not.toHaveBeenCalled()
  })

  it("keeps new-agent mode exclusive and preserves the existing selection when switching back", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("checkbox", { name: "Research" }))
    flush()
    fireEvent.change(screen.getByRole("combobox", { name: "Connect to" }), {
      target: { value: "new" },
    })
    flush()
    expect(screen.queryByRole("checkbox", { name: "Research" })).toBeNull()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    fireEvent.input(screen.getByRole("textbox", { name: "New agent name" }), {
      target: { value: "New helper" },
    })
    flush()
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
      new_agent_name: "New helper",
    })
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty("agent_ids")
    expect(mocks.authorize.mock.calls[0][0].agent_id).toBeUndefined()
    fireEvent.change(screen.getByRole("combobox", { name: "Connect to" }), {
      target: { value: "existing" },
    })
    flush()
    expect(screen.getByRole("checkbox", { name: "Research" })).toBeChecked()
  })

  it("keeps pending agent reads inside the form and loads from the consent backend", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    let resolveAgents!: (value: typeof consentAgents) => void
    mocks.agentsFetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAgents = resolve
        })
    )
    mocks.params._api_base = "https://staging-api.heyditto.ai/"
    render(
      withQuery(() => (
        <Loading fallback={<div>Outer loading</div>}>
          <OAuthConsent />
        </Loading>
      ))
    )
    expect(screen.queryByText("Outer loading")).toBeNull()
    expect(await screen.findByText("Loading agents…")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await waitFor(() => expect(mocks.agentsFetch).toHaveBeenCalled())
    expect(mocks.agentsFetch.mock.calls[0][0]).toBe(
      "https://staging-api.heyditto.ai/api/v5/chat-agents?status=active"
    )
    resolveAgents(consentAgents)
    await screen.findByRole("checkbox", { name: "Research" })
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    expect(mocks.authorize.mock.calls[0][1]).toBe(
      "https://staging-api.heyditto.ai"
    )
  })

  it("allows retry after loading fails and freezes selections during authorization", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    mocks.agentsFetch.mockRejectedValueOnce(new Error("Offline"))
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(
      await screen.findByRole("button", { name: "Retry loading agents" })
    )
    flush()
    const research = await screen.findByRole("checkbox", { name: "Research" })
    mocks.authorize.mockImplementation(() => new Promise(() => {}))
    await clickContinue()
    expect(research).toBeDisabled()
    expect(screen.getByRole("combobox", { name: "Connect to" })).toBeDisabled()
  })

  it("offers explicit recovery when a selected agent disappears after a refresh", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    let client!: QueryClient
    render(
      withQuery(
        () => <OAuthConsent />,
        (value) => {
          client = value
        }
      )
    )
    fireEvent.click(await screen.findByRole("checkbox", { name: "Research" }))
    flush()
    fireEvent.change(
      screen.getByRole("combobox", { name: "Agent for new sessions" }),
      { target: { value: "research" } }
    )
    flush()
    mocks.agentsFetch.mockResolvedValue({
      agents: consentAgents.agents.filter((agent) => agent.id !== "research"),
    })
    await client.invalidateQueries({ queryKey: ["oauth-consent-agents"] })
    const reset = await screen.findByRole("button", {
      name: "Reset agent selection",
    })
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    fireEvent.click(reset)
    flush()
    expect(screen.getByRole("checkbox", { name: "Main Agent" })).toBeChecked()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
  })
})

describe("OAuth spending consent UI", () => {
  beforeEach(() => {
    mocks.authorize.mockReset()
    mocks.authorize.mockResolvedValue({
      err: new Error("Test stops before redirect"),
    })
    mocks.params.scope = "credits:spend"
    mocks.params.client_id = "example-app"
    mocks.params.redirect_uri = "https://example.com/callback"
    mocks.params.resource = ""
    mocks.profile = null
    mocks.params._api_base = ""
    mocks.navigate.mockReset()
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
    mocks.addAccount.mockReset()
    mocks.addAccount.mockResolvedValue(undefined)
  })
  afterEach(cleanup)
  it("renders a sign-in request as only the permissions it asks for", async () => {
    render(withQuery(() => <OAuthConsent />))
    // A listed spending permission always comes with its opt-in, off by
    // default, even for a client with no app profile.
    expect(
      screen.getByRole("checkbox", { name: "Spend your Ditto credits" })
    ).not.toBeChecked()
    // A sign-in lists exactly the requested scopes, even for a client with no
    // app profile, and none of the agent-connection controls.
    expect(screen.getByLabelText("Requested permissions")).toBeVisible()
    expect(
      screen.getByText("Spend your Ditto credits (up to a daily limit you set)")
    ).toBeVisible()
    expect(screen.queryByText("Connection name")).toBeNull()
    expect(screen.queryByText("Expires")).toBeNull()
    expect(screen.queryByLabelText("Daily spending limit (USD)")).toBeNull()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible()
    await clickContinue()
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
    expect(
      mocks.authorize.mock.calls[0][0].authorization_duration_seconds
    ).toBe(connectionDurationSeconds("1mo"))
  })
  it("forwards only the first of repeated resource parameters", async () => {
    ;(mocks.params as { resource: unknown }).resource = [
      "https://api.heyditto.ai/admin",
      "https://api.heyditto.ai/mcp",
    ]
    render(withQuery(() => <OAuthConsent />))
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0].resource).toBe(
      "https://api.heyditto.ai/admin"
    )
  })
  it("treats a Backroom-style identity request as a sign-in, not a connection", async () => {
    // The exact scope string Backroom sends: offline_access must not turn a
    // sign-in into an agent connection.
    mocks.params.scope = "openid email profile org offline_access"
    render(withQuery(() => <OAuthConsent />))
    expect(screen.getByText("Signing in as")).toBeVisible()
    expect(screen.queryByText("Connect agents")).toBeNull()
    expect(screen.queryByText("Connection name")).toBeNull()
    expect(screen.getByText("Stay connected while you're away")).toBeVisible()
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty("agent_id")
  })
  it("names an unnamed client by the site it returns to, never its raw id", () => {
    const id = "ditto-9588e2526f5173791e0f1555d7d553f4006587b687c5fd5c"
    expect(
      oauthClientDisplayName(id, "https://backroom.heyditto.ai/auth/callback")
    ).toBe("backroom.heyditto.ai")
    // A native-app redirect has no meaningful host; keep the id.
    expect(oauthClientDisplayName(id, "cursor://anysphere/callback")).toBe(id)
    // Nor does a loopback listener.
    for (const loopback of [
      "http://127.0.0.1:49152/callback",
      "http://localhost:3000/cb",
      "http://[::1]:8080/cb",
    ]) {
      expect(oauthClientDisplayName(id, loopback)).toBe(id)
    }
    expect(oauthClientDisplayName(id)).toBe(id)
    expect(
      oauthClientDisplayName(
        "https://claude.ai/oauth/mcp-oauth-client-metadata"
      )
    ).toBe("Claude")
  })
  it.each([
    "https://evil.example/claude.ai/mcp-oauth-client-metadata",
    "https://claude.ai.evil.example/oauth/mcp-oauth-client-metadata",
    "https://claude.ai@evil.example/oauth/mcp-oauth-client-metadata",
    "https://user@claude.ai/oauth/mcp-oauth-client-metadata",
    "http://claude.ai/oauth/mcp-oauth-client-metadata",
    "https://claude.ai/oauth/mcp-oauth-client-metadata?x=1",
    "https://claude.ai/oauth/mcp-oauth-client-metadata#x",
    "https://claude.ai/other/mcp-oauth-client-metadata",
  ])("never names a lookalike client Claude: %s", (id) => {
    expect(oauthClientDisplayName(id)).not.toBe("Claude")
  })
  it("names both hosts for a metadata-URL client", () => {
    expect(
      urlClientHosts(
        "https://claude.ai/oauth/mcp-oauth-client-metadata",
        "https://claude.ai/api/mcp/auth_callback"
      )
    ).toEqual({ client: "claude.ai", redirect: "claude.ai" })
    expect(
      urlClientHosts(
        "https://evil.example/client.json",
        "https://collector.example/cb"
      )
    ).toEqual({ client: "evil.example", redirect: "collector.example" })
    expect(
      urlClientHosts("https://evil.example/client.json", "cursor://cb")
    ).toEqual({ client: "evil.example", redirect: "" })
    for (const loopback of [
      "http://127.0.0.1:62440/callback",
      "http://localhost:3000/cb",
      "http://[::1]:8080/cb",
    ]) {
      expect(
        urlClientHosts("https://tool.example/client.json", loopback)
      ).toEqual({ client: "tool.example", redirect: "" })
    }
    expect(urlClientHosts("ditto-9588e2526f", "https://a.example/cb")).toBe(
      null
    )
  })
  it("recognizes canonical ChatGPT Codex metadata URLs", () => {
    for (const token of ["C9fcT1FZX9p0", "another-client_123"]) {
      expect(
        oauthClientDisplayName(
          `https://chatgpt.com/oauth/codex/${token}/client.json`,
          "http://localhost:53123/callback"
        )
      ).toBe("ChatGPT (Codex)")
    }
  })
  it.each([
    "http://chatgpt.com/oauth/codex/token/client.json",
    "https://chatgpt.com.evil.example/oauth/codex/token/client.json",
    "https://evil.example/chatgpt.com/oauth/codex/token/client.json",
    "https://chatgpt.com@evil.example/oauth/codex/token/client.json",
    "https://user@chatgpt.com/oauth/codex/token/client.json",
    "https://chatgpt.com:8443/oauth/codex/token/client.json",
    "https://chatgpt.com/oauth/codex/client.json",
    "https://chatgpt.com/oauth/codex/token/other.json",
    "https://chatgpt.com/oauth/other/token/client.json",
    "https://chatgpt.com/oauth/codex/token/client.json?user=someone",
    "https://chatgpt.com/oauth/codex/token/client.json#someone",
    "not a URL",
  ])("keeps unrecognized client IDs unchanged: %s", (id) => {
    expect(oauthClientDisplayName(id, "http://localhost:53123/callback")).toBe(
      id
    )
  })
  it("classifies scopes into sign-ins and agent connections", () => {
    expect(usesAgentConnection("openid email profile org offline_access")).toBe(
      false
    )
    expect(usesAgentConnection("openid credits:spend")).toBe(false)
    // offline_access alone, or nothing, keeps the legacy MCP connection.
    expect(usesAgentConnection("offline_access")).toBe(true)
    expect(usesAgentConnection("")).toBe(true)
    expect(usesAgentConnection("openid mcp:read offline_access")).toBe(true)
    expect(usesAgentConnection("memory:read memory:write offline_access")).toBe(
      true
    )
  })
  it("binds the requested resource indicator to the code it mints", async () => {
    // The token exchange must name the resource approved at consent; a code
    // minted without it is an MCP code and an admin-resource exchange fails
    // with invalid_grant.
    mocks.params.resource = "https://api.heyditto.ai/admin"
    render(withQuery(() => <OAuthConsent />))
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0].resource).toBe(
      "https://api.heyditto.ai/admin"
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
    // Spending is offered only once the app profile has loaded.
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Spend your Ditto credits" })
    )
    flush()
    fireEvent.change(screen.getByLabelText("Daily spending limit (USD)"), {
      target: { value: "5" },
    })
    flush()
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalled())
    expect(mocks.authorize.mock.calls[0][0]).not.toHaveProperty("agent_id")
    expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
      scope: "openid credits:spend",
      spend_limit_tokens: 5_000_000_000,
    })
  })

  it("clears the spending opt-in and its cap when the acting account changes", async () => {
    mocks.profile = {
      appID: "example-app",
      name: "Example App",
      enabled: true,
      rationale: {},
      endpoints: [],
    }
    mocks.params.scope = "openid credits:spend"
    render(withQuery(() => <OAuthConsent />))
    const spend = () =>
      screen.getByRole("checkbox", { name: "Spend your Ditto credits" })
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Spend your Ditto credits" })
    )
    flush()
    fireEvent.change(screen.getByLabelText("Daily spending limit (USD)"), {
      target: { value: "5" },
    })
    flush()
    mocks.setUid("work-uid")
    await waitFor(() => expect(spend()).not.toBeChecked())
    fireEvent.click(spend())
    flush()
    expect(screen.getByLabelText("Daily spending limit (USD)")).toHaveValue("1")
  })

  it("adds an account and returns to the full consent URL", async () => {
    render(withQuery(() => <OAuthConsent />))

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))
    flush()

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

describe("OAuth consent link hardening", () => {
  const originalLocation = window.location
  let assigned: string[]

  beforeEach(() => {
    assigned = []
    mocks.contextGate = null
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    mocks.authorize.mockReset()
    mocks.deny.mockReset()
    mocks.agentsFetch.mockReset()
    mocks.agentsFetch.mockResolvedValue(consentAgents)
    mocks.params.scope = "memory:read memory:write offline_access"
    mocks.params._api_base = ""
    mocks.params.redirect_uri = "https://example.com/callback"
    const fake = new URL(originalLocation.href)
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        search: fake.search,
        get href() {
          return fake.href
        },
        set href(value: string) {
          assigned.push(value)
        },
      },
    })
  })
  afterEach(() => {
    cleanup()
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    })
    mocks.params._api_base = ""
    mocks.params.redirect_uri = "https://example.com/callback"
  })

  it("never sends authenticated requests to a link-chosen API host", async () => {
    mocks.params._api_base = "https://attacker.example"
    mocks.authorize.mockResolvedValue({ err: new Error("stop") })
    render(withQuery(() => <OAuthConsent />))
    await waitFor(() => expect(mocks.agentsFetch).toHaveBeenCalled())
    for (const [url] of mocks.agentsFetch.mock.calls) {
      expect(String(url)).not.toContain("attacker.example")
    }
    expect(mocks.agentsFetch).toHaveBeenCalled()
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    expect(mocks.authorize.mock.calls[0][1]).toBeUndefined()
  })

  it("Deny navigates only to the redirect the backend validated", async () => {
    mocks.params.redirect_uri = "javascript:alert(document.domain)//"
    mocks.deny.mockResolvedValue({
      err: new Error("redirect_uri not allowed"),
    })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }))
    flush()
    await waitFor(() => expect(mocks.deny).toHaveBeenCalledOnce())
    expect(mocks.deny.mock.calls[0][0]).toEqual({
      client_id: "example-app",
      redirect_uri: "javascript:alert(document.domain)//",
      state: "state",
    })
    await screen.findByText(/couldn't send you back to this app/)
    expect(assigned).toEqual([])
  })

  it("Deny refuses a non-navigable redirect even if one comes back", async () => {
    mocks.deny.mockResolvedValue({
      ok: { redirect_url: "javascript:alert(1)//?error=access_denied" },
    })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }))
    flush()
    await screen.findByText(/couldn't send you back to this app/)
    expect(assigned).toEqual([])
  })

  it("Deny follows the backend's access_denied redirect", async () => {
    const target =
      "https://example.com/callback?error=access_denied&state=state"
    mocks.deny.mockResolvedValue({ ok: { redirect_url: target } })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }))
    flush()
    await waitFor(() => expect(assigned).toEqual([target]))
  })

  it("Deny to a native app leaves a final declined screen, not a busy form", async () => {
    const callback = "cursor://anysphere.cursor-mcp/oauth/callback"
    mocks.params.redirect_uri = callback
    const target = `${callback}?error=access_denied&state=state`
    mocks.deny.mockResolvedValue({ ok: { redirect_url: target } })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }))
    flush()
    await waitFor(() => expect(assigned).toEqual([target]))
    await screen.findByText("Request declined")
    screen.getByText(/You can close this window/)
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
  })

  it("Deny refuses a native-app redirect for a different redirect_uri", async () => {
    mocks.deny.mockResolvedValue({
      ok: { redirect_url: "intent://x#Intent;package=com.attacker;end" },
    })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }))
    flush()
    await screen.findByText(/couldn't send you back to this app/)
    expect(assigned).toEqual([])
  })

  it("Allow refuses a script redirect from the backend", async () => {
    mocks.authorize.mockResolvedValue({
      ok: { redirect_url: "javascript:alert(1)" },
    })
    render(withQuery(() => <OAuthConsent />))
    await waitFor(() => expect(mocks.agentsFetch).toHaveBeenCalled())
    await clickContinue()
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledOnce())
    await screen.findByText(/did not return a redirect/)
    expect(assigned).toEqual([])
  })
})

describe("OAuth consent for an organization's app", () => {
  beforeEach(() => {
    mocks.authorize.mockReset()
    mocks.authorize.mockResolvedValue({
      err: new Error("Test stops before redirect"),
    })
    mocks.deny.mockReset()
    mocks.deny.mockResolvedValue({
      err: new Error("Test stops before redirect"),
    })
    mocks.params.client_id = "example-app"
    mocks.params.scope = "openid email org"
    mocks.params.resource = ""
    mocks.params._api_base = ""
    mocks.profile = null
    mocks.context = null
    mocks.contextGate = null
  })
  afterEach(() => {
    mocks.context = null
    mocks.contextGate = null
    cleanup()
  })

  it("tells someone outside the app's audience they have no access", async () => {
    mocks.context = {
      isApp: true,
      allowed: false,
      member: false,
      external: true,
      trusted: false,
      ownerName: "Acme",
    }
    render(withQuery(() => <OAuthConsent />))
    expect(await screen.findByText(/You don't have access to/)).toBeVisible()
    expect(screen.getByText(/Acme hasn't shared it with/)).toBeVisible()
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Go back" }))
    flush()
    await waitFor(() => expect(mocks.deny).toHaveBeenCalled())
    expect(mocks.authorize).not.toHaveBeenCalled()
  })

  it("warns an external sharee before they consent", async () => {
    mocks.params.scope = "openid email org"
    mocks.context = {
      isApp: true,
      visibility: "shared",
      allowed: true,
      member: false,
      external: true,
      trusted: true,
      ownerName: "Acme",
    }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(/Acme shared this app with you/)
    ).toBeVisible()
    // A non-public app only ever receives its owning organization.
    expect(
      screen.getByText("See whether you're in Acme and your role there")
    ).toBeVisible()
    expect(screen.queryByText(/organizations you're in/)).toBeNull()
    // Trust never skips consent for someone outside the organization.
    expect(screen.getByRole("button", { name: "Continue" })).toBeVisible()
    expect(mocks.authorize).not.toHaveBeenCalled()
  })

  it("discloses organization-maintained member attributes to internal apps only", async () => {
    mocks.params.scope = "openid email org"
    mocks.context = {
      isApp: true,
      visibility: "internal",
      allowed: true,
      member: true,
      external: false,
      trusted: false,
      ownerName: "Acme",
    }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(
        "See the member attributes maintained by this organization for access to its internal apps"
      )
    ).toBeVisible()
  })

  it("signs a member of a trusting organization straight in", async () => {
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: true,
      ownerName: "Acme",
    }
    render(withQuery(() => <OAuthConsent />))
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledTimes(1))
    // The failed attempt brings the ordinary screen back instead of retrying.
    expect(
      await screen.findByRole("button", { name: "Continue" })
    ).toBeVisible()
    expect(mocks.authorize).toHaveBeenCalledTimes(1)
  })

  it("names the operator scope plainly and lists it after identity", () => {
    expect(consentScopes("operator openid org")).toEqual([
      "openid",
      "org",
      "operator",
    ])
    expect(consentScopeLabel("operator")).toBe(
      "Act as you in Ditto's admin tools, with your own permissions"
    )
  })

  it("narrows the org scope only for a non-public app", () => {
    const app = { isApp: true, visibility: "internal", ownerName: "Acme" }
    expect(orgScopeNarrowedTo(app)).toBe("Acme")
    expect(orgScopeNarrowedTo({ ...app, visibility: "shared" })).toBe("Acme")
    expect(orgScopeNarrowedTo({ ...app, visibility: "public" })).toBeNull()
    expect(orgScopeNarrowedTo({ ...app, isApp: false })).toBeNull()
    expect(orgScopeNarrowedTo(null)).toBeNull()
  })

  it("treats operator like the other identity scopes, never an agent connection", () => {
    expect(
      usesAgentConnection("openid email org operator offline_access")
    ).toBe(false)
    expect(usesAgentConnection("operator")).toBe(false)
    expect(usesAgentConnection("operator memory:read")).toBe(true)
  })

  it("keeps the org line narrowed when the owner has no name", () => {
    expect(
      orgScopeNarrowedTo({ isApp: true, visibility: "internal", ownerName: "" })
    ).toBe("")
    expect(orgScopeNarrowedTo({ isApp: true, visibility: "public" })).toBe(null)
  })

  it("words the org line with a translated fallback when the owner has no name", async () => {
    mocks.context = {
      isApp: true,
      visibility: "internal",
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(
        "See whether you're in the organization that owns this app and your role there"
      )
    ).toBeTruthy()
  })

  it("never skips consent without an app context", () => {
    const trusted = {
      allowed: true,
      trusted: true,
      member: true,
      external: false,
    }
    expect(skipsConsent({ ...trusted, isApp: false }, "openid")).toBe(false)
    expect(skipsConsent(trusted, "openid")).toBe(false)
    expect(skipsConsent({ ...trusted, isApp: true }, "openid")).toBe(true)
  })

  it("waits for registered memory-app context before showing organization", async () => {
    let open: () => void = () => {}
    mocks.params.scope = "memory:read memory:write"
    mocks.contextGate = new Promise<void>((resolve) => (open = resolve))
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    await screen.findByRole("button", { name: "Continue" })
    expect(
      screen.queryByText(/Memories are organized automatically/)
    ).toBeNull()
    expect(mocks.agentsFetch).not.toHaveBeenCalled()
    open()
    await waitFor(() => expect(mocks.agentsFetch).toHaveBeenCalled())
    expect(
      screen.queryByText(/Memories are organized automatically/)
    ).toBeNull()
  })

  it("organizes metadata-URL clients while their app-context query is disabled", async () => {
    mocks.params.client_id = "https://client.example/metadata.json"
    mocks.params.scope = "memory:read memory:write"
    mocks.contextGate = new Promise<void>(() => {})
    render(withQuery(() => <OAuthConsent />))
    await screen.findByText(/Memories are organized automatically/)
    expect(mocks.agentsFetch).not.toHaveBeenCalled()
  })

  it("holds Continue until the app's audience is known", async () => {
    let open: () => void = () => {}
    mocks.contextGate = new Promise<void>((resolve) => (open = resolve))
    mocks.context = {
      isApp: true,
      visibility: "internal",
      allowed: true,
      member: true,
      external: false,
      trusted: false,
      ownerName: "Acme",
    }
    render(withQuery(() => <OAuthConsent />))
    const button = await screen.findByRole("button", { name: "Continue" })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    flush()
    expect(mocks.authorize).not.toHaveBeenCalled()
    open()
    await waitFor(() => expect(button).toBeEnabled())
  })

  it("lets someone cancel a trusted sign-in that is still in flight", async () => {
    mocks.authorize.mockReset().mockReturnValue(new Promise(() => {}))
    mocks.context = {
      isApp: true,
      allowed: true,
      member: true,
      external: false,
      trusted: true,
      ownerName: "Acme",
    }
    render(withQuery(() => <OAuthConsent />))
    await waitFor(() => expect(mocks.authorize).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    flush()
    await waitFor(() => expect(mocks.deny).toHaveBeenCalledTimes(1))
  })

  it("only skips a plain sign-in", () => {
    const member = {
      isApp: true,
      allowed: true,
      trusted: true,
      member: true,
      external: false,
    }
    expect(skipsConsent(member, "openid email org")).toBe(true)
    expect(skipsConsent(member, "memory:read")).toBe(false)
    expect(skipsConsent(member, "openid credits:spend")).toBe(false)
    expect(skipsConsent({ ...member, external: true }, "openid")).toBe(false)
    expect(skipsConsent({ ...member, trusted: false }, "openid")).toBe(false)
    expect(skipsConsent({ ...member, allowed: false }, "openid")).toBe(false)
    expect(skipsConsent(null, "openid")).toBe(false)
  })
})

describe("OAuth consent scope labels", () => {
  it("keeps CRM consent explicit and separate from memory agent selection", () => {
    const scope = "partner:crm:read partner:crm:write offline_access"
    expect(usesAgentConnection(scope)).toBe(false)
    expect(consentScopes(scope)).toEqual([
      "partner:crm:read",
      "partner:crm:write",
      "offline_access",
    ])
    expect(
      skipsConsent(
        {
          isApp: true,
          allowed: true,
          trusted: true,
          member: true,
          external: false,
        },
        scope
      )
    ).toBe(false)
    expect(consentScopeLabel("partner:crm:read")).toContain("partner leads")
    expect(consentScopeLabel("partner:crm:write")).toContain(
      "program permissions"
    )
  })
  const advertised = backendScopes.advertised.join(" ")
  beforeEach(() => {
    mocks.authorize.mockReset()
    mocks.agentsFetch.mockReset()
    mocks.agentsFetch.mockResolvedValue(consentAgents)
    mocks.params.client_id = "ditto-3f2a9c"
    mocks.params.redirect_uri = "http://localhost:6274/oauth/callback"
    mocks.params.resource = ""
    mocks.params._api_base = ""
    mocks.params.scope = advertised
    mocks.profile = {
      appID: "ditto-3f2a9c",
      name: "MCP Inspector",
      enabled: true,
      rationale: {},
      endpoints: [],
    }
    mocks.context = null
    mocks.contextGate = null
  })
  afterEach(() => {
    mocks.profile = null
    mocks.context = null
    cleanup()
  })

  it.each([
    ...new Set([...backendScopes.advertised, ...backendScopes.grantable]),
  ])("has a human label for backend scope %s", (scope) => {
    const label = consentScopeLabel(scope)
    expect(label).toBeTruthy()
    expect(label).not.toBe(scope)
  })

  it.each(["apps:read", "apps:write"])(
    "does not offer retired connected-app MCP scope %s",
    (scope) => {
      expect(backendScopes.advertised).not.toContain(scope)
      expect(backendScopes.grantable).not.toContain(scope)
      expect(consentScopeLabel(scope)).toBeNull()
    }
  )

  it("never shows an unlabeled scope as a bare id", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const t = (key: string, params?: Record<string, string | number>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(params?.[name] ?? "")
      )
    expect(consentScopeLine("org", t)).toBe(
      "See which Ditto organizations you're in and your role in each"
    )
    expect(consentScopeLabel("constructor")).toBeNull()
    expect(consentScopeLine("files:read", t)).toBe(
      "Other access this app asked for (files:read)"
    )
    expect(warn).toHaveBeenCalledWith(
      "[oauth consent] no label for requested scope",
      "files:read"
    )
    warn.mockRestore()
  })

  it("lists only what a bare client is granted, once per permission", () => {
    // Partner CRM is an opt-in checkbox, never a listed grant.
    expect(grantedConsentScopes(advertised, true)).toEqual([
      "memory:read",
      "memory:write",
      "memory:delete",
      "memory:publish",
      "offline_access",
    ])
    // A registered app, or an audience not yet known, keeps the identity and
    // spending lines; the legacy mcp:* scopes still read as one line each.
    expect(grantedConsentScopes(advertised, false)).toEqual([
      "openid",
      "email",
      "profile",
      "org",
      "credits:spend",
      "memory:read",
      "memory:write",
      "memory:delete",
      "memory:publish",
      "offline_access",
    ])
    expect(grantedConsentScopes("mcp:read mcp:write", true)).toEqual([
      "mcp:read",
      "mcp:write",
    ])
    // The backend refuses a bare client asking only for identity; show what
    // it asked for rather than an empty list.
    expect(grantedConsentScopes("openid org offline_access", true)).toEqual([
      "openid",
      "org",
      "offline_access",
    ])
  })

  it("shows an MCP connector every scope it requested by name, never by id", async () => {
    // The scope string MCP Inspector sends after reading discovery.
    mocks.context = {
      isApp: false,
      allowed: true,
      member: false,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    const list = await screen.findByRole("list", {
      name: "Requested permissions",
    })
    await waitFor(() =>
      expect(list.textContent).not.toContain("Confirm who you are")
    )
    expect(list.textContent).toContain("Read your memories")
    expect(list.textContent).toContain("Publish memories")
    expect(list.textContent).toContain("Stay connected while you're away")
    // authorize drops identity and organization scopes for a DCR client and
    // refuses it spending, so neither is listed or offered.
    expect(list.textContent).not.toContain("organizations")
    expect(list.textContent).not.toContain("email address")
    expect(list.textContent).not.toContain("credits")
    expect(list.textContent).not.toContain("apps you connect to Ditto")
    expect(screen.queryByLabelText("Spend your Ditto credits")).toBeNull()
    const lines = [...list.querySelectorAll("li > p:first-child")].map(
      (p) => p.textContent?.trim() ?? ""
    )
    expect(lines.length).toBeGreaterThan(0)
    expect(new Set(lines).size).toBe(lines.length)
    for (const line of lines) {
      expect(backendScopes.grantable).not.toContain(line)
    }
  })

  it("labels the org scope for a registered app", async () => {
    mocks.params.client_id = "example-app"
    mocks.context = {
      isApp: true,
      visibility: "public",
      allowed: true,
      member: false,
      external: false,
      trusted: false,
    }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByText(
        "See which Ditto organizations you're in and your role in each"
      )
    ).toBeVisible()
    expect(screen.queryByText("org", { exact: true })).toBeNull()
  })
})

describe("OAuth consent connection name", () => {
  const dcrClient = "ditto-3f2a9c0e8b7d"
  beforeEach(() => {
    mocks.authorize.mockReset()
    mocks.agentsFetch.mockReset()
    mocks.agentsFetch.mockResolvedValue(consentAgents)
    mocks.params.client_id = dcrClient
    mocks.params.redirect_uri = "http://localhost:6274/oauth/callback"
    mocks.params.scope = "memory:read memory:write offline_access"
    mocks.params.resource = ""
    mocks.params._api_base = ""
    mocks.profile = {
      appID: dcrClient,
      name: "MCP Inspector",
      enabled: true,
      rationale: {},
      endpoints: [],
    }
    mocks.profileGate = null
    mocks.context = null
  })
  afterEach(() => {
    mocks.profile = null
    mocks.profileGate = null
    cleanup()
  })

  it("names a registered client's connection after the client, not its id", async () => {
    render(withQuery(() => <OAuthConsent />))
    const name = (await screen.findByLabelText(
      "Connection name"
    )) as HTMLInputElement
    await waitFor(() => expect(name.value).toBe("MCP Inspector"))
    expect(name.value).not.toContain(dcrClient)
  })

  it("names a client-metadata client by its document, not its URL", async () => {
    const claudeCode = "https://claude.ai/oauth/claude-code-client-metadata"
    mocks.params.client_id = claudeCode
    mocks.params.redirect_uri = "http://localhost:53682/callback"
    mocks.profile = {
      appID: claudeCode,
      name: "Claude Code",
      enabled: true,
      rationale: {},
      endpoints: [],
    }
    render(withQuery(() => <OAuthConsent />))
    const name = (await screen.findByLabelText(
      "Connection name"
    )) as HTMLInputElement
    await waitFor(() => expect(name.value).toBe("Claude Code"))
    await waitFor(() =>
      expect(document.body.textContent).toContain("Allow Claude Code")
    )
    expect(document.body.textContent).not.toContain(claudeCode)
    expect(screen.getByTestId("oauth-client-hosts").textContent).toContain(
      "claude.ai"
    )
  })

  it("keeps a name the person typed before the client's name loaded", async () => {
    let release = () => {}
    mocks.profileGate = new Promise<void>((resolve) => {
      release = resolve
    })
    render(withQuery(() => <OAuthConsent />))
    const name = (await screen.findByLabelText(
      "Connection name"
    )) as HTMLInputElement
    expect(name.value).toBe(dcrClient)
    fireEvent.input(name, { target: { value: "Laptop inspector" } })
    flush()
    release()
    // The profile has arrived once the heading names the client.
    await waitFor(() =>
      expect(document.body.textContent).toContain("MCP Inspector")
    )
    await Promise.resolve()
    expect(name.value).toBe("Laptop inspector")
  })
})

describe("OAuth consent connecting several accounts", () => {
  const originalLocation = window.location
  let assigned: string[]
  const events: string[] = []

  beforeEach(() => {
    assigned = []
    events.length = 0
    mocks.context = null
    mocks.contextGate = null
    mocks.features = {}
    mocks.setUid("user")
    mocks.params.client_id = "https://claude.ai/oauth/mcp-oauth-client-metadata"
    mocks.params.redirect_uri = "https://claude.ai/api/mcp/auth_callback"
    mocks.params.scope = "mcp:read mcp:write offline_access"
    mocks.params.resource = ""
    mocks.params._api_base = ""
    mocks.authorize.mockReset()
    mocks.authorize.mockResolvedValue({
      ok: {
        redirect_url: "https://claude.ai/api/mcp/auth_callback?code=c",
        account_links: [{ user_code: "WXYZ-2345" }],
      },
    })
    mocks.restoreUser.mockReset()
    mocks.restoreUser.mockResolvedValue({ uid: "work-uid" })
    mocks.approveLink.mockReset()
    mocks.approveLink.mockImplementation(async () => {
      events.push("approved")
      return { ok: { success: true } }
    })
    const fake = new URL(originalLocation.href)
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        search: fake.search,
        get href() {
          return fake.href
        },
        set href(value: string) {
          events.push("redirect")
          assigned.push(value)
        },
      },
    })
  })
  afterEach(() => {
    cleanup()
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    })
    mocks.features = {}
    mocks.params.client_id = "example-app"
    mocks.params.redirect_uri = "https://example.com/callback"
  })

  it("approves each ticked account as that account before returning to the client", async () => {
    render(withQuery(() => <OAuthConsent />))
    const work = await screen.findByRole("checkbox", { name: /Work User/ })
    expect(work).not.toBeChecked()
    fireEvent.click(work)
    flush()
    await clickContinue()
    await waitFor(() => expect(assigned).toHaveLength(1))
    expect(mocks.authorize.mock.calls[0][0]).toMatchObject({
      link_accounts: 1,
    })
    expect(mocks.restoreUser).toHaveBeenCalledWith("work")
    expect(mocks.approveLink).toHaveBeenCalledWith(
      "WXYZ-2345",
      { uid: "work-uid" },
      undefined
    )
    expect(events).toEqual(["approved", "redirect"])
  })

  it("sends no link request when no other account is ticked", async () => {
    render(withQuery(() => <OAuthConsent />))
    await screen.findByRole("checkbox", { name: /Work User/ })
    await clickContinue()
    await waitFor(() => expect(assigned).toHaveLength(1))
    expect(mocks.authorize.mock.calls[0][0].link_accounts).toBeUndefined()
    expect(mocks.approveLink).not.toHaveBeenCalled()
  })

  it("names an account it could not add, then continues on request", async () => {
    mocks.restoreUser.mockResolvedValue(null)
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Work User/ }))
    flush()
    await clickContinue()
    const alert = await screen.findByText(/could not be added/)
    expect(alert.closest("[role=alert]")).toHaveTextContent("work@example.com")
    expect(mocks.approveLink).not.toHaveBeenCalled()
    expect(assigned).toEqual([])
    fireEvent.click(
      screen.getByRole("button", { name: "Continue without them" })
    )
    expect(assigned).toEqual(["https://claude.ai/api/mcp/auth_callback?code=c"])
  })

  it("treats a refused approval as not added", async () => {
    mocks.approveLink.mockResolvedValue({
      ok: { success: false, message: "expired" },
    })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Work User/ }))
    flush()
    await clickContinue()
    await screen.findByText(/could not be added/)
    expect(mocks.approveLink).toHaveBeenCalledOnce()
    expect(assigned).toEqual([])
  })

  it("never approves as an account other than the one ticked", async () => {
    mocks.restoreUser.mockResolvedValue({ uid: "someone-else" })
    render(withQuery(() => <OAuthConsent />))
    fireEvent.click(await screen.findByRole("checkbox", { name: /Work User/ }))
    flush()
    await clickContinue()
    await screen.findByText(/could not be added/)
    expect(mocks.approveLink).not.toHaveBeenCalled()
  })

  it("offers it whatever the feature flags say", async () => {
    mocks.features = {}
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByRole("checkbox", { name: /Work User/ })
    ).toBeInTheDocument()
  })

  it("follows the backend on whether this client may link accounts", async () => {
    // An app id (here a graph's) used as the OAuth client: not a registered
    // app, yet the backend refuses to link accounts through it.
    mocks.params.client_id = "acme-graph-client"
    mocks.params.redirect_uri = "https://graph.acme.test/callback"
    const base = {
      isApp: false,
      allowed: true,
      member: false,
      external: false,
      trusted: false,
    }
    mocks.context = { ...base, canLinkAccounts: false }
    const refused = render(withQuery(() => <OAuthConsent />))
    // Continue enables only once the context has answered; before that no
    // non-URL client is offered accounts whatever the answer.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    expect(screen.queryByTestId("oauth-link-accounts")).toBeNull()
    refused.unmount()

    mocks.context = { ...base, canLinkAccounts: true }
    render(withQuery(() => <OAuthConsent />))
    expect(
      await screen.findByRole("checkbox", { name: /Work User/ })
    ).toBeInTheDocument()
  })

  it("withdraws it when ticked CRM access would replace the default scope", async () => {
    // An empty request is the default connector scope; ticking CRM sends CRM
    // alone, which cannot reach other accounts.
    mocks.params.scope = ""
    mocks.features = { partner_program: true }
    render(withQuery(() => <OAuthConsent />))
    await screen.findByRole("checkbox", { name: /Work User/ })
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /Read the partner leads/ })
    )
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("oauth-link-accounts")).toBeNull()
    )
  })

  it("only offers it on a writable MCP connection", () => {
    expect(
      consentCanLinkAccounts("mcp:read mcp:write offline_access", true)
    ).toBe(true)
    expect(consentCanLinkAccounts("", true)).toBe(true)
    // Only an empty scope becomes the default one.
    expect(consentCanLinkAccounts("offline_access", true)).toBe(false)
    expect(consentCanLinkAccounts("partner:crm:read", true)).toBe(false)
    expect(consentCanLinkAccounts("mcp:read offline_access", true)).toBe(false)
    expect(consentCanLinkAccounts("memory:read memory:write", true)).toBe(false)
    expect(consentCanLinkAccounts("mcp:read mcp:write", false)).toBe(false)
    expect(consentCanLinkAccounts("openid email profile", true)).toBe(false)
    expect(consentCanLinkAccounts("partner:guide offline_access", true)).toBe(
      false
    )
  })
})
