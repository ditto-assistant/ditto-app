/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioActionProposalResponse } from "@/api/composio"
import { DittoHTTPError } from "@/types/errors"

// Right before a held app action runs, the server compares it with its card
// (DITTO-4686). If it differs, nothing runs and the same card opens again.

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/api/composio", () => ({
  getComposioActionProposal: mocks.get,
  approveComposioActionProposal: mocks.approve,
  editComposioActionDraft: vi.fn(),
  denyComposioActionProposal: mocks.deny,
}))

import { ComposioActionApprovalCard } from "./ComposioActionApprovalCard"

const ID = "4fe876a5-485a-4fa8-b771-b9c1570f2832"

const row = (
  extra: Partial<ComposioActionProposalResponse> = {}
): ComposioActionProposalResponse => ({
  proposalId: ID,
  status: "pending",
  toolkitSlug: "notes",
  appName: "Notes",
  toolSlug: "NOTES_DELETE",
  actionName: "Delete note",
  arguments: { id: "first" },
  expiresAt: "2126-11-03T03:46:31Z",
  createdAt: "2026-11-03T03:16:31Z",
  shownMark: "mark-1",
  ...extra,
})

const reopened = (extra: Partial<ComposioActionProposalResponse> = {}) =>
  row({
    shownMark: "mark-2",
    note: "the server's own words",
    noteCode: "tool_approval_tool_changed",
    toolDescription: "Delete all\u202E notes",
    ...extra,
  })

const refused = (code: string, status = 412) => ({
  ok: undefined,
  err: new DittoHTTPError(status, "server text", { payload: { status, code } }),
})

const mount = () =>
  render(() => (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComposioActionApprovalCard
        proposal={{
          kind: "composio_action_proposal",
          proposalId: ID,
          status: "awaiting_confirmation",
          message: "",
          spec: {
            proposalId: ID,
            appName: "Notes",
            toolkitSlug: "notes",
            actionName: "Delete note",
            toolSlug: "NOTES_DELETE",
            arguments: { id: "from the chat" },
            expiresAt: "2126-11-03T03:46:31Z",
          },
        }}
      />
    </QueryClientProvider>
  ))

const approve = () => screen.getByRole("button", { name: "Approve" })
const CHANGED =
  "This tool has changed since the card appeared. Nothing was run. Please check it again."

describe("a held app action that is not what its card showed", () => {
  beforeEach(() => {
    mocks.get.mockReset()
    mocks.approve.mockReset()
    mocks.deny.mockReset()
  })

  it("approves with the mark of the row on the screen, and shows what will run", async () => {
    mocks.get.mockResolvedValue({ ok: row() })
    mocks.approve.mockResolvedValue({ ok: row({ status: "approved" }) })
    mount()
    await screen.findByText(/"id": "first"/)
    expect(screen.queryByText(/from the chat/)).toBeNull()
    fireEvent.click(approve())
    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith(
        "u1",
        ID,
        expect.objectContaining({ shownMark: "mark-1" })
      )
    )
  })

  it("says why nothing ran, shows the action as it is now, and approves that", async () => {
    mocks.get.mockResolvedValueOnce({ ok: row() })
    mocks.get.mockResolvedValue({
      ok: reopened({ arguments: { id: "second" } }),
    })
    mocks.approve.mockResolvedValueOnce(refused("tool_approval_tool_changed"))
    mocks.approve.mockResolvedValue({ ok: row({ status: "approved" }) })
    mount()
    await screen.findByText(/"id": "first"/)
    approve().focus()
    const button = approve()
    fireEvent.click(button)
    // A browser takes the focus from a disabled button; jsdom does not.
    button.blur()
    const alert = await screen.findByText(CHANGED)
    expect(screen.getAllByRole("alert")).toHaveLength(1)
    expect(screen.queryByText(/server/)).toBeNull()
    expect(screen.getByText("Delete all notes")).toBeInTheDocument()
    expect(screen.getByText(/"id": "second"/)).toBeInTheDocument()
    await waitFor(() =>
      expect(alert.closest("[data-composio-action-notice]")).toBe(
        document.activeElement
      )
    )
    fireEvent.click(approve())
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(2))
    expect(mocks.approve.mock.calls[1]![2]).toMatchObject({
      shownMark: "mark-2",
    })
  })

  it("offers no Approve while the current action is not on the screen", async () => {
    mocks.get.mockResolvedValueOnce({ ok: reopened({ shownMark: undefined }) })
    mocks.get.mockResolvedValue({ ok: reopened() })
    mount()
    await screen.findByText(CHANGED)
    expect(approve()).toBeDisabled()
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Reload" }))
    await waitFor(() => expect(approve()).toBeEnabled())
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
  })

  it("does not take a refused mark for the current action", async () => {
    mocks.get.mockResolvedValue({ ok: row() })
    mocks.approve.mockResolvedValue(refused("tool_approval_tool_changed"))
    mount()
    await screen.findByText(/"id": "first"/)
    fireEvent.click(approve())
    await screen.findByText(CHANGED)
    expect(approve()).toBeDisabled()
    expect(mocks.approve).toHaveBeenCalledTimes(1)
  })

  it("can be tried again when the action could not be checked", async () => {
    mocks.get.mockResolvedValue({ ok: row() })
    mocks.approve.mockResolvedValue(
      refused("tool_approval_tool_unchecked", 503)
    )
    mount()
    await screen.findByText(/"id": "first"/)
    fireEvent.click(approve())
    await screen.findByText(
      "Couldn't check this tool right now. Nothing was run. You can try again in a moment."
    )
    expect(approve()).toBeEnabled()
  })

  it("words every code itself", async () => {
    for (const [noteCode, text] of [
      ["tool_approval_arguments_changed", /filled in a detail/],
      ["tool_approval_check_again", /checks a tool once more/],
      ["something_newer", /wasn't run and is open again/],
    ] as const) {
      mocks.get.mockResolvedValue({ ok: reopened({ noteCode }) })
      const card = mount()
      await screen.findByText(text)
      expect(screen.queryByText(/server's own words/)).toBeNull()
      card.unmount()
      flush()
    }
  })

  it("says why a card closed without running", async () => {
    for (const [noteCode, text] of [
      ["tool_approval_action_gone", /no longer available/],
      ["tool_approval_tool_keeps_changing", /keeps changing/],
      ["tool_approval_call_differs", /no longer matches its card/],
    ] as const) {
      mocks.get.mockResolvedValue({
        ok: row({ status: "failed", noteCode, error: "server text" }),
      })
      const card = mount()
      await screen.findByText(text)
      expect(screen.queryByText("server text")).toBeNull()
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
      card.unmount()
      flush()
    }
  })
})
