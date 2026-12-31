import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AgentEmailSection } from "@/components/agents/AgentEmailSection"
import { requestSettings } from "@/hooks/useHomeScreen"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/toast"

type EmailState = {
  available: boolean
  needsUsername: boolean
  planKey: string
  used: number
  limit: number
  email: {
    id: string
    agentId: string
    subdomain: string
    localPart: string
    domain: string
    address: string
    displayName: string
    senderPolicy: string
    allowlist: string[]
    autoReplyEnabled: boolean
    status: string
    pauseReason: string
    dailySendLimit: number
    bounceCount: number
    complaintCount: number
    createdAt: string
    updatedAt: string
  } | null
}

let state: EmailState
const requests: { url: string; method: string; body: unknown }[] = []

function respond(url: string, init: RequestInit = {}) {
  const method = init.method ?? "GET"
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  requests.push({ url, method, body })

  if (method === "POST" && !url.endsWith("/send")) {
    const localPart = String(body.localPart || "research")
    state.email = {
      id: "em-1",
      agentId: "main",
      subdomain: "peyton",
      localPart,
      domain: "agents.heyditto.ai",
      address: `${localPart}@peyton.agents.heyditto.ai`,
      displayName: "Main Ditto",
      senderPolicy: body.senderPolicy ?? "owner_only",
      allowlist: body.allowlist ?? [],
      autoReplyEnabled: !!body.autoReplyEnabled,
      status: "active",
      pauseReason: "",
      dailySendLimit: 50,
      bounceCount: 0,
      complaintCount: 0,
      createdAt: "2026-11-25T08:00:00Z",
      updatedAt: "2026-11-25T08:00:00Z",
    }
    state.used = 1
    return Promise.resolve(
      new Response(
        JSON.stringify({
          email: state.email,
          quota: {
            used: state.used,
            limit: state.limit,
            planKey: state.planKey,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      )
    )
  }

  if (method === "PATCH") {
    if (state.email && body && typeof body === "object") {
      if (body.status) state.email.status = body.status
      if (body.senderPolicy) state.email.senderPolicy = body.senderPolicy
      if (body.allowlist) state.email.allowlist = body.allowlist
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          email: state.email,
          quota: {
            used: state.used,
            limit: state.limit,
            planKey: state.planKey,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
  }

  if (method === "DELETE") {
    state.email = null
    state.used = 0
    return Promise.resolve(
      new Response(
        JSON.stringify({
          deleted: true,
          quota: { used: 0, limit: state.limit, planKey: "solo" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
  }

  return Promise.resolve(
    new Response(
      JSON.stringify({
        available: state.available,
        domain: "agents.heyditto.ai",
        handleSubdomain: state.needsUsername ? "" : "peyton",
        subdomainBound: false,
        needsUsername: state.needsUsername,
        suggestedLocalPart: "research",
        quota: {
          used: state.used,
          limit: state.limit,
          planKey: state.planKey,
        },
        email: state.email,
        recentMessages: [],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  )
}

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (url: string, init?: RequestInit) =>
    respond(url, init),
  fetchWithDittoHeadersForUser: (
    _user: unknown,
    url: string,
    init?: RequestInit
  ) => respond(url, init),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1", email: "owner@example.com" }),
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestSettings: vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(async () => true),
}))

function renderSection(leave?: (open: () => void) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <form aria-label="Edit agent">
        <AgentEmailSection agentId="main" leave={leave} />
      </form>
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  requests.length = 0
  state = {
    available: true,
    needsUsername: false,
    planKey: "solo",
    used: 0,
    limit: 1,
    email: null,
  }
})
afterEach(() => vi.clearAllMocks())

describe("AgentEmailSection", () => {
  it("does not let mailbox or test email fields submit or invalidate Edit agent", async () => {
    renderSection()
    const editor = screen.getByRole("form", {
      name: "Edit agent",
    }) as HTMLFormElement
    const mailbox = await screen.findByLabelText("Mailbox name")
    expect.soft(mailbox).toHaveProperty("form", null)
    fireEvent.click(screen.getByTestId("agent-email-create-btn"))
    fireEvent.click(
      await screen.findByRole("button", { name: "Send test email" })
    )
    const recipient = (await screen.findByLabelText(
      "Recipient"
    )) as HTMLInputElement
    fireEvent.input(recipient, { target: { value: "unfinished@" } })
    flush()
    expect(recipient.validity.typeMismatch).toBe(true)
    expect.soft(editor.checkValidity()).toBe(true)
    expect.soft(recipient.form).toBeNull()
    expect(screen.getByLabelText("Subject")).toHaveProperty("form", null)
    expect(requests.some(({ url }) => url.endsWith("/send"))).toBe(false)
  })

  it("renders nothing when agent_email feature flag is unavailable", async () => {
    state.available = false
    renderSection()
    await waitFor(() => expect(requests.length).toBeGreaterThan(0))
    expect(screen.queryByTestId("agent-email-section")).toBeNull()
  })

  it("shows Plus quota and creates a handle-subdomained email address", async () => {
    renderSection()
    await waitFor(() =>
      expect(screen.getByTestId("agent-email-preview").textContent).toBe(
        "research@peyton.agents.heyditto.ai"
      )
    )
    expect(screen.getByTestId("agent-email-quota").textContent).toContain(
      "0 of 1 used"
    )

    fireEvent.click(screen.getByTestId("agent-email-create-btn"))

    await waitFor(() =>
      expect(screen.getByTestId("agent-email-address").textContent).toBe(
        "research@peyton.agents.heyditto.ai"
      )
    )
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Created research@peyton.agents.heyditto.ai"
    )

    // Notifications wait until Edit agent has closed (DITTO-5049).
    const copy = screen.getByTestId("agent-email-copy-btn")
    fireEvent.click(copy)
    await waitFor(() => expect(copy).toHaveTextContent("Copied"))
    vi.mocked(copyTextToClipboard).mockResolvedValueOnce(false)
    fireEvent.click(copy)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't copy email address"
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("disables creation when the plan limit is reached and avoids upgrade-to-Pro copy on Pro", async () => {
    state.planKey = "pro"
    state.used = 10
    state.limit = 10
    renderSection()
    await waitFor(() =>
      expect(
        (screen.getByTestId("agent-email-create-btn") as HTMLButtonElement)
          .disabled
      ).toBe(true)
    )
    expect(
      screen.getByTestId("agent-email-limit-banner").textContent
    ).not.toContain("Upgrade to Pro")
    expect(screen.queryByRole("button", { name: "View plans" })).toBeNull()
  })

  it.each([
    { planKey: "free", used: 0, limit: 0 },
    { planKey: "solo", used: 1, limit: 1 },
  ])(
    "offers the plans on $planKey only after the editor has closed",
    async (quota) => {
      Object.assign(state, quota)
      let open: (() => void) | undefined
      renderSection((next) => {
        open = next
      })
      fireEvent.click(await screen.findByRole("button", { name: "View plans" }))
      expect(requestSettings).not.toHaveBeenCalled()
      open!()
      expect(requestSettings).toHaveBeenCalledExactlyOnceWith("usage")
    }
  )

  it("supports allowlist entry during creation and sends status-only PATCH on pause", async () => {
    renderSection()
    await waitFor(() =>
      expect(screen.getByTestId("agent-email-preview").textContent).toBe(
        "research@peyton.agents.heyditto.ai"
      )
    )

    fireEvent.change(screen.getByLabelText("Who can email this agent"), {
      target: { value: "allowlist" },
    })
    flush()
    const allowlistInput = (await waitFor(() =>
      screen.getByLabelText("Approved addresses or @domains (one per line)")
    )) as HTMLTextAreaElement
    allowlistInput.value = "teammate@example.com"
    fireEvent.input(allowlistInput)
    flush()
    fireEvent.click(screen.getByTestId("agent-email-create-btn"))
    flush()

    await waitFor(() =>
      expect(screen.getByTestId("agent-email-address").textContent).toBe(
        "research@peyton.agents.heyditto.ai"
      )
    )
    const createReq = requests.find((r) => r.method === "POST")
    expect(createReq?.body).toMatchObject({
      senderPolicy: "allowlist",
      allowlist: ["teammate@example.com"],
    })

    // Change policy unsaved to "anyone", then click Pause — PATCH must send ONLY { status: "paused" }.
    fireEvent.change(screen.getByLabelText("Who can email this agent"), {
      target: { value: "anyone" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Pause" }))
    flush()

    await waitFor(() =>
      expect(requests.some((r) => r.method === "PATCH")).toBe(true)
    )
    const patchReq = requests.find((r) => r.method === "PATCH")
    expect(patchReq?.body).toEqual({ status: "paused" })
  })

  it("seeds existing email policy, allowlist, and auto-reply into the edit form", async () => {
    state.email = {
      id: "em-existing",
      agentId: "main",
      subdomain: "peyton",
      localPart: "chief",
      domain: "agents.heyditto.ai",
      address: "chief@peyton.agents.heyditto.ai",
      displayName: "Main Ditto",
      senderPolicy: "allowlist",
      allowlist: ["alice@example.com", "@example.com"],
      autoReplyEnabled: true,
      status: "active",
      pauseReason: "",
      dailySendLimit: 50,
      bounceCount: 0,
      complaintCount: 0,
      createdAt: "2026-11-25T08:00:00Z",
      updatedAt: "2026-11-25T08:00:00Z",
    }
    state.used = 1
    renderSection()

    await waitFor(() =>
      expect(screen.getByTestId("agent-email-address").textContent).toBe(
        "chief@peyton.agents.heyditto.ai"
      )
    )
    expect(
      (screen.getByLabelText("Who can email this agent") as HTMLSelectElement)
        .value
    ).toBe("allowlist")
    const allowlistField = (await waitFor(() =>
      screen.getByLabelText("Approved addresses or @domains (one per line)")
    )) as HTMLTextAreaElement
    expect(allowlistField.value).toBe("alice@example.com\n@example.com")
  })
})
