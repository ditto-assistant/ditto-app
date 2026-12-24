import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { ConsentRequest } from "@/api/appGrants"
import type { AuthPageData } from "./contracts"
import {
  consentSpendTokens,
  oauthFormCapabilities,
  parseAppConsentForm,
  parseOAuthConsentForm,
  selectedLinkAccountIDs,
} from "./consentForms"

function page(scope = "mcp:read mcp:write offline_access"): AuthPageData {
  return {
    path: "/oauth/consent",
    returnTo: "/oauth/consent?client_id=registered-client",
    csrfToken: "form-csrf",
    error: null,
    microsoftEnabled: false,
    appURL: "https://app.heyditto.ai",
    session: {
      userID: "person-a",
      email: "a@example.com",
      emailVerified: true,
      canAccess: true,
      accounts: [
        {
          userID: "person-a",
          email: "a@example.com",
          emailVerified: true,
          active: true,
        },
        {
          userID: "person-b",
          email: "b@example.com",
          emailVerified: true,
          active: false,
        },
      ],
    },
    oauth: {
      params: {
        client_id: "registered-client",
        redirect_uri: "https://client.example/callback",
        response_type: "code",
        state: "request-state",
        nonce: "oidc-nonce",
        code_challenge: "pkce-challenge",
        code_challenge_method: "S256",
        resource: "https://api.heyditto.ai/mcp",
        scope,
      },
      profile: null,
      context: {
        isApp: true,
        allowed: true,
        member: false,
        external: true,
        trusted: false,
      },
      agents: [
        {
          id: "research",
          name: "Research",
          status: "active",
          kind: "chat",
        } as ChatAgent,
      ],
      features: null,
      contextFailed: false,
      agentsFailed: false,
    },
  }
}

function form(values: Record<string, string | string[]> = {}): FormData {
  const result = new FormData()
  const defaults = {
    connection_name: "My connection",
    session_cooldown_seconds: "600",
    agent_mode: "existing",
    agent_ids: ["main"],
    agent_id: "main",
    ...values,
  }
  for (const [name, value] of Object.entries(defaults)) {
    for (const item of typeof value === "string" ? [value] : value)
      result.append(name, item)
  }
  return result
}

