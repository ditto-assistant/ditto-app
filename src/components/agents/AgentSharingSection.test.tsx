import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, expect, it, vi } from "vitest"
import { AgentSharingSection } from "./AgentSharingSection"

const share = vi.fn(async () => ({}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/api/agentShares", () => ({
  getSharedAgentForThread: () => undefined,
}))
vi.mock("@/hooks/useAgentShares", () => ({
  useAgentShares: () => ({ data: { shares: [], invites: [] } }),
  useShareAgentMutation: () => ({ mutate: share, isPending: false }),
  useUnshareAgentMutation: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))

beforeEach(() => {
  share.mockClear()
})

function renderEditor() {
  const save = vi.fn()
  render(() => (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <AgentSharingSection agentId="research" />
      <button type="submit">Save draft</button>
    </form>
  ))
  const input = screen.getByRole("textbox", {
    name: "Person's @username or email",
  })
  fireEvent.input(input, { target: { value: " @fixture " } })
  flush()
  return { save, input }
}

it("shares once without submitting the surrounding agent editor", () => {
  const { save } = renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Share" }))
  expect(share).toHaveBeenCalledTimes(1)
  expect(share).toHaveBeenCalledWith({
    agentId: "research",
    target: "@fixture",
  })
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }))
  expect(save).toHaveBeenCalledTimes(1)
  expect(share).toHaveBeenCalledTimes(1)
})

it("reserves Enter for sharing and lets the IME complete without sharing", () => {
  const { save, input } = renderEditor()
  expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(
    true
  )
  // The browser can submit the outer form unless this keydown is canceled.
  expect(
    fireEvent.keyDown(input, { key: "Enter", isComposing: false, keyCode: 229 })
  ).toBe(false)
  expect(share).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false)
  expect(share).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
})
