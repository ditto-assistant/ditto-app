import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { WorkflowAuthoringStartedCard } from "./WorkflowAuthoringStartedCard"

const mocks = vi.hoisted(() => ({
  draft: "",
  setMessage: vi.fn((next: string) => {
    mocks.draft = next
  }),
  appendToMessage: vi.fn((text: string) => {
    mocks.draft += text
  }),
  focusMainInput: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    message: () => mocks.draft,
    setMessage: mocks.setMessage,
    appendToMessage: mocks.appendToMessage,
    focusMainInput: mocks.focusMainInput,
  }),
}))

afterEach(() => {
  cleanup()
  mocks.draft = ""
  vi.clearAllMocks()
})

describe("WorkflowAuthoringStartedCard", () => {
  it("prefills composer on Try again for failed update receipts and preserves drafts", () => {
    render(() => (
      <WorkflowAuthoringStartedCard
        receipt={{
          kind: "workflow_authoring_started",
          status: "failed",
          operation: "update",
          operation_id: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        }}
      />
    ))
    expect(
      screen.getByText(
        "Ditto could not prepare this workflow. Nothing was saved or changed. Check the follow-up in this chat or try again."
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.setMessage).toHaveBeenCalledWith(
      "Try that workflow update again."
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)

    mocks.draft = "Keep the existing schedule."
    vi.clearAllMocks()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.setMessage).not.toHaveBeenCalled()
    expect(mocks.appendToMessage).toHaveBeenCalledWith(
      "\nTry that workflow update again."
    )
  })

  it("shows unconfirmed warning without Try again for outcome_unknown receipts", () => {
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
        "The request was interrupted and its outcome is unconfirmed. Check this chat for an update before trying again."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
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
