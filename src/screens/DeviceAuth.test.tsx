/// <reference lib="dom" />
import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DeviceAuth, { formatUserCode } from "./DeviceAuth"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  chatChoices: {
    data: { enabled: false, connections: [] as unknown[] } as unknown,
    isSuccess: true,
  },
  navigate: vi.fn(),
  searchParams: {} as Record<string, string>,
  location: {
    pathname: "/device",
    search: "?code=ABCD-1234&intent=claude",
    hash: "",
  },
  user: {
    uid: "uid-peyton",
    email: "peyton@heyditto.ai",
    displayName: "Peyton",
    photoURL: null as string | null,
  } as Record<string, unknown> | null,
  accountSessions: [
    {
      id: "default",
      uid: "uid-peyton",
      email: "peyton@heyditto.ai",
      displayName: "Peyton",
      photoURL: null,
      lastActiveAt: 1,
    },
    {
      id: "alt",
      uid: "uid-alt",
      email: "alt@heyditto.ai",
      displayName: "Alt Account",
      photoURL: null,
      lastActiveAt: 0,
    },
  ],
  activeAccountID: "default",
  addAccount: vi.fn(),
  switchAccount: vi.fn(),
  verify: vi.fn(),
  createEndpoint: vi.fn(),
  context: {
    data: undefined as Record<string, unknown> | undefined,
    isSuccess: false,
    isError: false,
    isLoading: false,
    /** Answers only for a full code, as the real query does. */
    needsCode: false,
    refetch: vi.fn(),
  },
  endpoints: {
    data: undefined as Record<string, unknown> | undefined,
    isLoading: false,
    isError: false,
    isSuccess: true,
  },
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    CheckCircle: Icon,
    ChevronDown: Icon,
    Link2: Icon,
    Loader2: Icon,
    Lock: Icon,
    Plus: Icon,
    Server: Icon,
    TerminalSquare: Icon,
    UserPlus: Icon,
    XCircle: Icon,
  }
})

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useSearchParams: () => [mocks.searchParams, vi.fn()],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.user,
    isLoading: () => false,
    accountSessions: () => mocks.accountSessions,
    activeAccountID: () => mocks.activeAccountID,
    addAccount: mocks.addAccount,
    switchAccount: mocks.switchAccount,
  }),
}))

vi.mock("@/hooks/useMCPKeys", () => ({
  useDeviceCodeContext: (code: () => string) => {
    const answers = () => !mocks.context.needsCode || code().length === 9
    return {
      get data() {
        return answers() ? mocks.context.data : undefined
      },
      get isSuccess() {
        return answers() && mocks.context.isSuccess
      },
      get isError() {
        return mocks.context.isError
      },
      get isLoading() {
        return mocks.context.isLoading
      },
      refetch: mocks.context.refetch,
    }
  },
  useVerifyDeviceCode: () => ({ mutate: mocks.verify }),
  useChatAppChoices: () => mocks.chatChoices,
}))

vi.mock("@/hooks/useInferenceEndpoints", () => ({
  useInferenceEndpoints: () => mocks.endpoints,
  useCreateInferenceEndpoint: () => ({
    mutate: mocks.createEndpoint,
    isPending: false,
  }),
}))

vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Hero",
}))

const endpoint = (over: Record<string, unknown>) => ({
  id: "e1",
  slug: "alpha",
  name: "Alpha",
  model: "openai/gpt-5.6-luna",
  spendLimitTokens: null,
  spentTokens: 0,
  status: "active",
  ...over,
})

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <DeviceAuth />
    </QueryClientProvider>
  ))
}

/** What the backend stored for the code, once it has answered. */
function stored(over: Record<string, unknown>) {
  mocks.context.data = {
    user_code: "ABCD-1234",
    status: "pending",
    intent: "claude",
    client: "heyditto-cli",
    client_version: "",
    hostname: "",
    expires_in: 540,
    wants_endpoint: true,
    ...over,
  }
  mocks.context.isSuccess = true
}

