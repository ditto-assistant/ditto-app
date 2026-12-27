import { Errored, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createMutateAsync: vi.fn(),
  setEnabledMutateAsync: vi.fn(),
  byKeyData: undefined as unknown,
  byKeyPending: false,
  byKeyError: false,
  formSpec: undefined as unknown,
  formIdempotencyKey: undefined as string | undefined,
  formOnCreated: undefined as ((automation: unknown) => void) | undefined,
  formOnDone: undefined as (() => void) | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useCreateAutomation: () => ({
    isPending: false,
    mutate: mocks.createMutateAsync,
  }),
  useSetAutomationEnabled: () => ({
    isPending: false,
    mutate: mocks.setEnabledMutateAsync,
  }),
  useAutomationByKey: () => ({
    get data() {
      if (mocks.byKeyError) throw new Error("by-key lookup failed")
      return mocks.byKeyData
    },
    get isPending() {
      return mocks.byKeyPending
    },
    get isError() {
      return mocks.byKeyError
    },
    get isRefetchError() {
      return false
    },
  }),
}))
// The Edit path pulls in the heavy form; capture its persistence contract.
vi.mock("@/components/automations/AutomationForm", () => ({
  AutomationForm: (props: {
    initialSpec: unknown
    idempotencyKey?: string
    onCreated?: (automation: unknown) => void
    onDone: () => void
  }) => {
    mocks.formSpec = props.initialSpec
    mocks.formIdempotencyKey = props.idempotencyKey
    mocks.formOnCreated = props.onCreated
    mocks.formOnDone = props.onDone
    return <button onClick={props.onDone}>Cancel edit</button>
  },
}))

import { AutomationApprovalCard } from "./AutomationApprovalCard"
import { AutomationApprovalProposalSchema } from "./automationApprovalCardProtocol"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const proposal = {
  kind: "automation_proposal" as const,
  status: "awaiting_confirmation",
  spec: {
    name: "Daily digest",
    triggerType: "cron" as const,
    cronExpr: "0 9 * * *",
    executionMode: "agentic" as const,
    allowedTools: [],
    autoApproveTools: [],
  },
  scheduleSummary: "Every day at 9am",
}

const automation = (overrides: Record<string, unknown> = {}) => ({
  id: "a1",
  userId: "u1",
  kgId: "",
  name: "Daily digest",
  description: "",
  enabled: true,
  status: "active",
  triggerType: "cron",
  cronExpr: "0 9 * * *",
  timezone: "America/Chicago",
  executionMode: "agentic",
  goal: "Write a digest",
  script: "",
  model: "",
  recipeId: "",
  allowedTools: [],
  autoApproveTools: [],
  maxCostMillicents: 0,
  timeoutSeconds: 180,
  maxToolCalls: 64,
  maxTurns: 8,
  budgetMillicents: 0,
  spentMillicents: 0,
  maxRuns: 0,
  runCount: 0,
  consecutiveFailures: 0,
  disableOnFailureCount: 0,
  concurrencyPolicy: "skip",
  createdAt: "2026-07-20T12:00:00Z",
  updatedAt: "2026-07-20T12:00:00Z",
  ...overrides,
})

