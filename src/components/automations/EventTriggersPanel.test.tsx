/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  type AutomationEventTrigger,
  AutomationEventTriggerSchema,
  AutomationSchema,
} from "@/api/automations"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  triggers: [] as AutomationEventTrigger[],
  deliveries: [] as unknown[],
  createMutate: vi.fn(),
  deleteMutate: vi.fn(),
  testMutate: vi.fn(),
}))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  Var: (props: { children: JSX.Element }) => <>{props.children}</>,
  Plural: () => null,
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationEventTriggers: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
    get data() {
      return { triggers: mocks.triggers }
    },
  }),
  useAutomationEventDeliveries: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
    refetch: vi.fn(),
    get data() {
      return { deliveries: mocks.deliveries }
    },
  }),
  useCreateAutomationEventTrigger: () => ({
    isPending: false,
    mutate: mocks.createMutate,
  }),
  useDeleteAutomationEventTrigger: () => ({
    isPending: false,
    mutate: mocks.deleteMutate,
  }),
  useTestAutomationEventTrigger: () => ({
    isPending: false,
    mutate: mocks.testMutate,
  }),
}))

import {
  buildWebhookCurlExample,
  EventTriggersPanel,
} from "./EventTriggersPanel"

const eventAutomation = AutomationSchema.parse({
  id: "auto-evt-1",
  userId: "u1",
  name: "Failover responder",
  enabled: true,
  triggerType: "event",
  timezone: "UTC",
  executionMode: "agentic",
  allowedTools: [],
  autoApproveTools: [],
  createdAt: "2026-12-03T00:00:00Z",
  updatedAt: "2026-12-03T00:00:00Z",
})

const sampleTrigger = AutomationEventTriggerSchema.parse({
  id: "trig-1",
  automationId: "auto-evt-1",
  kind: "webhook",
  secretName: "WEBHOOK_SIGNING_KEY",
  path: "/api/v2/webhooks/automations/trig-1",
  url: "https://api.heyditto.ai/api/v2/webhooks/automations/trig-1",
  contract: {
    method: "POST",
    url: "https://api.heyditto.ai/api/v2/webhooks/automations/trig-1",
    contentType: "application/json",
    algorithm: "HMAC-SHA256",
    signedPayload: "<trigger_id>.<delivery_id>.<raw_body>",
    signatureFormat: "sha256=<hex>",
    headers: {
      "X-Ditto-Delivery": "<unique delivery id>",
      "X-Hub-Signature-256": "sha256=<hex>",
    },
  },
  createdAt: "2026-12-03T00:00:00Z",
})

const renderPanel = (onSelectRun = vi.fn()) => {
  render(() => (
    <ConfirmationDialogProvider>
      <EventTriggersPanel
        automation={eventAutomation}
        writable
        onSelectRun={onSelectRun}
      />
    </ConfirmationDialogProvider>
  ))
  return onSelectRun
}