describe("native OAuth consent", () => {
  it.each([
    ["partner:guide offline_access", "https://api.heyditto.ai/mcp/partners"],
    ["memory:read", "https://pr-4106-api.heyditto.ai/mcp/partners"],
    ["partner:guide memory:read", "https://api.heyditto.ai/mcp"],
  ])(
    "refuses retired requests even when posted directly (%s)",
    (scope, resource) => {
      const requestPage = page(scope)
      requestPage.oauth!.params.resource = resource
      expect(parseOAuthConsentForm(form(), requestPage)).toBeNull()
    }
  )

  it("keeps the server-loaded client, PKCE, state, resource and nonce binding", () => {
    const result = parseOAuthConsentForm(
      form({ client_id: "injected-client", state: "injected-state" }),
      page()
    )
    expect(result).toMatchObject({
      client_id: "registered-client",
      state: "request-state",
      nonce: "oidc-nonce",
      code_challenge: "pkce-challenge",
      code_challenge_method: "S256",
      resource: "https://api.heyditto.ai/mcp",
      authorization_never_expires: true,
      agent_id: "main",
      agent_ids: ["main"],
    })
  })

  it("requires the destination to be among the selected owned agents", () => {
    expect(
      parseOAuthConsentForm(
        form({ agent_ids: ["main", "research"], agent_id: "research" }),
        page()
      )
    ).toMatchObject({ agent_id: "research", agent_ids: ["main", "research"] })
    expect(
      parseOAuthConsentForm(
        form({ agent_ids: ["research", "unknown"], agent_id: "research" }),
        page()
      )
    ).toBeNull()
    expect(
      parseOAuthConsentForm(
        form({ agent_ids: ["research", "main"], agent_id: "unknown" }),
        page()
      )
    ).toBeNull()
    expect(parseOAuthConsentForm(form({ agent_ids: [] }), page())).toBeNull()
    expect(
      parseOAuthConsentForm(form({ agent_ids: ["main", "main"] }), page())
    ).toBeNull()
  })

  it("chooses the sole selected agent automatically and supports a new agent", () => {
    expect(
      parseOAuthConsentForm(
        form({ agent_ids: ["research"], agent_id: "main" }),
        page()
      )
    ).toMatchObject({ agent_id: "research", agent_ids: ["research"] })
    const data = page()
    data.oauth!.agentsFailed = true
    expect(parseOAuthConsentForm(form(), data)).toBeNull()
    expect(
      parseOAuthConsentForm(
        form({ agent_mode: "new", new_agent_name: "  Work  " }),
        data
      )
    ).toMatchObject({ new_agent_name: "Work" })
    expect(
      parseOAuthConsentForm(
        form({ agent_mode: "new", new_agent_name: " " }),
        data
      )
    ).toBeNull()
  })

  it("rejects active agent kinds that cannot receive external connections", () => {
    const data = page()
    data.oauth!.agents.push(
      ...["inference_endpoint", "connector", "agent_account"].map(
        (kind) =>
          ({
            id: `unattachable-${kind}`,
            name: kind,
            status: "active",
            kind,
          }) as ChatAgent
      )
    )
    for (const kind of ["inference_endpoint", "connector", "agent_account"])
      expect(
        parseOAuthConsentForm(
          form({ agent_ids: [`unattachable-${kind}`] }),
          data
        )
      ).toBeNull()
  })

  it("does not require manual agent choices for automatic memory routing", () => {
    const data = page()
    data.oauth!.params.client_id =
      "https://claude.ai/oauth/mcp-oauth-client-metadata"
    data.oauth!.context = null
    data.oauth!.agents = []
    const result = parseOAuthConsentForm(form({ agent_ids: [] }), data)
    expect(result).not.toBeNull()
    expect(result?.agent_id).toBeUndefined()
    expect(result?.agent_ids).toBeUndefined()
  })

  it("blocks unresolved audience and access gates", () => {
    const unresolved = page()
    unresolved.oauth!.contextFailed = true
    expect(parseOAuthConsentForm(form(), unresolved)).toBeNull()
    const denied = page()
    denied.oauth!.context!.allowed = false
    expect(parseOAuthConsentForm(form(), denied)).toBeNull()
    const unverified = page()
    unverified.session!.canAccess = false
    expect(parseOAuthConsentForm(form(), unverified)).toBeNull()
    const wrongChallenge = page()
    wrongChallenge.oauth!.params.code_challenge_method = "plain"
    expect(parseOAuthConsentForm(form(), wrongChallenge)).toBeNull()
  })

  it("keeps spending off unless explicitly approved and validates the daily cap", () => {
    const data = page("openid credits:spend")
    expect(parseOAuthConsentForm(form(), data)).toMatchObject({
      scope: "openid",
    })
    expect(
      parseOAuthConsentForm(form(), data)?.spend_limit_tokens
    ).toBeUndefined()
    expect(
      parseOAuthConsentForm(
        form({ spending_enabled: "yes", daily_spend_usd: "0.000000001" }),
        data
      )
    ).toMatchObject({ scope: "openid credits:spend", spend_limit_tokens: 1 })
    for (const amount of [
      "0",
      "-1",
      "1000.000000001",
      "1e3",
      "1.0000000001",
      "Infinity",
      "",
    ]) {
      expect(
        parseOAuthConsentForm(
          form({ spending_enabled: "yes", daily_spend_usd: amount }),
          data
        )
      ).toBeNull()
    }
    const duplicate = form({ spending_enabled: "yes", daily_spend_usd: "1" })
    duplicate.append("spending_enabled", "yes")
    expect(parseOAuthConsentForm(duplicate, data)).toBeNull()
  })

  it("never gives unchecked opt-in scopes or offers feature-gated extras without access", () => {
    const onlyOptional = page("partner:crm:read offline_access")
    expect(parseOAuthConsentForm(form(), onlyOptional)).toBeNull()
    expect(
      parseOAuthConsentForm(
        form({ confirmed_scope: ["partner:crm:read"] }),
        onlyOptional
      )
    ).toMatchObject({
      scope: "offline_access partner:crm:read",
      confirmed_scopes: ["partner:crm:read"],
    })
    expect(
      parseOAuthConsentForm(
        form({ confirmed_scope: ["partner:crm:write"] }),
        page()
      )
    ).toBeNull()
    expect(
      parseOAuthConsentForm(
        form({ confirmed_scope: ["unknown"] }),
        onlyOptional
      )
    ).toBeNull()
  })

  it("keeps a sign-in at 30 days and a connection until revoked, whatever a stale page posts", () => {
    const signIn = parseOAuthConsentForm(
      form({ connection_duration: "1h" }),
      page("openid email profile")
    )
    expect(signIn?.authorization_duration_seconds).toBe(2592000)
    expect(signIn?.authorization_never_expires).toBeUndefined()
    expect(signIn?.agent_id).toBeUndefined()
    // DITTO-2489: there is no duration picker. A connection_duration posted
    // by an older cached page is ignored, never trusted.
    for (const posted of ["1h", "1w", "never", "garbage"]) {
      const connection = parseOAuthConsentForm(
        form({ connection_duration: posted }),
        page()
      )
      expect(connection?.authorization_never_expires).toBe(true)
      expect(connection).not.toHaveProperty("authorization_duration_seconds")
    }
  })

  it("links only separately signed-in accounts when the consent allows linking", () => {
    const data = page()
    data.oauth!.context!.isApp = false
    data.oauth!.context!.canLinkAccounts = true
    expect(
      parseOAuthConsentForm(form({ link_account: ["person-b"] }), data)
        ?.link_accounts
    ).toBe(1)
    expect(
      selectedLinkAccountIDs(
        form({ link_account: ["person-b"] }),
        data,
        "mcp:write"
      )
    ).toEqual(["person-b"])
    expect(
      parseOAuthConsentForm(form({ link_account: ["person-a"] }), data)
    ).toBeNull()
    expect(
      parseOAuthConsentForm(form({ link_account: ["person-c"] }), data)
    ).toBeNull()
    expect(
      parseOAuthConsentForm(
        form({ link_account: ["person-b", "person-b"] }),
        data
      )
    ).toBeNull()
    data.oauth!.context!.canLinkAccounts = false
    expect(
      parseOAuthConsentForm(form({ link_account: ["person-b"] }), data)
    ).toBeNull()
  })
})

