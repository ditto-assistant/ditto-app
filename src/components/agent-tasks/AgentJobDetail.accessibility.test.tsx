import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider, LOCALE_STORAGE_KEY } from "@/i18n"
import type { AgentJob } from "@/api/agentJobs"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobEvents: () => ({ events: () => [], isLoading: () => false }),
  useAgentJobArtifacts: () => ({
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    data: { artifacts: [] },
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestFiles: vi.fn() }))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("@/lib/queryClient", () => ({
  queryClient: { invalidateQueries: vi.fn() },
}))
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

const completedAgentJob = {
  ...job,
  id: "completed-agent-job",
  title: "Prepare the mobile accessibility review",
  status: "completed",
  executionKind: "agent",
  model: "anthropic/claude-sonnet-4",
  modelCalls: 2,
  inputTokens: 120,
  outputTokens: 80,
  totalTokens: 200,
  estimatedCostMillicents: 1500,
  runtimeSeconds: 75,
} as AgentJob

describe("AgentJobDetail mobile accessibility", () => {
  beforeEach(() => {
    document.getElementById("modal-root")?.remove()
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)
    HTMLElement.prototype.scrollTo = vi.fn()
    window.scrollTo = vi.fn()
    Object.defineProperty(window, "innerWidth", {
      value: 390,
      configurable: true,
    })
    Object.defineProperty(window, "innerHeight", {
      value: 844,
      configurable: true,
    })
  })

  it("uses the plain worker label when a historical workflow title is blank", () => {
    render(() => (
      <AgentJobDetail
        job={{
          ...completedAgentJob,
          title: "",
          prompt: "# Workflow context\nInternal context",
          subjobLabel: "## **Audit backend**",
        }}
        canMutate
        onBack={vi.fn()}
        onApprove={vi.fn()}
        onDelete={vi.fn()}
        onCancel={vi.fn()}
      />
    ))
    expect(screen.getByRole("button", { name: "Audit backend" })).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "# Workflow context" })
    ).toBeNull()
  })

  it("translates an empty task title with the active French dictionary", async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, "fr")
    try {
      render(() => (
        <AppTranslationProvider>
          <AgentJobDetail
            job={{
              ...completedAgentJob,
              title: "",
              prompt: " ",
              subjobLabel: " ",
            }}
            canMutate
            onBack={vi.fn()}
            onApprove={vi.fn()}
            onDelete={vi.fn()}
            onCancel={vi.fn()}
          />
        </AppTranslationProvider>
      ))
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Tâche" })).toBeTruthy()
      )
    } finally {
      localStorage.removeItem(LOCALE_STORAGE_KEY)
    }
  })

  it("uses named 44px controls and wrapping header/actions at 390x844", () => {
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

    const back = screen.getByRole("button", { name: "Back to tasks" })
    flush()
    expect(back.className).toContain("h-11")
    flush()
    expect(back.className).toContain("focus-visible:ring-2")
    flush()
    expect(
      screen.getByRole("button", { name: /approve & run/i }).className
    ).toContain("min-h-11")
    flush()
    expect(screen.getByRole("button", { name: "Cancel" }).className).toContain(
      "min-h-11"
    )
    flush()
    expect(screen.getByRole("button", { name: "Delete" }).className).toContain(
      "min-h-11"
    )
    flush()
    expect(screen.getByTestId("task-detail-header").className).toContain(
      "flex-wrap"
    )
    flush()
    expect(screen.getByTestId("task-detail-actions").className).toContain(
      "max-sm:w-full"
    )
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

    flush()
    expect(
      screen.queryByRole("button", { name: /approve & run/i })
    ).not.toBeInTheDocument()
    flush()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
    flush()
    expect(
      screen.queryByRole("button", { name: "Delete" })
    ).not.toBeInTheDocument()
    flush()
    expect(
      screen.getByRole("button", { name: "Back to tasks" })
    ).toBeInTheDocument()
    flush()
    expect(
      screen.getByRole("button", { name: "Restyle the report" })
    ).toBeInTheDocument()
  })

  it("keeps the activity and usage disclosures at least 44px tall", () => {
    render(() => (
      <AgentJobDetail
        job={completedAgentJob}
        canMutate
        onBack={vi.fn()}
        onApprove={vi.fn()}
        onDelete={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    const activity = screen.getByRole("button", { name: "Agent Activity" })
    flush()
    expect(activity.className).toContain("min-h-11")
    flush()
    expect(activity).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(activity)
    flush()
    expect(activity).toHaveAttribute("aria-expanded", "false")

    const usage = screen.getByRole("button", { name: "Usage" })
    flush()
    expect(usage.className).toContain("min-h-11")
    flush()
    expect(usage).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(usage)
    flush()
    expect(usage).toHaveAttribute("aria-expanded", "true")
  })

  it("names the task dialog close action and preserves every dismissal path", async () => {
    render(() => (
      <AgentJobDetail
        job={completedAgentJob}
        canMutate
        onBack={vi.fn()}
        onApprove={vi.fn()}
        onDelete={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    const trigger = screen.getByRole("button", {
      name: "Prepare the mobile accessibility review",
    })
    fireEvent.click(trigger)
    flush()

    flush()
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    const close = screen.getByRole("button", { name: "Close Task details" })
    flush()
    expect(close.className).toContain("h-11")
    flush()
    expect(close.className).toContain("w-11")
    fireEvent.click(close)
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())

    fireEvent.click(trigger)
    flush()
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    fireEvent.keyDown(document, { key: "Escape" })
    fireEvent.keyUp(document, { key: "Escape" })
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())

    fireEvent.click(trigger)
    flush()
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    const overlay = document.querySelector(
      "[data-slot='dialog-overlay']"
    ) as HTMLElement
    await new Promise((resolve) => window.setTimeout(resolve, 0))
    fireEvent.pointerDown(overlay, { pointerType: "mouse" })
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
