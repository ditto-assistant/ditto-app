/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  byKeyData: undefined as unknown,
  byKeyPending: false,
  formSpec: undefined as unknown,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useCreateAutomation: () => ({
    isPending: false,
    mutateAsync: mocks.mutateAsync,
  }),
  useAutomationByKey: () => ({
    get data() {
      return mocks.byKeyData
    },
    get isPending() {
      return mocks.byKeyPending
    },
  }),
}))
// The Edit path pulls in the heavy form; stub it since these tests don't edit.
vi.mock("@/components/automations/AutomationForm", () => ({
  AutomationForm: (props: { initialSpec: unknown }) => {
    mocks.formSpec = props.initialSpec
    return null
  },
}))

import {
  AutomationApprovalCard,
  AutomationApprovalProposalSchema,
} from "./AutomationApprovalCard"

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

describe("AutomationApprovalCard self-heal", () => {
  beforeEach(() => {
    mocks.mutateAsync.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
    mocks.formSpec = undefined
  })

  it("renders the Apply button when the automation has not been created yet", () => {
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    expect(
      screen.getByRole("button", { name: /create automation/i })
    ).toBeTruthy()
  })

  it("self-heals to the terminal state when the by-key lookup finds the automation", () => {
    mocks.byKeyData = { id: "a1", name: "Daily digest" }
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    expect(screen.getByText(/automation created/i)).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: /create automation/i })
    ).toBeNull()
  })

  it("stamps the idempotency key on the create call", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "a1" })
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /create automation/i }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync.mock.calls[0][0]).toMatchObject({
      name: "Daily digest",
      idempotencyKey: "call-1",
    })
  })

  it("passes the workspace binding (kgId) through on Apply and flags it", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "a1" })
    const scoped = {
      ...proposal,
      spec: { ...proposal.spec, kgId: "app_myapp_u1" },
    }
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={scoped} idempotencyKey="call-1" />
      ))
    )
    // The card surfaces that runs stay scoped to the proposal's workspace.
    expect(screen.getByText(/workspace-scoped/i)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /create automation/i }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync.mock.calls[0][0]).toMatchObject({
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

  it("keeps a legacy proposal Main-scoped when Edit is opened after reload", () => {
    render(
      withQuery(() => (
        <AutomationApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /edit/i }))
    expect(mocks.formSpec).toMatchObject({ kgId: "" })
  })
})
