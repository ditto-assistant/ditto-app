import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { AgentSharingSection } from "./AgentSharingSection"

const { share, unshare, toastSuccess, notifyError, list } = vi.hoisted(() => ({
  share: vi.fn(async (): Promise<unknown> => ({})),
  unshare: vi.fn(async (): Promise<unknown> => ({ revoked: true })),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
  list: { shares: [] as unknown[], invites: [] as unknown[] },
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/api/agentShares", () => ({
  getSharedAgentForThread: () => undefined,
}))
vi.mock("@/hooks/useAgentShares", () => ({
  useAgentShares: () => ({ data: list, isSuccess: true }),
  useShareAgentMutation: () => ({ mutate: share, isPending: false }),
  useUnshareAgentMutation: () => ({ mutate: unshare }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: toastSuccess } }))
vi.mock("@/lib/errors", async (original) => ({
  ...(await original<typeof import("@/lib/errors")>()),
  notifyError,
}))

beforeEach(() => {
  vi.clearAllMocks()
  list.shares = []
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

const refusal = (status: number, code?: string) =>
  new DittoHTTPError(status, "raw server text", { payload: { code } })

const pressShare = () =>
  fireEvent.click(screen.getByRole("button", { name: "Share" }))

it("shows a failed share in the window, until the text changes (DITTO-5181)", async () => {
  share.mockRejectedValueOnce(refusal(500))
  const { input } = renderEditor()
  pressShare()
  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("Couldn't share this agent")
  expect(alert.textContent).not.toContain("raw server text")
  expect(notifyError).not.toHaveBeenCalled()
  expect((input as HTMLInputElement).value).toBe(" @fixture ")

  fireEvent.input(input, { target: { value: "@other" } })
  flush()
  expect(screen.queryByRole("alert")).toBeNull()
})

it.each([
  [404, "agent_share_target_not_found", "No one on Ditto has that username."],
  [429, "agent_share_rate_limited", "Try again in an hour."],
  [400, undefined, "Enter another person's @username or email address."],
])("says what to do after a %s", async (status, code, advice) => {
  share.mockRejectedValueOnce(refusal(status, code))
  renderEditor()
  pressShare()
  expect((await screen.findByRole("alert")).textContent).toContain(advice)
})

it("says in the window that an invite was sent", async () => {
  share.mockResolvedValueOnce({ invite: { email: "a@example.com" } })
  renderEditor()
  pressShare()
  expect((await screen.findByRole("status")).textContent).toContain(
    "Invited a@example.com to this agent"
  )
  expect(toastSuccess).not.toHaveBeenCalled()
})

it("shows a failed removal in the window, then that it worked", async () => {
  list.shares = [{ id: "s1", username: "sam", userUid: "u1" }]
  unshare.mockRejectedValueOnce(refusal(503))
  renderEditor()
  const revoke = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke access for @sam" })
    )
  revoke()
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Couldn't revoke access to this agent"
  )
  flush()
  revoke()
  expect((await screen.findByRole("status")).textContent).toContain(
    "Removed @sam from this agent"
  )
  expect(screen.queryByRole("alert")).toBeNull()
})