describe("credit amount precision", () => {
  it("admits exact values up to the documented maximum", () => {
    expect(consentSpendTokens("1.123456789")).toBe(1123456789)
    expect(consentSpendTokens("1000")).toBe(1000000000000)
    expect(consentSpendTokens("0.000000001")).toBe(1)
    expect(consentSpendTokens("0001")).toBeNull()
  })
})

describe("native app consent scope subsets", () => {
  it("only submits scopes the person checked from this request", () => {
    const data = page()
    data.appConsent = {
      status: "pending",
      requestedScopes: ["memories:read:main", "memories:create:app"],
    } as ConsentRequest
    expect(
      parseAppConsentForm(
        form({ approved_scope: ["memories:create:app"] }),
        data
      )
    ).toEqual(["memories:create:app"])
    expect(
      parseAppConsentForm(
        form({ approved_scope: ["memories:delete:main"] }),
        data
      )
    ).toBeNull()
    expect(
      parseAppConsentForm(
        form({
          approved_scope: ["memories:create:app", "memories:create:app"],
        }),
        data
      )
    ).toBeNull()
    expect(parseAppConsentForm(form(), data)).toEqual([])
    data.appConsent.status = "approved"
    expect(parseAppConsentForm(form(), data)).toBeNull()
  })
})

