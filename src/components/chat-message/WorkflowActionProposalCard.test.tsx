import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  setEnabled: vi.fn(),
  delRecipe: vi.fn(),
  deleteAutomation: vi.fn(),
  automations: [] as Array<{ id: string; enabled: boolean }>,
  recipes: [] as Array<{ id: string }>,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useSetAutomationEnabled: () => ({ mutate: mocks.setEnabled }),
  useAutomationsList: () => ({
    isSuccess: true,
    get data() {
      return { automations: mocks.automations }
    },
  }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useDeleteRecipe: () => ({ mutate: mocks.delRecipe }),
  useRecipesList: () => ({
    isSuccess: true,
    get data() {
      return { recipes: mocks.recipes }
    },
  }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/api/automations", () => ({
  deleteAutomation: (...a: unknown[]) => mocks.deleteAutomation(...a),
}))

import { WorkflowActionProposalCard } from "./WorkflowActionProposalCard"
import { WorkflowActionProposalSchema } from "./workflowActionProposalCardProtocol"

const renderCard = (raw: Record<string, unknown>) => {
  const proposal = WorkflowActionProposalSchema.parse({
    kind: "workflow_action_proposal",
    status: "pending",
    recipeId: "r1",
    automationId: "a1",
    name: "Daily digest",
    schedule: "every day at 8:00 AM",
    summary: "It will stop.",
    ...raw,
  })
  const client = new QueryClient()
  render(() => (
    <QueryClientProvider client={client}>
      <WorkflowActionProposalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

describe("WorkflowActionProposalCard", () => {
  beforeEach(() => {
    mocks.setEnabled.mockReset().mockResolvedValue({})
    mocks.delRecipe.mockReset().mockResolvedValue({ deleted: true })
    mocks.deleteAutomation.mockReset().mockResolvedValue({ ok: {} })
    mocks.automations = [{ id: "a1", enabled: true }]
    mocks.recipes = [{ id: "r1" }]
  })

  it("pauses the schedule only when the user confirms", async () => {
    renderCard({ action: "pause" })
    expect(mocks.setEnabled).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Pause workflow/ }))
    flush()
    expect(await screen.findByText("Paused")).toBeTruthy()
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: false })
  })

  it("deletes the schedule, then the workflow", async () => {
    renderCard({ action: "delete" })
    fireEvent.click(screen.getByRole("button", { name: /Delete workflow/ }))
    flush()
    expect(await screen.findByText("Deleted")).toBeTruthy()
    expect(mocks.deleteAutomation).toHaveBeenCalledWith("u1", "a1")
    expect(mocks.delRecipe).toHaveBeenCalledWith("r1")
  })

  it("shows a done action as done after a reload", () => {
    mocks.automations = [{ id: "a1", enabled: false }]
    renderCard({ action: "pause" })
    expect(screen.getByText("Paused")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Pause workflow/ })).toBeNull()
  })

  it("says exactly what changed when only the schedule was removed", async () => {
    mocks.delRecipe.mockRejectedValueOnce(new Error("boom"))
    renderCard({ action: "delete" })
    fireEvent.click(screen.getByRole("button", { name: /Delete workflow/ }))
    flush()
    expect(
      await screen.findByText(/schedule was removed, but the workflow/)
    ).toBeTruthy()
    // Retry deletes only the workflow; the schedule is already gone.
    fireEvent.click(screen.getByRole("button", { name: /Delete workflow/ }))
    flush()
    expect(await screen.findByText("Deleted")).toBeTruthy()
    expect(mocks.deleteAutomation).toHaveBeenCalledTimes(1)
  })

  it("changes nothing when dismissed", () => {
    mocks.automations = [{ id: "a1", enabled: false }]
    renderCard({ action: "resume" })
    fireEvent.click(screen.getByRole("button", { name: /Dismiss/ }))
    flush()
    expect(screen.getByText("Dismissed")).toBeTruthy()
    expect(mocks.setEnabled).not.toHaveBeenCalled()
  })
})
