import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { AgentPhone } from "@/api/agentPhone"

const api = vi.hoisted(() => ({
  getAgentPhone: vi.fn(),
  saveAgentPhone: vi.fn(),
  getAgentPhoneHistory: vi.fn(),
  listWritableGraphs: vi.fn(),
  searchPhoneNumbers: vi.fn(),
  provisionAgentPhoneNumber: vi.fn(),
}))
vi.mock("@/api/agentPhone", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentPhone")>()),
  ...api,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

const { AgentPhoneDialog, phoneFieldKey } = await import("./AgentPhoneDialog")

const basePhone = (overrides: Partial<AgentPhone> = {}): AgentPhone => ({
  agentId: "agent-1",
  kgId: "user_memories_u1",
  revision: 3,
  settings: {
    enabled: true,
    inboundVoiceEnabled: true,
    outboundVoiceEnabled: false,
    smsEnabled: false,
    greeting: "Hi, this is Intake.",
    collectionGoal: "Take a message",
    collectionFields: [],
    memoryKgId: "",
    voice: "",
    maxCallSeconds: 600,
    maxConcurrentCalls: 2,
    outboundDailyLimit: 20,
    smsDailyLimit: 50,
  },
  number: {
    id: "n1",
    phoneNumber: "+14155550100",
    status: "active",
    source: "purchased",
    lastError: "",
    agentId: "agent-1",
    voiceCapable: true,
    smsCapable: true,
    createdAt: "2026-10-12T00:00:00Z",
  },
  providerConfigured: true,
  memoryWritable: true,
  voiceReady: true,
  outboundReady: false,
  smsReady: false,
  issues: [],
  ...overrides,
})

function renderDialog(onClose = vi.fn()) {
  api.listWritableGraphs.mockResolvedValue([
    { kgID: "user_memories_u1", name: "Personal", isMain: true, role: "owner" },
    { kgID: "app_crm_u1", name: "CRM", isMain: false, role: "owner" },
  ])
  api.getAgentPhoneHistory.mockResolvedValue({ calls: [], smsThreads: [] })
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <AgentPhoneDialog
        agentId="agent-1"
        agentName="Intake"
        onClose={onClose}
      />
    </QueryClientProvider>
  ))
  return onClose
}

describe("phoneFieldKey", () => {
  it("derives unique, backend-valid keys from labels", () => {
    expect(phoneFieldKey("Full name", new Set())).toBe("full_name")
    expect(phoneFieldKey("Full name", new Set(["full_name"]))).toBe(
      "full_name_2"
    )
    expect(phoneFieldKey("123 street", new Set())).toBe("field_123_street")
    expect(phoneFieldKey("Other thing", new Set())).toBe("field_other_thing")
    expect(phoneFieldKey("", new Set())).toBe("field")
  })
})

describe("AgentPhoneDialog", () => {
  it("shows the number and readiness issues, then saves edits at the loaded revision", async () => {
    api.getAgentPhone.mockResolvedValue(
      basePhone({
        issues: [
          {
            code: "us_sms_registration",
            message: "Texts to US numbers need registration.",
            severity: "info",
          },
        ],
      })
    )
    api.saveAgentPhone.mockImplementation(
      async (_id: string, settings: AgentPhone["settings"]) =>
        basePhone({ revision: 4, settings })
    )
    renderDialog()

    expect(await screen.findByTestId("agent-phone-number")).toHaveTextContent(
      "+14155550100"
    )
    expect(
      screen.getByText("Texts to US numbers need registration.")
    ).toBeInTheDocument()

    fireEvent.click(screen.getByTestId("agent-phone-intake-template"))
    expect(await screen.findAllByTestId("agent-phone-field")).toHaveLength(4)
    fireEvent.input(screen.getByTestId("agent-phone-greeting"), {
      target: { value: "Acme intake, how can I help?" },
    })
    fireEvent.click(screen.getByTestId("agent-phone-save"))

    await waitFor(() => expect(api.saveAgentPhone).toHaveBeenCalledTimes(1))
    const [agentId, settings, revision] = api.saveAgentPhone.mock.calls[0]
    expect(agentId).toBe("agent-1")
    expect(revision).toBe(3)
    expect(settings.greeting).toBe("Acme intake, how can I help?")
    expect(
      settings.collectionFields.map((f: { key: string }) => f.key)
    ).toEqual(["name", "callback_number", "reason", "follow_up"])
  })

  it("buys a number with one idempotency key reused across retries", async () => {
    api.getAgentPhone.mockResolvedValue(
      basePhone({
        number: null,
        issues: [
          {
            code: "no_number",
            message: "Get a phone number for this agent.",
            severity: "error",
          },
        ],
      })
    )
    api.searchPhoneNumbers.mockResolvedValue({
      numbers: [
        {
          phoneNumber: "+14155550111",
          friendlyName: "(415) 555-0111",
          locality: "San Francisco",
          region: "CA",
          country: "US",
          voice: true,
          sms: true,
        },
      ],
      monthlyPrice: "1.15",
      priceUnit: "USD",
    })
    api.provisionAgentPhoneNumber.mockRejectedValueOnce(
      new Error("unconfirmed")
    )
    api.provisionAgentPhoneNumber.mockResolvedValueOnce(basePhone().number)
    renderDialog()

    fireEvent.click(await screen.findByTestId("agent-phone-search"))
    expect(await screen.findByText("(415) 555-0111")).toBeInTheDocument()
    expect(screen.getByText(/1\.15 USD/)).toBeInTheDocument()

    fireEvent.click(screen.getByText("Get this number"))
    await waitFor(() =>
      expect(api.provisionAgentPhoneNumber).toHaveBeenCalledTimes(1)
    )
    fireEvent.click(await screen.findByText("Get this number"))
    await waitFor(() =>
      expect(api.provisionAgentPhoneNumber).toHaveBeenCalledTimes(2)
    )
    const first = api.provisionAgentPhoneNumber.mock.calls[0][1]
    const second = api.provisionAgentPhoneNumber.mock.calls[1][1]
    expect(first.source).toBe("purchase")
    expect(first.phoneNumber).toBe("+14155550111")
    expect(second.idempotencyKey).toBe(first.idempotencyKey)
  })
})
