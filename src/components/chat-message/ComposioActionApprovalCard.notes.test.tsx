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

import {
  ComposioActionApprovalCard,
  composioActionProposalQueryKey,
} from "./ComposioActionApprovalCard"
import { NOTICE_SETTLE_MS } from "./shownMarkGuard"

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

let client: QueryClient
/** A live update, as another window or the server causes it. */
const live = (next: ComposioActionProposalResponse) => {
  client.setQueryData(composioActionProposalQueryKey("u1", ID), next)
  flush()
}
const settled = () =>
  new Promise((resolve) => setTimeout(resolve, NOTICE_SETTLE_MS + 20))

const mount = (proposalId = ID) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(() => (
    <QueryClientProvider client={client}>
      <ComposioActionApprovalCard
        proposal={{
          kind: "composio_action_proposal",
          proposalId,
          status: "awaiting_confirmation",
          message: "",
          spec: {
            proposalId,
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
}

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
    await settled()
    fireEvent.click(approve())
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(2))
    expect(mocks.approve.mock.calls[1]![2]).toMatchObject({
      shownMark: "mark-2",
    })
  })

  it("stays locked from the click until the new state is on the screen", async () => {
    let answerApprove!: (value: unknown) => void
    let answerRead!: (value: unknown) => void
    mocks.get.mockResolvedValueOnce({ ok: row() })
    mocks.get.mockReturnValue(new Promise((done) => (answerRead = done)))
    mocks.approve.mockReturnValueOnce(
      new Promise((done) => (answerApprove = done))
    )
    mocks.approve.mockResolvedValue({ ok: row({ status: "approved" }) })
    mount()
    await screen.findByText(/"id": "first"/)
    const button = approve()
    const again = async () => {
      expect(button).toBeDisabled()
      fireEvent.click(button)
      await Promise.resolve()
      expect(mocks.approve).toHaveBeenCalledTimes(1)
    }
    fireEvent.click(button)
    flush()
    await again()
    // The live update with the changed action comes first, then the refusal.
    live(reopened())
    await again()
    answerApprove(refused("tool_approval_tool_changed"))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    await again()
    answerRead({ ok: reopened() })
    await screen.findByText(CHANGED)
    // The rest of a double click, right after the notice came.
    fireEvent.click(approve())
    await Promise.resolve()
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    await settled()
    fireEvent.click(approve())
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(2))
    expect(mocks.approve.mock.calls[1]![2]).toMatchObject({
      shownMark: "mark-2",
    })
  })

  it("offers nothing to approve before the server's row is there", async () => {
    let answer!: (value: unknown) => void
    mocks.get.mockReturnValueOnce(new Promise((done) => (answer = done)))
    mocks.get.mockResolvedValue({ ok: row() })
    mount()
    expect(approve()).toBeDisabled()
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled()
    fireEvent.click(approve())
    answer({ err: new Error("offline") })
    await screen.findByText("Couldn't load this request.")
    expect(screen.queryByText(/only if you tap Approve/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(approve()).toBeEnabled())
    expect(screen.queryByText("Couldn't load this request.")).toBeNull()
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it("keeps the reason and offers no Approve when the row can't be read again", async () => {
    mocks.get.mockResolvedValueOnce({ ok: row() })
    mocks.get.mockResolvedValueOnce({ err: new Error("offline") })
    mocks.get.mockResolvedValue({ ok: reopened() })
    mocks.approve.mockResolvedValue(refused("tool_approval_tool_changed"))
    mount()
    await screen.findByText(/"id": "first"/)
    fireEvent.click(approve())
    await screen.findByText(CHANGED)
    expect(screen.queryByText(/server text|offline/)).toBeNull()
    expect(approve()).toBeDisabled()
    await settled()
    fireEvent.click(approve())
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Reload" }))
    await waitFor(() => expect(approve()).toBeEnabled())
  })

  it("only shows the notice on the first click after a change from elsewhere", async () => {
    mocks.get.mockResolvedValue({ ok: row() })
    mocks.approve.mockResolvedValue({ ok: row({ status: "approved" }) })
    mount()
    await screen.findByText(/"id": "first"/)
    live(reopened())
    const notice = (await screen.findByText(CHANGED)).closest(
      "[data-composio-action-notice]"
    )
    fireEvent.click(approve())
    expect(mocks.approve).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(notice)
    await settled()
    fireEvent.click(approve())
    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith(
        "u1",
        ID,
        expect.objectContaining({ shownMark: "mark-2" })
      )
    )
  })

  it("opens the arguments when a detail was filled in", async () => {
    mocks.get.mockResolvedValue({
      ok: reopened({
        noteCode: "tool_approval_arguments_changed",
        arguments: { id: "filled in" },
      }),
    })
    mount()
    const shown = await screen.findByText(/"id": "filled in"/)
    expect(shown.closest("details")).toHaveAttribute("open")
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
      expect(screen.getByText("Closed")).toBeInTheDocument()
      expect(screen.getByText("Closed. Nothing was run.")).toBeInTheDocument()
      expect(card.container.textContent).not.toMatch(
        /Confirmation required|failed|will run only|before Ditto runs/
      )
      card.unmount()
      flush()
    }
  })

  it("neither offers nor denies a run whose outcome is unknown, on any copy", async () => {
    // Its own id: an unknown outcome stays known as long as the page is open.
    const id = "5b0f3d0e-0c4e-4b53-8f3e-6a1f0a6f1c11"
    const old = row({ proposalId: id })
    const unknown = /Please check before you ask for it again/
    const locked = async (copies: number) => {
      await waitFor(() =>
        expect(screen.getAllByText(unknown)).toHaveLength(copies)
      )
      for (const button of screen.queryAllByRole("button", {
        name: "Approve",
      })) {
        expect(button).toBeDisabled()
        fireEvent.click(button)
      }
      expect(mocks.approve).toHaveBeenCalledTimes(1)
      expect(document.body.textContent).not.toMatch(/Nothing was run/)
    }
    mocks.get.mockResolvedValue({ ok: old })
    mocks.approve.mockResolvedValue(
      refused("tool_approval_outcome_unknown", 504)
    )
    const first = mount(id)
    await screen.findByText(/"id": "first"/)
    fireEvent.click(approve())
    await locked(1)
    // An old copy of the row, read again later, changes nothing about that.
    client.setQueryData(composioActionProposalQueryKey("u1", id), old)
    flush()
    await settled()
    await locked(1)
    // Neither does another card for it, beside this one or in its place.
    mount(id)
    await locked(2)
    first.unmount()
    flush()
    await locked(1)
  })

  it("goes by the row when that says that the outcome is unknown", async () => {
    mocks.get.mockResolvedValue({
      ok: row({ noteCode: "tool_approval_outcome_unknown" }),
    })
    mount("5b0f3d0e-0c4e-4b53-8f3e-6a1f0a6f1c12")
    await screen.findByText(/Please check before you ask for it again/)
    expect(approve()).toBeDisabled()
    expect(document.body.textContent).not.toMatch(/Nothing was run/)
  })

  it("gives the outcome the focus when its own approval closed the card", async () => {
    mocks.get.mockResolvedValue({ ok: row() })
    mocks.approve.mockResolvedValue({
      ok: row({ status: "failed", noteCode: "tool_approval_call_differs" }),
    })
    mount()
    await screen.findByText(/"id": "first"/)
    fireEvent.click(approve())
    const closed = await screen.findByText("Closed. Nothing was run.")
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body)
      expect(document.activeElement).toContainElement(closed)
    })
  })

  it("finds the notice in the card that is on the page when the answer comes", async () => {
    let answerRead!: (value: unknown) => void
    mocks.get.mockResolvedValueOnce({ ok: row() })
    mocks.get.mockReturnValue(new Promise((done) => (answerRead = done)))
    mocks.approve.mockResolvedValue(refused("tool_approval_tool_changed"))
    const { container } = mount()
    await screen.findByText(/"id": "first"/)
    approve().focus()
    const button = approve()
    fireEvent.click(button)
    button.blur()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    // The message is drawn again: another element for the same card.
    const old = container.querySelector("[data-composio-action-proposal]")!
    const next = document.createElement("div")
    next.setAttribute("data-composio-action-proposal", ID)
    old.replaceWith(next)
    next.append(...Array.from(old.childNodes))
    answerRead({ ok: reopened() })
    const alert = await screen.findByText(CHANGED)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        alert.closest("[data-composio-action-notice]")
      )
    )
  })
})