describe("EventTriggersPanel", () => {
  beforeEach(() => {
    mocks.triggers = [sampleTrigger]
    mocks.deliveries = [
      {
        deliveryDigest: "abcdef1234567890abcdef",
        outcome: "admitted",
        runId: "run-99",
        runStatus: "completed",
        receivedAt: "2026-12-03T01:00:00Z",
      },
    ]
    mocks.createMutate.mockReset()
    mocks.deleteMutate.mockReset()
    mocks.testMutate.mockReset()
  })

  it("builds signed curl example using trigger_id.delivery_id.body contract without embedding secret", () => {
    const cmd = buildWebhookCurlExample({
      ...sampleTrigger,
      signingSecret: "deadbeef",
    })
    expect(cmd).toContain('TRIGGER_ID="trig-1"')
    expect(cmd).toContain("read -r -s SECRET")
    expect(cmd).not.toContain("deadbeef")
    expect(cmd).toContain("X-Ditto-Delivery")
    expect(cmd).toContain("X-Hub-Signature-256")
    expect(cmd).toContain(sampleTrigger.url)
  })

  it("renders existing trigger, expands deliveries, and opens linked run", () => {
    const onSelectRun = renderPanel()
    expect(screen.getByText(sampleTrigger.url)).toBeTruthy()
    expect(screen.getByText("WEBHOOK_SIGNING_KEY")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /Deliveries/i }))
    flush()

    expect(screen.getByText("admitted")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /View run/i }))
    expect(onSelectRun).toHaveBeenCalledWith("run-99")
  })

  it("creates a trigger with auto-generated secret and shows one-time secret banner", async () => {
    mocks.createMutate.mockResolvedValue({
      ...sampleTrigger,
      id: "trig-new",
      signingSecret: "0123456789abcdef0123456789abcdef",
    })
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: /Add trigger/i }))
    flush()

    const passphraseInput = screen.getByPlaceholderText(
      /Enter your vault passphrase/i
    ) as HTMLInputElement
    passphraseInput.value = "vault-pass-123"
    fireEvent.input(passphraseInput)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Create trigger/i }))
    await Promise.resolve()
    await Promise.resolve()
    flush()

    expect(mocks.createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "webhook",
        generateSecret: true,
        passphrase: "vault-pass-123",
      })
    )
    expect(screen.getByText(/Save your signing secret now/i)).toBeTruthy()
    expect(screen.getByText("0123456789abcdef0123456789abcdef")).toBeTruthy()
  })

  it("validates custom JSON and sends test event", async () => {
    mocks.testMutate.mockResolvedValue({
      outcome: "admitted",
      runId: "run-test-1",
      deliveryId: "test-1",
    })
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: /^Test$/i }))
    flush()

    const textarea = screen.getByRole("textbox", {
      name: /Custom JSON payload/i,
    }) as HTMLTextAreaElement
    textarea.value = "not-json"
    fireEvent.input(textarea)
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: /Send custom payload/i })
    )
    flush()
    expect(screen.getByText(/Payload is not valid JSON/i)).toBeTruthy()
    expect(mocks.testMutate).not.toHaveBeenCalled()

    textarea.value = JSON.stringify({
      event: "provider_failover",
      service: "chat",
    })
    fireEvent.input(textarea)
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: /Send custom payload/i })
    )
    await Promise.resolve()
    flush()

    expect(mocks.testMutate).toHaveBeenCalledWith({
      triggerId: "trig-1",
      payload: { event: "provider_failover", service: "chat" },
    })
  })

  it("rejects partially numeric GitHub author IDs without creating a trigger", async () => {
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: /Add trigger/i }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: /GitHub pull request/i })
    )
    flush()

    const repoInput = screen.getByPlaceholderText(
      "ditto-assistant/backend"
    ) as HTMLInputElement
    repoInput.value = "ditto-assistant/backend"
    fireEvent.input(repoInput)

    const authorInput = screen.getByPlaceholderText(
      /Any author/i
    ) as HTMLInputElement
    authorInput.value = "12abc"
    fireEvent.input(authorInput)

    const passphraseInput = screen.getByPlaceholderText(
      /Enter your vault passphrase/i
    ) as HTMLInputElement
    passphraseInput.value = "vault-pass-123"
    fireEvent.input(passphraseInput)
    flush()

    fireEvent.submit(
      screen.getByRole("button", { name: /Create trigger/i }).closest("form")!
    )
    await Promise.resolve()
    flush()

    expect(mocks.createMutate).not.toHaveBeenCalled()

    authorInput.value = "42"
    fireEvent.input(authorInput)
    flush()
    mocks.createMutate.mockResolvedValueOnce({
      ...sampleTrigger,
      id: "trig-gh-1",
      kind: "github",
      repository: "ditto-assistant/backend",
      authorId: 42,
    })

    fireEvent.submit(
      screen.getByRole("button", { name: /Create trigger/i }).closest("form")!
    )
    await Promise.resolve()
    await Promise.resolve()
    flush()

    expect(mocks.createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "github",
        repository: "ditto-assistant/backend",
        authorId: 42,
      })
    )
  })

  it("keeps the form open without an unhandled rejection when createTrigger rejects", async () => {
    mocks.createMutate.mockRejectedValueOnce(new Error("vault locked"))
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: /Add trigger/i }))
    flush()

    const passphraseInput = screen.getByPlaceholderText(
      /Enter your vault passphrase/i
    ) as HTMLInputElement
    passphraseInput.value = "vault-pass-123"
    fireEvent.input(passphraseInput)
    flush()

    fireEvent.submit(
      screen.getByRole("button", { name: /Create trigger/i }).closest("form")!
    )
    await Promise.resolve()
    await Promise.resolve()
    flush()

    expect(mocks.createMutate).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: /Create trigger/i })).toBeTruthy()
  })

  it("renders legacy unknown delivery outcomes distinctly without labeling them admitted", () => {
    mocks.deliveries = [
      {
        deliveryDigest: "legacy1234567890abcdef",
        outcome: "unknown",
        runId: "",
        runStatus: "",
        receivedAt: "2026-12-03T01:00:00Z",
      },
    ]
    renderPanel()
    fireEvent.click(screen.getByRole("button", { name: /Deliveries/i }))
    flush()

    expect(screen.getByText("unknown (legacy)")).toBeTruthy()
    expect(screen.queryByText("admitted")).toBeNull()
  })
})
