import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import WorkflowAuthoringRetryNotice from "./WorkflowAuthoringRetryNotice"

const mocks = vi.hoisted(() => ({
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  requestAutomations: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    setMessage: mocks.setMessage,
    focusMainInput: mocks.focusMainInput,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAutomations: () => mocks.requestAutomations(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("WorkflowAuthoringRetryNotice", () => {
  it("explains nothing changed and prefills composer on Try again", () => {
    render(() => (
      <WorkflowAuthoringRetryNotice marker="Workflow authoring was interrupted" />
    ))
    expect(screen.getByRole("status")).toHaveTextContent(
      "Authoring was interrupted. Nothing was saved or changed."
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Try workflow authoring again" })
    )
    expect(mocks.setMessage).toHaveBeenCalledWith(
      "Try that workflow change again."
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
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