const accountLink = {
  intent: "mcp_link",
  client: "ditto-mcp",
  hostname: "the Ditto MCP connection of @mallory",
  wants_endpoint: false,
}

describe("formatUserCode", () => {
  it("uppercases, strips punctuation and inserts the dash", () => {
    expect(formatUserCode("abcd1234")).toBe("ABCD-1234")
    expect(formatUserCode("ab cd-12")).toBe("ABCD-12")
    expect(formatUserCode("abc")).toBe("ABC")
  })
})

describe("DeviceAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.searchParams = {}
    mocks.context.data = undefined
    mocks.context.isSuccess = false
    mocks.context.isError = false
    mocks.context.isLoading = false
    mocks.context.needsCode = false
    mocks.endpoints.data = {
      baseUrl: "https://api.test/v1",
      endpoints: [
        endpoint({}),
        endpoint({ id: "e2", slug: "beta", name: "Beta" }),
      ],
      limit: -1,
      used: 2,
    }
    mocks.endpoints.isLoading = false
    mocks.endpoints.isError = false
    mocks.createEndpoint.mockResolvedValue(endpoint({ id: "new-endpoint" }))
    mocks.verify.mockResolvedValue({ success: true, message: "ok" })
    mocks.addAccount.mockResolvedValue(undefined)
    mocks.switchAccount.mockResolvedValue(undefined)
  })

  afterEach(() => cleanup())

  it("stays a plain authorize page for the login intent", () => {
    mocks.searchParams = { code: "ABCD-1234" }
    renderPage()
    expect(
      screen.getByRole("heading", { name: "Sign in the Ditto CLI" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Authorize" })
    ).toBeInTheDocument()
  })

  it("tells the approver a keys sign-in can manage their provider keys", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "keys" }
    renderPage()
    expect(
      screen.getByRole("heading", {
        name: "Sign in with access to your provider keys",
      })
    ).toBeInTheDocument()
    expect(screen.getByTestId("device-key-access")).toHaveTextContent(
      "It can't read them back."
    )
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Authorize" })
    ).toBeInTheDocument()
  })

  it("does not mention key access on a plain login", () => {
    mocks.searchParams = { code: "ABCD-1234" }
    renderPage()
    expect(screen.queryByTestId("device-key-access")).not.toBeInTheDocument()
  })

  it("renders the harness and host from query params, then prefers the stored context", async () => {
    mocks.searchParams = {
      code: "ABCD-1234",
      intent: "claude",
      host: "peyton-mac-mini",
    }
    renderPage()
    expect(
      screen.getByRole("heading", { name: "Connect Claude Code" })
    ).toBeInTheDocument()
    expect(screen.getByText(/peyton-mac-mini/)).toBeInTheDocument()
    expect(screen.getByRole("radiogroup")).toBeInTheDocument()
    expect(screen.getByDisplayValue("ABCD-1234")).toBeInTheDocument()

    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "pending",
      intent: "codex",
      client: "heyditto-cli",
      client_version: "2.1.0",
      hostname: "build-box",
      expires_in: 300,
      wants_endpoint: true,
    }
    mocks.context.isSuccess = true
    cleanup()
    renderPage()
    expect(
      screen.getByRole("heading", { name: "Connect Codex" })
    ).toBeInTheDocument()
    expect(screen.getByText(/build-box/)).toBeInTheDocument()
    expect(screen.getByText(/expires in/)).toHaveTextContent("5 min")
  })

  it("preselects the first active endpoint and verifies with endpoint_id + set_default", async () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    stored({})
    renderPage()
    const alpha = screen.getByRole("radio", { name: /alpha/ })
    expect(alpha).toHaveAttribute("aria-checked", "true")

    fireEvent.click(screen.getByRole("radio", { name: /beta/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Connect" }))
    flush()

    await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1))
    expect(mocks.verify.mock.calls[0][0]).toEqual({
      userCode: "ABCD-1234",
      confirmedIntent: "claude",
      endpointId: "e2",
      setDefault: true,
    })
    await screen.findByRole("heading", { name: "Connected" })
    expect(screen.getByText(/Claude Code is launching/)).toBeInTheDocument()
  })

  it("passes set_default=false when the toggle is off", async () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    stored({})
    renderPage()
    const toggleInput = screen
      .getAllByLabelText("Use as the CLI default")
      .find((el) => el.tagName === "INPUT")
    expect(toggleInput).toBeTruthy()
    fireEvent.click(toggleInput!)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Connect" }))
    flush()
    await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1))
    expect(mocks.verify.mock.calls[0][0].setDefault).toBe(false)
  })

  it("skips pending endpoints, labels them, and offers one-click creation when empty", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    mocks.endpoints.data = {
      baseUrl: "https://api.test/v1",
      endpoints: [
        endpoint({
          status: "pending_plan",
          activation: { requiredTierName: "Hero" },
        }),
        endpoint({ id: "e2", slug: "beta", name: "Beta" }),
      ],
      limit: -1,
      used: 2,
    }
    renderPage()
    const alpha = screen.getByRole("radio", { name: /alpha/ })
    expect(alpha).toBeDisabled()
    expect(screen.getByText("Waiting for Hero")).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: /beta/ })).toHaveAttribute(
      "aria-checked",
      "true"
    )

    cleanup()
    mocks.endpoints.data = {
      baseUrl: "https://api.test/v1",
      endpoints: [],
      limit: 1,
      used: 0,
    }
    renderPage()
    expect(screen.getByText(/No endpoints yet/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "New endpoint" }))
    flush()
    expect(mocks.createEndpoint).toHaveBeenCalledTimes(1)
    expect(mocks.createEndpoint.mock.calls[0][0]).toEqual({})
  })

  it("offers the plans only when the endpoint slots are used", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    renderPage()
    expect(screen.queryByRole("button", { name: "View plans" })).toBeNull()

    cleanup()
    mocks.endpoints.data = {
      baseUrl: "https://api.test/v1",
      endpoints: [endpoint({})],
      limit: 1,
      used: 1,
    }
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: "View plans" }))
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/settings/usage")
  })

  it("locks the endpoint the CLI command named and verifies with it", async () => {
    mocks.searchParams = {
      code: "ABCD-1234",
      intent: "claude",
      endpoint: "beta",
    }
    stored({})
    renderPage()
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "New endpoint" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/Confirm the code from your terminal to run/)
    ).toHaveTextContent("Claude Code on beta.")
    const locked = screen.getByTestId("locked-endpoint")
    expect(locked).toHaveTextContent("beta")
    expect(locked).not.toHaveTextContent("alpha")
    expect(
      screen.getByText("Set by the command in your terminal.")
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Connect" }))
    flush()
    await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1))
    expect(mocks.verify.mock.calls[0][0]).toEqual({
      userCode: "ABCD-1234",
      confirmedIntent: "claude",
      endpointId: "e2",
      setDefault: true,
    })
  })

  it("refuses a named endpoint the account does not have or cannot use", () => {
    mocks.searchParams = {
      code: "ABCD-1234",
      intent: "claude",
      endpoint: "ditto-dev",
    }
    renderPage()
    expect(screen.getByText(/no endpoint named/)).toHaveTextContent("ditto-dev")
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled()

    cleanup()
    mocks.searchParams = {
      code: "ABCD-1234",
      intent: "claude",
      endpoint: "alpha",
    }
    mocks.endpoints.data = {
      baseUrl: "https://api.test/v1",
      endpoints: [
        endpoint({
          status: "pending_plan",
          activation: { requiredTierName: "Hero" },
        }),
        endpoint({ id: "e2", slug: "beta", name: "Beta" }),
      ],
      limit: -1,
      used: 2,
    }
    renderPage()
    expect(screen.getByTestId("locked-endpoint")).toHaveTextContent(
      "Waiting for Hero"
    )
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled()
  })

  it("blocks a code the backend says is no longer pending", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "expired",
      intent: "claude",
      client: "heyditto-cli",
      client_version: "",
      hostname: "",
      expires_in: 0,
      wants_endpoint: true,
    }
    mocks.context.isSuccess = true
    renderPage()
    expect(screen.getByText(/already used or has expired/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled()
  })

  it("links an account to an MCP connection without the CLI or endpoint steps", async () => {
    mocks.searchParams = {
      code: "ABCD-1234",
      intent: "mcp_link",
      client: "ditto-mcp",
    }
    renderPage()
    // First frame, from query params only: no endpoint step, no CLI copy.
    expect(
      screen.getByRole("heading", { name: "Link a Ditto account" })
    ).toBeInTheDocument()
    expect(screen.getByText(/your Ditto MCP connection/)).toBeInTheDocument()
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(screen.queryByText(/terminal/)).not.toBeInTheDocument()

    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "pending",
      intent: "mcp_link",
      client: "ditto-mcp",
      client_version: "",
      hostname: "the Ditto MCP connection of @alice",
      expires_in: 540,
      wants_endpoint: false,
    }
    mocks.context.isSuccess = true
    cleanup()
    renderPage()
    expect(
      screen.getByText(/to the Ditto MCP connection of @alice/)
    ).toBeInTheDocument()
    expect(screen.getByText("Account to link")).toBeInTheDocument()
    expect(
      screen.getByText(/other than the one the connection/)
    ).toBeInTheDocument()
    // Chats are not part of a link until picked; disclosed only to accounts
    // that may use them.
    expect(screen.queryByTestId("device-link-chat-disclosure")).toBeNull()
    expect(
      screen.getByTestId("device-account-link-warning")
    ).toBeInTheDocument()

    // P2-7: intent=mcp_link must NEVER prefill the device code from ?code=...
    const codeInput = screen.getByLabelText(
      "Device verification code"
    ) as HTMLInputElement
    expect(codeInput.value).toBe("")
    expect(screen.getByRole("button", { name: "Link account" })).toBeDisabled()

    fireEvent.input(codeInput, { target: { value: "ABCD-1234" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Link account" }))
    flush()
    await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1))
    expect(mocks.verify.mock.calls[0][0]).toEqual({
      userCode: "ABCD-1234",
      confirmedIntent: "mcp_link",
    })
    await screen.findByRole("heading", { name: "Account linked" })
    expect(screen.getByText(/next Ditto tool call/)).toBeInTheDocument()
    expect(screen.queryByText(/terminal/)).not.toBeInTheDocument()
  })

  it("shows a prominent phishing warning when client is unverified or from another network", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "login" }
    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "pending",
      intent: "login",
      client: "Ditto CLI",
      client_version: "",
      hostname: "suspicious-host",
      expires_in: 540,
      wants_endpoint: false,
      client_unverified: true,
      network_mismatch: true,
    }
    mocks.context.isSuccess = true
    renderPage()
    expect(
      screen.getByTestId("device-unverified-client-warning")
    ).toHaveTextContent(/different network/)
  })

  it("points an expired account link back at the agent", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "mcp_link" }
    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "expired",
      intent: "mcp_link",
      client: "ditto-mcp",
      client_version: "",
      hostname: "the Ditto MCP connection of @alice",
      expires_in: 0,
      wants_endpoint: false,
    }
    mocks.context.isSuccess = true
    renderPage()
    expect(screen.getByText(/call link_account again/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Link account" })).toBeDisabled()
  })

  it("requires the owner's connection details before approving inbox recovery", async () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "mcp_inbox_recovery" }
    renderPage()
    expect(
      screen.getByRole("heading", { name: "Reconnect an inbox" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Reconnect inbox" })
    ).toBeDisabled()
    cleanup()

    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "pending",
      intent: "mcp_inbox_recovery",
      client: "ditto-mcp-inbox",
      client_version: "",
      hostname: "",
      expires_in: 540,
      wants_endpoint: false,
      previous_inbox: { name: "Grok Bot", address: "oauth_old" },
      current_inbox: { name: "Grok", address: "oauth_new" },
    }
    mocks.context.isSuccess = true
    renderPage()
    const details = screen.getByTestId("inbox-recovery-details")
    expect(details).toHaveTextContent("Grok Bot")
    expect(details).toHaveTextContent("oauth_old")
    expect(details).toHaveTextContent("oauth_new")
    expect(details).toHaveTextContent("previous connection will lose access")
    fireEvent.click(screen.getByRole("button", { name: "Reconnect inbox" }))
    flush()
    await waitFor(() =>
      expect(mocks.verify).toHaveBeenCalledWith({
        userCode: "ABCD-1234",
        confirmedIntent: "mcp_inbox_recovery",
        inboxRecovery: {
          previousAddress: "oauth_old",
          currentAddress: "oauth_new",
        },
      })
    )
    await screen.findByRole("heading", { name: "Inbox reconnected" })
  })

  it("shows that inbox recovery details are loading", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "mcp_inbox_recovery" }
    mocks.context.isLoading = true
    renderPage()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading inbox details"
    )
    expect(
      screen.getByRole("button", { name: "Reconnect inbox" })
    ).toBeDisabled()
  })

  it("explains when inbox recovery details cannot be loaded", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "mcp_inbox_recovery" }
    mocks.context.isError = true
    renderPage()
    expect(screen.getByRole("alert")).toHaveTextContent("right Ditto account")
    expect(
      screen.getByRole("button", { name: "Reconnect inbox" })
    ).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.context.refetch).toHaveBeenCalledOnce()
  })

  it("explains incomplete inbox recovery details", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "mcp_inbox_recovery" }
    mocks.context.data = {
      user_code: "ABCD-1234",
      status: "pending",
      intent: "mcp_inbox_recovery",
      wants_endpoint: false,
    }
    mocks.context.isSuccess = true
    renderPage()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ask your agent to restart"
    )
    expect(
      screen.getByRole("button", { name: "Reconnect inbox" })
    ).toBeDisabled()
  })

  it("shows which account the CLI connects as", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    renderPage()
    expect(screen.getByText("Connecting as")).toBeInTheDocument()
    expect(screen.getByText("Peyton")).toBeInTheDocument()
    expect(screen.getByText("peyton@heyditto.ai")).toBeInTheDocument()
    expect(screen.queryByText("Alt Account")).not.toBeInTheDocument()
  })

  it("switches to another signed-in account from the chooser", async () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Switch account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Use Alt Account" }))
    flush()
    await waitFor(() => expect(mocks.switchAccount).toHaveBeenCalledWith("alt"))
  })

  it("adds an account and returns to this device page after sign-in", async () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "claude" }
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Switch account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))
    flush()
    await waitFor(() => expect(mocks.addAccount).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1))
    expect(mocks.navigate.mock.calls[0][0]).toBe(
      `/login?redirect=${encodeURIComponent("/device?code=ABCD-1234&intent=claude")}`
    )
  })

  it.each([
    ["no intent", {}],
    ["a CLI intent", { intent: "login", host: "MyTrustedMac" }],
    ["a harness intent", { intent: "claude", host: "MyTrustedMac" }],
    ["its own intent in capitals", { intent: "MCP_LINK" }],
  ])(
    "makes the person type an account link's code when the link claims %s",
    async (_claim, claimed) => {
      mocks.searchParams = { code: "ABCD-1234", ...claimed }
      stored({ ...accountLink, client_unverified: true })
      mocks.context.needsCode = true
      renderPage()
      flush()

      const input = screen.getByLabelText<HTMLInputElement>(
        "Device verification code"
      )
      expect(input.value).toBe("")
      const link = screen.getByRole("button", { name: "Link account" })
      expect(link).toBeDisabled()

      // With its code cleared the page has no stored context, and must not
      // fall back to what the link says.
      expect(
        screen.getByRole("heading", { name: "Link a Ditto account" })
      ).toBeInTheDocument()
      expect(screen.getByText(/connection of @mallory/)).toBeInTheDocument()
      expect(screen.queryByText(/MyTrustedMac/)).not.toBeInTheDocument()
      expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument()
      expect(
        screen.getByTestId("device-account-link-warning")
      ).toBeInTheDocument()
      expect(
        screen.getByTestId("device-unverified-client-warning")
      ).toBeInTheDocument()

      // Still there while typing, but gone for another code.
      fireEvent.input(input, { target: { value: "ABCD" } })
      flush()
      expect(
        screen.getByTestId("device-account-link-warning")
      ).toBeInTheDocument()
      mocks.context.isSuccess = false
      fireEvent.input(input, { target: { value: "ZZZZ-9999" } })
      flush()
      expect(screen.queryByText(/@mallory/)).not.toBeInTheDocument()

      mocks.context.isSuccess = true
      fireEvent.input(input, { target: { value: "ABCD-1234" } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Link account" }))
      flush()
      await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(1))
      expect(mocks.verify.mock.calls[0][0]).toEqual({
        userCode: "ABCD-1234",
        confirmedIntent: "mcp_link",
      })
    }
  )

  it("does not take an edit of a linked code for typing it", () => {
    mocks.searchParams = { code: "ABCD-123" }
    renderPage()
    flush()
    const input = () =>
      screen.getByLabelText<HTMLInputElement>("Device verification code")
    expect(input().value).toBe("")
    cleanup()

    mocks.searchParams = { code: "ABCD-1239", intent: "login" }
    mocks.context.needsCode = true
    mocks.context.isLoading = true
    renderPage()
    flush()
    for (const value of ["ABCD1239", "ABCD-123"]) {
      fireEvent.input(input(), { target: { value } })
      flush()
    }
    stored(accountLink)
    fireEvent.input(input(), { target: { value: "ABCD-1234" } })
    flush()
    expect(input().value).toBe("")
    expect(screen.getByRole("button", { name: "Link account" })).toBeDisabled()
  })

  it("does not let an account link's query name the connection", () => {
    mocks.searchParams = { intent: "mcp_link", host: "your own Mac" }
    renderPage()
    expect(screen.queryByText(/your own Mac/)).not.toBeInTheDocument()
  })

  it.each(["loading", "failed", "another code"])(
    "approves nothing while the code's context is %s",
    (state) => {
      mocks.searchParams = { code: "ABCD-1234", intent: "login" }
      if (state === "another code")
        stored({
          intent: "login",
          wants_endpoint: false,
          user_code: "ZZZZ-9999",
        })
      mocks.context.isLoading = state === "loading"
      mocks.context.isError = state === "failed"
      renderPage()
      flush()
      const authorize = screen.getByRole("button", { name: "Authorize" })
      expect(authorize).toBeDisabled()
      fireEvent.submit(authorize.closest("form")!)
      flush()
      expect(mocks.verify).not.toHaveBeenCalled()
    }
  )

  it("offers to check a code again when its lookup failed", () => {
    mocks.searchParams = { code: "ABCD-1234" }
    mocks.context.isError = true
    renderPage()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The code may have expired"
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.context.refetch).toHaveBeenCalledOnce()
  })
})

describe("account link chat disclosure (DITTO-2804)", () => {
  it("says chats are not included when the account may use them", () => {
    mocks.searchParams = { code: "ABCD-1234", intent: "mcp_link" }
    mocks.chatChoices = {
      data: { enabled: true, connections: [] },
      isSuccess: true,
    }
    try {
      renderPage()
      expect(
        screen.getByTestId("device-link-chat-disclosure")
      ).toHaveTextContent(/not included/)
    } finally {
      mocks.chatChoices = {
        data: { enabled: false, connections: [] },
        isSuccess: true,
      }
    }
  })
})