describe("AutomationApprovalCard self-heal", () => {
  beforeEach(() => {
    mocks.createMutateAsync.mockReset()
    mocks.setEnabledMutateAsync.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
    mocks.byKeyError = false
    mocks.formSpec = undefined
    mocks.formIdempotencyKey = undefined
    mocks.formOnCreated = undefined
    mocks.formOnDone = undefined
  })

  it("labels the pending action Apply", () => {
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    expect(screen.getByRole("button", { name: /^apply$/i })).toBeTruthy()
    expect(
      screen.queryByRole("button", {
        name: /create workflow|schedule workflow/i,
      })
    ).toBeNull()
  })

  it("self-heals to a cancel action when the lookup finds the automation", () => {
    mocks.byKeyData = automation()
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    expect(screen.getByText(/workflow scheduled/i)).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /cancel workflow/i })
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^apply$/i })).toBeNull()
  })

  it("keeps a disabled automation terminal after reload", () => {
    mocks.byKeyData = automation({ enabled: false })
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    expect(screen.getByText(/workflow cancelled/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^apply$/i })).toBeNull()
  })

  it("stamps the idempotency key on the create call", async () => {
    mocks.createMutateAsync.mockResolvedValue(automation())
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /^apply$/i }))
    flush()
    await waitFor(() =>
      expect(mocks.createMutateAsync).toHaveBeenCalledTimes(1)
    )
    expect(mocks.createMutateAsync.mock.calls[0][0]).toMatchObject({
      name: "Daily digest",
      idempotencyKey: "call-1",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /cancel workflow/i })
      ).toBeTruthy()
    )
  })

  it("passes the workspace binding (kgId) through on Apply and flags it", async () => {
    mocks.createMutateAsync.mockResolvedValue(automation())
    const scoped = {
      ...proposal,
      spec: { ...proposal.spec, kgId: "app_myapp_u1" },
    }
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={scoped} idempotencyKey="call-1" />
      ))
    )
    expect(screen.getByText(/workspace-scoped/i)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /^apply$/i }))
    flush()
    await waitFor(() =>
      expect(mocks.createMutateAsync).toHaveBeenCalledTimes(1)
    )
    expect(mocks.createMutateAsync.mock.calls[0][0]).toMatchObject({
      kgId: "app_myapp_u1",
      idempotencyKey: "call-1",
    })
  })

  it("keeps kgId when the proposal payload is parsed (zod must not strip it)", () => {
    const parsed = AutomationApprovalProposalSchema.safeParse({
      ...proposal,
      spec: { ...proposal.spec, kgId: "app_myapp_u1" },
    })
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.spec.kgId).toBe("app_myapp_u1")
  })

  it("normalizes the backend empty concurrency policy to the default", () => {
    const parsed = AutomationApprovalProposalSchema.safeParse({
      ...proposal,
      spec: { ...proposal.spec, concurrencyPolicy: "" },
    })
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.spec.concurrencyPolicy).toBeUndefined()
  })

  it("keeps proposal identity and Main scope when Edit opens after reload", async () => {
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /edit/i }))
    flush()
    // The editor loads when Edit is chosen (DITTO-2802).
    await waitFor(() => expect(mocks.formSpec).toMatchObject({ kgId: "" }))
    expect(mocks.formIdempotencyKey).toBe("call-1")
  })

  it("retains the edited server schedule after creation", async () => {
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /edit/i }))
    flush()
    // The editor loads when Edit is chosen (DITTO-2802).
    await waitFor(() => expect(mocks.formOnCreated).toBeTypeOf("function"))

    mocks.formOnCreated?.(
      automation({
        cronExpr: "30 14 * * 1",
        timezone: "America/Chicago",
      })
    )
    mocks.formOnDone?.()

    expect(
      await screen.findByText("Weekly on Mon at 2:30 PM (America/Chicago)")
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /cancel workflow/i })
    ).toBeTruthy()
  })

  it("cancels the created automation without making Apply available again", async () => {
    mocks.byKeyData = automation()
    mocks.setEnabledMutateAsync.mockResolvedValue(
      automation({ enabled: false })
    )
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /cancel workflow/i }))
    flush()
    await waitFor(() =>
      expect(mocks.setEnabledMutateAsync).toHaveBeenCalledWith({
        id: "a1",
        enabled: false,
        idempotencyKey: "call-1",
      })
    )
    await waitFor(() =>
      expect(screen.getByText(/workflow cancelled/i)).toBeTruthy()
    )
    expect(screen.queryByRole("button", { name: /^apply$/i })).toBeNull()
  })

  it("does not crash the surrounding error boundary when the by-key lookup errors", () => {
    mocks.byKeyError = true
    render(
      withQuery(() => (
        <Errored fallback={() => <div>chat-crashed</div>}>
          <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
        </Errored>
      ))
    )
    expect(screen.queryByText("chat-crashed")).toBeNull()
    expect(screen.getByRole("button", { name: /^apply$/i })).toBeTruthy()
  })
})
