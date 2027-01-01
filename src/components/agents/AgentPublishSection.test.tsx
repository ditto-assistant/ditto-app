import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AgentPublishSection } from "@/components/agents/AgentPublishSection"
import { requestSettings } from "@/hooks/useHomeScreen"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"

const price = (credits: number) => ({
  fee_credits: credits,
  fee_usd: `$${credits / 1e9}`,
  fee_label: credits ? `${credits} credits` : "Free",
})

type Stored = {
  public: boolean
  public_name: string
  public_description: string
  shared_note: string
  public_fee_credits: number
}

const requests: { url: string; method: string; body: unknown }[] = []
let available = true
let needsUsername = false
let stored: Stored
let refuse: { status: number; body: Record<string, unknown> } | undefined

function view() {
  return {
    available,
    ...(available
      ? {
          settings: {
            public: stored.public,
            public_name: stored.public_name,
            public_description: stored.public_description,
            shared_note: stored.shared_note,
            public_fee: price(stored.public_fee_credits),
            friend_fee: price(0),
            talk_url: "https://app.heyditto.ai/talk/@peyton/agent_main",
            share_url: "https://share.heyditto.ai/@peyton",
          },
        }
      : {}),
    max_fee_credits: 100_000_000_000,
    needs_username: needsUsername,
  }
}

