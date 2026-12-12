import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { WorkflowAuthoringStartedCard } from "./WorkflowAuthoringStartedCard"

const mocks = vi.hoisted(() => ({
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    setMessage: mocks.setMessage,
    focusMainInput: mocks.focusMainInput,
  }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("WorkflowAuthoringStartedCard", () => {
  it("prefills composer on Try again for failed and interrupted update receipts", () => {
    render(() => (
      <WorkflowAuthoringStartedCard
        receipt={{
          kind: "workflow_authoring_started",
          status: "outcome_unknown",
          operation: "update",
          operation_id: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        }}
      />
    ))
    expect(
      screen.getByText(
        "The request was interrupted before a draft finished. Nothing was saved or changed. Check this chat or try again."
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.setMessage).toHaveBeenCalledWith(
      "Try that workflow update again."
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
  })

  it("does not show Try again for queued or completed receipts", () => {
    render(() => (
      <WorkflowAuthoringStartedCard
        receipt={{
          kind: "workflow_authoring_started",
          status: "queued",
          operation: "create",
          operation_id: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        }}
      />
    ))
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })
})
