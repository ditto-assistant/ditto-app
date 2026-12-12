import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import WorkflowAuthoringRetryNotice from "./WorkflowAuthoringRetryNotice"

const mocks = vi.hoisted(() => ({
  draft: "",
  setMessage: vi.fn((next: string) => {
    mocks.draft = next
  }),
  appendToMessage: vi.fn((text: string) => {
    mocks.draft += text
  }),
  focusMainInput: vi.fn(),
  requestAutomations: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    message: () => mocks.draft,
    setMessage: mocks.setMessage,
    appendToMessage: mocks.appendToMessage,
    focusMainInput: mocks.focusMainInput,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAutomations: () => mocks.requestAutomations(),
}))

afterEach(() => {
  cleanup()
  mocks.draft = ""
  vi.clearAllMocks()
})

describe("WorkflowAuthoringRetryNotice", () => {
  it("prefills composer on Try again with an accessible visible label", () => {
    render(() => (
      <WorkflowAuthoringRetryNotice marker="Workflow authoring was interrupted" />
    ))
    expect(screen.getByRole("status")).toHaveTextContent(
      "Authoring was interrupted before a draft card was ready."
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.setMessage).toHaveBeenCalledWith(
      "Try that workflow change again."
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
  })

  it("preserves an existing composer draft when clicking Try again", () => {
    mocks.draft = "Also include five tasks instead of three."
    render(() => (
      <WorkflowAuthoringRetryNotice marker="Workflow authoring was interrupted" />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.setMessage).not.toHaveBeenCalled()
    expect(mocks.appendToMessage).toHaveBeenCalledWith(
      "\nTry that workflow change again."
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
  })

  it("still appends retry prompt when text appears inside a longer sentence", () => {
    mocks.draft = 'Context: "Try that workflow change again." was mentioned.'
    render(() => (
      <WorkflowAuthoringRetryNotice marker="Workflow authoring was interrupted" />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.appendToMessage).toHaveBeenCalledWith(
      "\nTry that workflow change again."
    )
  })

  it("opens Workflows when the user chooses to edit directly", () => {
    render(() => (
      <WorkflowAuthoringRetryNotice marker="Workflow authoring could not start" />
    ))
    expect(screen.getByRole("status")).toHaveTextContent(
      "Authoring could not start. Nothing was saved or changed."
    )
    fireEvent.click(screen.getByRole("button", { name: "Open Workflows" }))
    expect(mocks.requestAutomations).toHaveBeenCalledTimes(1)
  })
})