describe("chat apps on the native consent form (DITTO-2804)", () => {
  function chatPage(): AuthPageData {
    const p = page()
    const context = {
      isApp: false,
      allowed: true,
      member: false,
      external: false,
      trusted: false,
      chatsEnabled: true,
      chatApps: [
        {
          connection_id: "tg",
          account_binding:
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          platform: "telegram",
          platform_name: "Telegram",
          label: "@a",
          available: true,
        },
        {
          connection_id: "slack",
          account_binding:
            "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          platform: "slack",
          platform_name: "Slack",
          label: "Acme",
          available: true,
        },
      ],
    }
    p.oauth!.context = context
    p.oauth!.chatContext = context
    return p
  }

  it("sends nothing about chats when no app is ticked", () => {
    const result = parseOAuthConsentForm(form(), chatPage())
    expect(result?.scope?.split(" ")).not.toContain("chats:read")
    expect(result?.chat_connections).toBeUndefined()
  })

  it("sends a ticked app with the binding the page showed", () => {
    const result = parseOAuthConsentForm(
      form({
        chat_connection:
          "tg:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }),
      chatPage()
    )
    expect(result?.scope?.split(" ")).toContain("chats:read")
    expect(result?.chat_connections).toEqual([
      {
        connection_id: "tg",
        account_binding:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    ])
  })

  it("Select all means the apps the page showed, nothing connected since", () => {
    const result = parseOAuthConsentForm(
      form({
        chat_all: "yes",
        chat_shown: [
          "tg:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "slack:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        ],
      }),
      chatPage()
    )
    expect(result?.chat_connections?.map((p) => p.connection_id)).toEqual([
      "tg",
      "slack",
    ])
  })

  it("refuses an app this account does not have or a malformed pick", () => {
    expect(
      parseOAuthConsentForm(
        form({
          chat_connection:
            "other:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        }),
        chatPage()
      )
    ).toBeNull()
    expect(
      parseOAuthConsentForm(form({ chat_connection: "tg:short" }), chatPage())
    ).toBeNull()
    expect(
      parseOAuthConsentForm(
        form({
          chat_connection: [
            "tg:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "tg:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          ],
        }),
        chatPage()
      )
    ).toBeNull()
  })

  it("ignores chat picks when the account may not use chats", () => {
    const p = chatPage()
    p.oauth!.chatContext = { ...p.oauth!.chatContext!, chatsEnabled: false }
    const result = parseOAuthConsentForm(
      form({
        chat_connection:
          "tg:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }),
      p
    )
    expect(result?.chat_connections).toBeUndefined()
    expect(result?.scope?.split(" ")).not.toContain("chats:read")
  })
})

describe("server report consent", () => {
  it("rejects incompatible required reports and omits ineligible optional metadata", () => {
    const data = page("profile email")
    const params = data.oauth!.params
    params.required_connectors = "google_analytics"
    expect(oauthFormCapabilities(data).invalidReports).toBe(true)
    expect(parseOAuthConsentForm(form(), data)).toBeNull()
    delete params.required_connectors
    params.optional_connectors = "google_analytics"
    const request = parseOAuthConsentForm(form(), data)
    expect(request).not.toBeNull()
    expect(request).not.toHaveProperty("optional_connectors")
    expect(request).not.toHaveProperty("connector_choices")
    expect(
      parseOAuthConsentForm(form({ connector_choice: "forged" }), data)
    ).toBeNull()
  })
  it("rejects malformed provider lists consistently with the authorization endpoint", () => {
    const data = page("openid profile email")
    for (const providers of [
      "google_analytics,google_analytics",
      "google_search_console,",
      " google_analytics",
    ]) {
      data.oauth!.params.optional_connectors = providers
      expect(oauthFormCapabilities(data).invalidReports).toBe(true)
      expect(parseOAuthConsentForm(form(), data)).toBeNull()
    }
  })
  it("requires a live choice per required provider and never trusts posted providers", () => {
    const data = page("openid profile email")
    const request = data.oauth!
    request.params.required_connectors = "google_analytics"
    request.params.optional_connectors = "google_search_console"
    request.context!.trusted = true
    request.context!.connectorChoices = [
      { provider: "google_analytics", choice: "one", label: "First" },
      { provider: "google_analytics", choice: "two", label: "Second" },
      { provider: "google_search_console", choice: "three", label: "Search" },
    ]
    for (const ids of [[], ["three"], ["one", "one"], ["one", "stale"]]) {
      expect(
        parseOAuthConsentForm(form({ connector_choice: ids }), data)
      ).toBeNull()
    }
    const checked = form({
      connector_choice: ["one", "two"],
      required_connectors: "other",
    })
    expect(parseOAuthConsentForm(checked, data)).toMatchObject({
      required_connectors: "google_analytics",
      optional_connectors: "google_search_console",
      connector_choices: ["one", "two"],
    })
    request.context!.connectorChoices = []
    expect(parseOAuthConsentForm(checked, data)).toBeNull()
    delete request.params.required_connectors
    expect(parseOAuthConsentForm(form(), data)).toMatchObject({
      optional_connectors: "google_search_console",
      connector_choices: [],
    })
  })
})
