/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobEvents: () => ({ events: () => [], isLoading: () => false }),
  useAgentJobArtifacts: () => ({ isPending: false, data: { artifacts: [] } }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  rightSidebarOpen: () => false,
  setRightPaneTab: vi.fn(),
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestFiles: vi.fn() }))
vi.mock("@/lib/queryClient", () => ({
  queryClient: { invalidateQueries: vi.fn() },
}))
vi.mock("./AgentEventLog", () => ({ AgentEventLog: () => null }))
vi.mock("./AgentJobArtifacts", () => ({ AgentJobArtifacts: () => null }))
vi.mock("./JobQAPanel", () => ({ JobQAPanel: () => null }))

import { AgentJobDetail } from "./AgentJobDetail"

const job = {
  id: "docx-job",
  userId: "actor",
  kgId: "app_nested-company_owner",
  workspaceId: "workspace",
  status: "awaiting_approval",
  prompt: "Restyle the report",
  executionKind: "docx",
  model: "docx-studio",
  billingMode: "ditto_tokens",
  timeoutSeconds: 900,
  tools: [],
  modelCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  estimatedCostMillicents: 0,
  runtimeSeconds: 0,
  attempt: 1,
  maxAttempts: 1,
  createdAt: "2026-07-14T00:00:00Z",
  updatedAt: "2026-07-14T00:00:00Z",
} as AgentJob

describe("AgentJobDetail mobile accessibility", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      value: 390,
      configurable: true,
    })
    Object.defineProperty(window, "innerHeight", {
      value: 844,
      configurable: true,
    })
  })

  it("exposes every task control by accessible name", () => {
    render(() => (
      <AgentJobDetail
        job={job}
        canMutate
        onBack={vi.fn()}
        onApprove={vi.fn()}
        onDelete={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    // Back is navigation chrome and stays native.
    const back = screen.getByRole("button", { name: "Back to tasks" })
    expect(back.className).toContain("h-11")
    expect(back.className).toContain("focus-visible:ring-2")

    // The job's own controls now render through A2UI. They are still real
    // <button>s reachable by name — which is what a keyboard and a screen
    // reader actually depend on. Their 44px target and focus ring come from
    // `a2ui.css` rather than Tailwind classes, and are asserted there (see
    // "generated controls meet the 44px touch target" in a2ui.test.ts) because
    // jsdom does not apply that stylesheet.
    for (const name of [/approve & run/i, "Cancel", "Delete"]) {
      const control = screen.getByRole("button", { name })
      expect(control.tagName).toBe("BUTTON")
    }
  })

  it("fails closed by removing every task mutation for a viewer", () => {
    render(() => (
      <AgentJobDetail
        job={job}
        canMutate={false}
        onBack={vi.fn()}
        onApprove={vi.fn()}
        onDelete={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    expect(
      screen.queryByRole("button", { name: /approve & run/i })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Delete" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Back to tasks" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Restyle the report" })
    ).toBeInTheDocument()
  })
})