function respond(url: string, init: RequestInit = {}) {
  const method = init.method ?? "GET"
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  requests.push({ url, method, body })
  if (method === "PUT" && refuse) {
    const { status, body: errBody } = refuse
    return Promise.resolve(
      new Response(JSON.stringify({ status, message: "detail", ...errBody }), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    )
  }
  if (method === "PUT") {
    stored = { ...stored, ...body }
    if (!stored.public) {
      stored.public_name = stored.public_description = stored.shared_note = ""
    }
  }
  return Promise.resolve(
    new Response(JSON.stringify(view()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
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
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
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

function renderSection(
  props: Partial<Parameters<typeof AgentPublishSection>[0]> = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <form aria-label="Edit agent">
        <AgentPublishSection agentId="main" {...props} />
      </form>
    </QueryClientProvider>
  ))
  return { ...view, client }
}

beforeEach(() => {
  requests.length = 0
  available = true
  needsUsername = false
  refuse = undefined
  stored = {
    public: false,
    public_name: "Travel agent",
    public_description: "Plans trips.",
    shared_note: "",
    public_fee_credits: 1_000_000,
  }
})
afterEach(() => vi.clearAllMocks())

describe("AgentPublishSection", () => {
  it("keeps publishing fields outside the editor's submission and validation", async () => {
    renderSection()
    const section = await screen.findByTestId("agent-publish-section")
    const fields = section.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input, textarea")
    expect(fields).toHaveLength(4)
    for (const field of fields) expect(field.form).toBeNull()
  })

  it("renders nothing when publishing isn't available", async () => {
    available = false
    renderSection()
    await waitFor(() => expect(requests).toHaveLength(1))
    flush()
    expect(screen.queryByTestId("agent-publish-section")).toBeNull()
    expect(requests[0]).toMatchObject({
      url: expect.stringContaining("/api/v5/chat-agents/main/publish"),
      method: "GET",
    })
  })

  it("shows the fee in dollars as it is typed, and hides links while private", async () => {
    renderSection()
    const fee = (await screen.findByLabelText(
      "Fee per message (credits)"
    )) as HTMLInputElement
    expect(fee.value).toBe("1000000")
    expect(screen.getByTestId("agent-publish-fee-preview")).toHaveTextContent(
      "≈ $0.001 per message"
    )
    fireEvent.input(fee, { target: { value: "1,000" } })
    flush()
    expect(screen.getByTestId("agent-publish-fee-preview")).toHaveTextContent(
      "≈ $0.000001 per message"
    )
    fireEvent.input(fee, { target: { value: "0" } })
    flush()
    expect(screen.getByTestId("agent-publish-fee-preview")).toHaveTextContent(
      /^Free/
    )
    fireEvent.input(fee, { target: { value: "1.5" } })
    flush()
    expect(screen.getByTestId("agent-publish-fee-preview")).toHaveTextContent(
      "Enter a whole number of credits."
    )
    expect(screen.queryByText("Talk link")).toBeNull()
  })

  it("selects the preset that matches the current fee", async () => {
    stored.public_fee_credits = 0
    renderSection()
    const fee = await screen.findByLabelText("Fee per message (credits)")
    const selected = () =>
      ["$0.00", "$0.01", "$0.10", "$1.00"].filter(
        (name) =>
          screen.getByRole("button", { name }).getAttribute("aria-pressed") ===
          "true"
      )
    expect(selected()).toEqual(["$0.00"])

    fireEvent.click(screen.getByRole("button", { name: "$0.01" }))
    flush()
    expect(fee).toHaveValue("10000000")
    expect(selected()).toEqual(["$0.01"])

    // The typed amount moves the selection, and other amounts clear it.
    fireEvent.input(fee, { target: { value: "100,000,000" } })
    flush()
    expect(selected()).toEqual(["$0.10"])
    for (const value of ["2000000", "1.5", ""]) {
      fireEvent.input(fee, { target: { value } })
      flush()
      expect(selected()).toEqual([])
    }
    expect(requests.every((r) => r.method === "GET")).toBe(true)
  })

  it("saves a partial update and shows both links once public", async () => {
    renderSection()
    await screen.findByTestId("agent-publish-section")
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publish agent",
      })
    )
    await waitFor(() => expect(requests.at(-1)?.method).toBe("PUT"))
    expect(requests.at(-1)?.body).toEqual({
      public: true,
      public_name: "Travel agent",
      public_description: "Plans trips.",
      shared_note: "",
      public_fee_credits: 1_000_000,
    })
    expect(await screen.findByText("Talk link")).toBeInTheDocument()
    expect(
      screen.getByText("https://app.heyditto.ai/talk/@peyton/agent_main")
    ).toBeInTheDocument()
    expect(
      screen.getByText("https://share.heyditto.ai/@peyton")
    ).toBeInTheDocument()

    fireEvent.input(screen.getByLabelText("What this agent may share"), {
      target: { value: "  Public plans only. " },
    })
    fireEvent.input(screen.getByLabelText("Fee per message (credits)"), {
      target: { value: "2,000,000" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save publish settings" })
    )
    await waitFor(() =>
      expect(requests.at(-1)?.body).toEqual({
        public_name: "Travel agent",
        public_description: "Plans trips.",
        shared_note: "Public plans only.",
        public_fee_credits: 2_000_000,
      })
    )
    // In the window: notifications wait until it has closed (DITTO-5049).
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Publish settings saved"
    )
    const copyLink = screen.getByRole("button", { name: "Copy talk link" })
    fireEvent.click(copyLink)
    await waitFor(() => expect(copyLink).toHaveTextContent("Copied"))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("publishes the profile and selected fee together, then unpublishes even with invalid edits", async () => {
    renderSection()
    const name = await screen.findByLabelText("Public name")
    fireEvent.input(name, { target: { value: "Trip planner" } })
    fireEvent.input(screen.getByLabelText("What this agent may share"), {
      target: { value: " Use my itinerary checklist. " },
    })
    fireEvent.input(screen.getByLabelText("Fee per message (credits)"), {
      target: { value: "1.5" },
    })
    flush()
    expect(screen.getByRole("button", { name: "Publish agent" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "$0.10" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publish agent",
      })
    )
    await waitFor(() =>
      expect(requests.at(-1)?.body).toEqual({
        public: true,
        public_name: "Trip planner",
        public_description: "Plans trips.",
        shared_note: "Use my itinerary checklist.",
        public_fee_credits: 100_000_000,
      })
    )
    expect(requests.filter((r) => r.method === "PUT")).toHaveLength(1)
    expect(await screen.findByText("Talk link")).toBeInTheDocument()
    expect(screen.getByLabelText("Public name")).toHaveValue("Trip planner")
    fireEvent.input(screen.getByLabelText("Fee per message (credits)"), {
      target: { value: "1.5" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Unpublish" }))
    await waitFor(() => expect(screen.queryByText("Talk link")).toBeNull())
    expect(requests.at(-1)?.body).toEqual({ public: false })
    expect(await screen.findByRole("status")).toHaveTextContent(
      "This agent is private again"
    )
  })

  it("marks the field a peer_publish_invalid points at", async () => {
    renderSection()
    const name = await screen.findByLabelText("Public name")
    refuse = {
      status: 400,
      body: {
        code: "peer_publish_invalid",
        action: "fix_input",
        field: "public_name",
      },
    }
    fireEvent.input(name, { target: { value: "x".repeat(10) } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Publish agent" }))
    expect(
      await screen.findByText("Check this name and try again.")
    ).toBeInTheDocument()
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(notifyError).not.toHaveBeenCalled()
  })

  it("says why when publishing is refused as unavailable", async () => {
    renderSection()
    await screen.findByTestId("agent-publish-section")
    refuse = { status: 403, body: { code: "peer_publish_unavailable" } }
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publish agent",
      })
    )
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Publishing agents isn't available on your account right now."
      )
    )
    expect(notifyError).not.toHaveBeenCalled()
  })

  it("asks for a handle on peer_publish_needs_username", async () => {
    renderSection()
    await screen.findByTestId("agent-publish-section")
    refuse = { status: 409, body: { code: "peer_publish_needs_username" } }
    fireEvent.click(
      screen.getByRole("button", {
        name: "Publish agent",
      })
    )
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Claim a Ditto handle before you publish an agent."
    )
    expect(screen.getByRole("button", { name: "Publish agent" })).toBeDisabled()
    expect(notifyError).not.toHaveBeenCalled()
  })

  it("turns publishing off without a handle and says why beside the button (DITTO-5147)", async () => {
    needsUsername = true
    const leave = vi.fn()
    renderSection({ leave })
    const publish = await screen.findByRole("button", { name: "Publish agent" })
    expect(publish).toBeDisabled()
    expect(publish).toHaveAccessibleDescription(
      "Claim a Ditto handle before you publish an agent."
    )
    fireEvent.click(publish)
    expect(requests.filter((r) => r.method === "PUT")).toEqual([])

    const claims = screen.getAllByRole("button", { name: "Claim a handle" })
    fireEvent.click(claims.at(-1)!)
    expect(leave).toHaveBeenCalledOnce()
  })

  it("allows publishing again once the server sees a handle", async () => {
    needsUsername = true
    const { client } = renderSection()
    const publish = await screen.findByRole("button", { name: "Publish agent" })
    expect(publish).toBeDisabled()
    needsUsername = false
    await client.refetchQueries()
    await waitFor(() => expect(publish).toBeEnabled())
    expect(publish).not.toHaveAccessibleDescription()
    expect(screen.queryByText(/Claim a Ditto handle/)).not.toBeInTheDocument()
  })

  it("still unpublishes a public agent without a handle", async () => {
    stored.public = true
    needsUsername = true
    renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Unpublish" }))
    await waitFor(() => expect(stored.public).toBe(false))
  })

  it("leaves the editor to claim a handle (DITTO-4931)", async () => {
    const leave = vi.fn()
    renderSection({ leave })
    await screen.findByTestId("agent-publish-section")
    refuse = { status: 409, body: { code: "peer_publish_needs_username" } }
    fireEvent.click(screen.getByRole("button", { name: "Publish agent" }))
    const [claim] = await screen.findAllByRole("button", {
      name: "Claim a handle",
    })
    fireEvent.click(claim!)
    expect(leave).toHaveBeenCalledOnce()
    expect(requestSettings).not.toHaveBeenCalled()
    leave.mock.calls[0][0]()
    expect(requestSettings).toHaveBeenCalledWith("general")
  })

  it("reports unsaved edits only for what the person typed", async () => {
    stored.public = true
    let unsaved: "private" | "published" | null = null
    renderSection({
      onUnsavedChange: (next) => {
        unsaved = next
      },
    })
    const name = await screen.findByLabelText("Public name")
    // Unpublishing clears the saved name while the field keeps it.
    fireEvent.click(screen.getByRole("button", { name: "Unpublish" }))
    await screen.findByRole("button", { name: "Publish agent" })
    expect(name).toHaveValue("Travel agent")
    expect(unsaved).toBeNull()

    fireEvent.input(name, { target: { value: "Trips" } })
    flush()
    expect(unsaved).toBe("private")
    fireEvent.click(screen.getByRole("button", { name: "Publish agent" }))
    await waitFor(() => expect(unsaved).toBeNull())
  })

  it("says when the unsaved edits belong to a published agent", async () => {
    stored.public = true
    // Returns its value, as a signal setter does.
    const onUnsavedChange = vi.fn(
      (unsaved: "private" | "published" | null) => unsaved
    )
    renderSection({ onUnsavedChange })
    const name = await screen.findByLabelText("Public name")
    fireEvent.input(name, { target: { value: "Trips" } })
    flush()
    expect(onUnsavedChange).toHaveBeenLastCalledWith("published")
    fireEvent.input(name, { target: { value: "Travel agent" } })
    flush()
    expect(onUnsavedChange).toHaveBeenLastCalledWith(null)
  })
})
