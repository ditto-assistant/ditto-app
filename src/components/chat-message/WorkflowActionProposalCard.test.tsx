/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  setEnabled: vi.fn(),
  delRecipe: vi.fn(),
  deleteAutomation: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useSetAutomationEnabled: () => ({ mutateAsync: mocks.setEnabled }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useDeleteRecipe: () => ({ mutateAsync: mocks.delRecipe }),
}))
vi.mock("@/api/automations", () => ({
  deleteAutomation: (...a: unknown[]) => mocks.deleteAutomation(...a),
}))

import {
  WorkflowActionProposalCard,
  WorkflowActionProposalSchema,
} from "./WorkflowActionProposalCard"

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
  })

  it("pauses the schedule only when the user confirms", async () => {
    renderCard({ action: "pause" })
    expect(mocks.setEnabled).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Pause workflow/ }))
    expect(await screen.findByText("Paused")).toBeTruthy()
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: false })
  })

  it("deletes the schedule, then the workflow", async () => {
    renderCard({ action: "delete" })
    fireEvent.click(screen.getByRole("button", { name: /Delete workflow/ }))
    expect(await screen.findByText("Deleted")).toBeTruthy()
    expect(mocks.deleteAutomation).toHaveBeenCalledWith("u1", "a1")
    expect(mocks.delRecipe).toHaveBeenCalledWith("r1")
  })

  it("changes nothing when dismissed", () => {
    renderCard({ action: "resume" })
    fireEvent.click(screen.getByRole("button", { name: /Dismiss/ }))
    expect(screen.getByText("Dismissed")).toBeTruthy()
    expect(mocks.setEnabled).not.toHaveBeenCalled()
  })
})
