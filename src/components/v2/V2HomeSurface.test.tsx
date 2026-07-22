import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { V2ThreadEmptyState } from "./V2HomeSurface"

const mocks = vi.hoisted(() => ({
  focusMainInput: vi.fn(),
  requestAgentTasks: vi.fn(),
  requestMainAgent: vi.fn(),
  requestSearch: vi.fn(),
  setMessage: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mocks.focusMainInput,
    setMessage: mocks.setMessage,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: mocks.requestAgentTasks,
  requestMainAgent: mocks.requestMainAgent,
  requestSearch: mocks.requestSearch,
}))

describe("V2ThreadEmptyState", () => {
  afterEach(() => vi.clearAllMocks())

  it("walks through layered real-product steps", () => {
    render(() => <V2ThreadEmptyState />)

    expect(
      screen.getByRole("heading", { name: "Start with the work, not setup" })
    ).toBeInTheDocument()
    expect(screen.getByText("Composer")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Continue" }))

    expect(
      screen.getByRole("heading", { name: "Pull earlier context forward" })
    ).toBeInTheDocument()
    expect(screen.getByText("Search")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Open search" }))
    expect(mocks.requestSearch).toHaveBeenCalledTimes(1)
  })

  it("hands a tour prompt to the real composer without auto-submitting", async () => {
    render(() => <V2ThreadEmptyState />)

    fireEvent.click(screen.getByRole("button", { name: "Use this prompt" }))

    expect(mocks.setMessage).toHaveBeenCalledWith(
      "Help me plan the next steps for what I am working on."
    )
    expect(mocks.requestMainAgent).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(mocks.focusMainInput).toHaveBeenCalledTimes(1))
  })

  it("keeps Skip reversible within the empty conversation", () => {
    render(() => <V2ThreadEmptyState />)

    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }))
    expect(
      screen.getByRole("heading", { name: "What should Ditto work on?" })
    ).toBeInTheDocument()
    expect(screen.getByTestId("ditto-pixel-water-grid")).toHaveAttribute(
      "aria-hidden",
      "true"
    )

    fireEvent.click(
      screen.getByRole("button", { name: "Show the product tour" })
    )
    expect(
      screen.getByRole("heading", { name: "Start with the work, not setup" })
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId("ditto-pixel-water-grid")
    ).not.toBeInTheDocument()
  })
})
