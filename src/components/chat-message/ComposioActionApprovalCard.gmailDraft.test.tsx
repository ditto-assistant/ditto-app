import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioActionProposalResponse } from "@/api/composio"
import { FLAG_GMAIL_SEND_DRAFT_REVIEW } from "@/api/features"
import { featuresQueryKey } from "@/hooks/useFeatures"
import {
  clearHydratedChatCardStates,
  composioActionCardKey,
  hydrateChatCardStates,
} from "@/lib/chatCardState"
import { clearAllGenUIDrafts } from "@/lib/genUIDrafts"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  editDraft: vi.fn(),
  deny: vi.fn(),
  contacts: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/api/composio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/composio")>()
  return {
    ...actual,
    getComposioActionProposal: mocks.get,
    approveComposioActionProposal: mocks.approve,
    editComposioActionDraft: mocks.editDraft,
    denyComposioActionProposal: mocks.deny,
  }
})
vi.mock("@/api/approvalContacts", () => ({
  searchApprovalContacts: mocks.contacts,
}))

import { ComposioActionApprovalCard } from "./ComposioActionApprovalCard"
import { type ComposioActionProposal } from "./composioActionApprovalCardProtocol"

const ID = "4fe876a5-485a-4fa8-b771-b9c1570f2832"
const DRAFT_ID = "r-draft-100"
const later = () => new Date(Date.now() + 10 * 60_000).toISOString()

const draftEnvelope = (): ComposioActionProposal => ({
  kind: "composio_action_proposal",
  proposalId: ID,
  status: "awaiting_confirmation",
  message: "",
  spec: {
    proposalId: ID,
    appName: "Gmail",
    toolkitSlug: "gmail",
    actionName: "Send Draft",
    toolSlug: "GMAIL_SEND_DRAFT",
    account: "ca_gmail_1",
    arguments: { draft_id: DRAFT_ID, user_id: "me" },
    expiresAt: later(),
  },
})

const gmailEnvelope = (
  toolSlug: "GMAIL_SEND_EMAIL" | "GMAIL_REPLY_TO_THREAD",
  proposalId = ID
): ComposioActionProposal => ({
  kind: "composio_action_proposal",
  proposalId,
  status: "awaiting_confirmation",
  message: "",
  spec: {
    proposalId,
    appName: "Gmail",
    toolkitSlug: "gmail",
    actionName: toolSlug === "GMAIL_SEND_EMAIL" ? "Send Email" : "Reply",
    toolSlug,
    account: "ca_gmail_1",
    arguments:
      toolSlug === "GMAIL_SEND_EMAIL"
        ? {
            recipient_email: "recipient@example.com",
            subject: "Direct subject",
            body: "Direct body",
          }
        : {
            thread_id: "t-1",
            recipient_email: "recipient@example.com",
            message_body: "Reply body",
          },
    expiresAt: later(),
  },
})

const gmailDraftResponse = (
  status: ComposioActionProposalResponse["status"] = "pending",
  presentation: Partial<
    NonNullable<ComposioActionProposalResponse["presentation"]>
  > = {},
  result?: unknown
): ComposioActionProposalResponse => ({
  proposalId: ID,
  status,
  toolkitSlug: "gmail",
  appName: "Gmail",
  toolSlug: "GMAIL_SEND_DRAFT",
  actionName: "Send Draft",
  account: "ca_gmail_1",
  arguments: { draft_id: DRAFT_ID, user_id: "me" },
  result,
  expiresAt: later(),
  createdAt: new Date().toISOString(),
  presentation: {
    kind: "email_send",
    provider: "gmail",
    sender: "sender@example.com",
    to: ["recipient@example.com"],
    cc: ["cc@example.com"],
    bcc: ["bcc@example.com"],
    subject: "Draft Subject",
    body: "Draft Body",
    bodyFormat: "text",
    hasSubject: true,
    toRequired: true,
    draftId: DRAFT_ID,
    draftVersion: "v-reviewed",
    editBeforeSend: true,
    editable: status === "pending",
    editableFields:
      status === "pending" ? ["to", "cc", "bcc", "subject", "body"] : [],
    ...presentation,
  },
})

const mount = (proposal: ComposioActionProposal, flagEnabled: boolean) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(featuresQueryKey("u1"), {
    features: { [FLAG_GMAIL_SEND_DRAFT_REVIEW]: flagEnabled },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ComposioActionApprovalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  clearHydratedChatCardStates()
  clearAllGenUIDrafts()
  sessionStorage.clear()
  mocks.contacts.mockResolvedValue({
    ok: { status: "ok", contacts: [] },
    err: undefined,
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  clearHydratedChatCardStates()
  clearAllGenUIDrafts()
})

describe("Gmail send-draft approval card", () => {
  it("keeps generic card behavior when gmail_send_draft_review flag is off", async () => {
    mocks.get.mockResolvedValue({
      ok: { ...gmailDraftResponse(), presentation: undefined },
      err: undefined,
    })
    mount(draftEnvelope(), false)
    await screen.findByRole("button", { name: /^approve$/i })
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
  })

  it("shows recipients, subject, body, and Draft ID in Details when flag is on", async () => {
    mocks.get.mockResolvedValue({ ok: gmailDraftResponse(), err: undefined })
    const view = mount(draftEnvelope(), true)

    await screen.findByRole("heading", { name: "Draft Subject" })
    expect(screen.getByText("sender@example.com")).toBeVisible()
    expect(screen.getByText("recipient@example.com")).toBeVisible()
    expect(screen.getByText("cc@example.com")).toBeVisible()
    expect(screen.getByText("bcc@example.com")).toBeVisible()
    expect(screen.getByLabelText("Subject")).toHaveValue("Draft Subject")
    expect(screen.getByLabelText("Email message")).toHaveValue("Draft Body")

    const details = view.container.querySelector("[data-email-draft-details]")
    expect(details).not.toBeNull()
    expect(
      view.container.querySelector("[data-email-draft-id]")?.textContent
    ).toBe(DRAFT_ID)
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
  })

  it("blocks Approve and Send when draft fetch fails", async () => {
    mocks.get.mockResolvedValue({
      ok: gmailDraftResponse("pending", {
        to: [],
        cc: [],
        bcc: [],
        subject: "",
        body: "",
        draftFetchFailed: true,
        recipientUnknown: true,
        editable: false,
        editableFields: [],
      }),
      err: undefined,
    })
    mount(draftEnvelope(), true)

    await screen.findByText(/couldn't load this Gmail draft/i)
    expect(screen.queryByRole("button", { name: /^send$/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull()
    expect(screen.getByRole("button", { name: /check again/i })).toBeVisible()
    expect(screen.getByRole("button", { name: /don't send/i })).toBeEnabled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it("updates the draft in place without sending and requires a separate Send approval", async () => {
    mocks.get.mockResolvedValue({ ok: gmailDraftResponse(), err: undefined })
    mocks.editDraft.mockResolvedValue({
      ok: gmailDraftResponse("pending", {
        to: ["recipient@example.com", "added@example.com"],
        subject: "Updated Subject",
        body: "Updated Body",
      }),
      err: undefined,
    })
    mocks.approve.mockResolvedValue({
      ok: gmailDraftResponse(
        "approved",
        {
          to: ["recipient@example.com", "added@example.com"],
          subject: "Updated Subject",
          body: "Updated Body",
          editable: false,
          editableFields: [],
        },
        { id: "sent-msg-1" }
      ),
      err: undefined,
    })

    const view = mount(draftEnvelope(), true)
    await screen.findByRole("heading", { name: "Draft Subject" })

    // Edit To, Subject, and Body on the card.
    const toInput = screen.getByRole("combobox", { name: /add to to/i })
    fireEvent.input(toInput, { target: { value: "added@example.com" } })
    fireEvent.keyDown(toInput, { key: "Enter" })
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Updated Subject" },
    })
    fireEvent.input(screen.getByLabelText("Email message"), {
      target: { value: "Updated Body" },
    })
    flush()

    // While unsaved edits exist, Send is disabled and Save draft is enabled.
    const sendBtn = screen.getByRole("button", { name: /^send$/i })
    expect(sendBtn).toBeDisabled()
    expect(
      view.container.querySelector('[data-tool-approval-kind="email"]')
    ).not.toBeNull()

    // Save draft calls edit-draft (GMAIL_UPDATE_DRAFT) and never approves/sends.
    const saveBtn = screen.getByRole("button", { name: /save draft/i })
    expect(saveBtn).toBeEnabled()
    fireEvent.click(saveBtn)
    flush()

    await screen.findByText(
      /Draft updated\. Review and click Send to approve\./
    )
    expect(mocks.editDraft).toHaveBeenCalledTimes(1)
    expect(mocks.editDraft).toHaveBeenCalledWith("u1", ID, {
      to: ["recipient@example.com", "added@example.com"],
      subject: "Updated Subject",
      body: "Updated Body",
    })
    expect(mocks.approve).not.toHaveBeenCalled()

    // Send is now enabled for a separate approval click with no inline edits.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    flush()

    await screen.findByText(/Sent from sender@example\.com/)
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    expect(mocks.approve).toHaveBeenCalledWith(
      "u1",
      ID,
      expect.objectContaining({ edits: undefined, draftVersion: "v-reviewed" })
    )
  })

  it("keeps user edits and reports an error when Save draft fails without sending", async () => {
    mocks.get.mockResolvedValue({ ok: gmailDraftResponse(), err: undefined })
    mocks.editDraft.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(400, "bad", {
        payload: { status: 400, code: "approval_draft_unavailable" },
      }),
    })

    mount(draftEnvelope(), true)
    await screen.findByRole("heading", { name: "Draft Subject" })

    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Edited Subject" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /save draft/i }))
    flush()

    await screen.findByText(/your edits weren't saved/i)
    expect(screen.getByLabelText("Subject")).toHaveValue("Edited Subject")
    expect(mocks.approve).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
  })

  it("handles rejected draft-save promises, locks fields while saving, and fences sibling cards", async () => {
    mocks.get.mockResolvedValue({
      ok: gmailDraftResponse("pending"),
      err: undefined,
    })
    let rejectSave!: (reason?: unknown) => void
    mocks.editDraft.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSave = reject
        })
    )

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(featuresQueryKey("u1"), {
      features: { [FLAG_GMAIL_SEND_DRAFT_REVIEW]: true },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComposioActionApprovalCard proposal={draftEnvelope()} />
        <ComposioActionApprovalCard proposal={draftEnvelope()} />
      </QueryClientProvider>
    ))

    const subjects = await screen.findAllByLabelText("Subject")
    expect(subjects).toHaveLength(2)

    fireEvent.input(subjects[0]!, {
      target: { value: "In-Flight Subject" },
    })
    flush()

    const saveButtons = screen.getAllByRole("button", { name: /save draft/i })
    fireEvent.click(saveButtons[0]!)
    flush()

    // While the save is in flight, fields lock (no editable subject input) and
    // neither card can approve/send.
    await waitFor(() => expect(mocks.editDraft).toHaveBeenCalledTimes(1))
    expect(screen.queryAllByLabelText("Subject")).toHaveLength(0)
    for (const btn of screen.getAllByRole("button", { name: /^send$/i })) {
      expect(btn).toBeDisabled()
    }

    rejectSave(new Error("network down"))
    const errors = await screen.findAllByText(
      /Couldn't update this draft\. Your changes are kept/i
    )
    expect(errors.length).toBeGreaterThan(0)
    expect(mocks.approve).not.toHaveBeenCalled()
    expect(screen.getAllByLabelText("Subject")[0]).toHaveValue(
      "In-Flight Subject"
    )
  })

  it("routes Cmd+Enter with unsaved edits to save draft and never sends", async () => {
    mocks.get.mockResolvedValue({
      ok: gmailDraftResponse("pending"),
      err: undefined,
    })
    mocks.editDraft.mockResolvedValue({
      ok: gmailDraftResponse("pending", { subject: "Saved via Shortcut" }),
      err: undefined,
    })

    mount(draftEnvelope(), true)
    const subjectInput = await screen.findByLabelText("Subject")
    fireEvent.input(subjectInput, {
      target: { value: "Saved via Shortcut" },
    })
    flush()

    fireEvent.keyDown(subjectInput, { key: "Enter", metaKey: true })
    flush()

    await waitFor(() =>
      expect(mocks.editDraft).toHaveBeenCalledWith("u1", ID, {
        subject: "Saved via Shortcut",
      })
    )
    await screen.findByText(
      /Draft updated\. Review and click Send to approve\./
    )
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it("retries hydrated Gmail drafts whose hydrated presentation had draftFetchFailed", async () => {
    const recoveredId = "6c9d2b54-8a42-4c6e-9c71-22a0d3877b41"
    const failedHydrated = {
      ...gmailDraftResponse("pending", {
        to: [],
        cc: [],
        bcc: [],
        subject: "",
        body: "",
        editable: false,
        editableFields: [],
        recipientUnknown: true,
        draftFetchFailed: true,
      }),
      proposalId: recoveredId,
    }
    mocks.get.mockResolvedValue({
      ok: {
        ...gmailDraftResponse("pending", { subject: "Recovered Draft" }),
        proposalId: recoveredId,
      },
      err: undefined,
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(featuresQueryKey("u1"), {
      features: { [FLAG_GMAIL_SEND_DRAFT_REVIEW]: true },
    })
    hydrateChatCardStates(client, "u1", {
      [composioActionCardKey(recoveredId)]: {
        cardKey: composioActionCardKey(recoveredId),
        kind: "composio_action_proposal",
        cardId: recoveredId,
        status: "pending",
        updatedAt: new Date().toISOString(),
        composioAction: failedHydrated,
      },
    })

    render(() => (
      <QueryClientProvider client={client}>
        <ComposioActionApprovalCard
          proposal={{
            ...draftEnvelope(),
            proposalId: recoveredId,
            spec: { ...draftEnvelope().spec, proposalId: recoveredId },
          }}
        />
      </QueryClientProvider>
    ))

    await screen.findByRole("heading", { name: "Recovered Draft" })
    expect(mocks.get).toHaveBeenCalledWith("u1", recoveredId)
  })

  it("does not repeat a failed hydrated recovery GET on remount", async () => {
    const recoveredId = "7d1e3c65-9b53-4d7f-8d82-33b1e4988c52"
    const failedPresentation = {
      to: [],
      cc: [],
      bcc: [],
      subject: "",
      body: "",
      editable: false,
      editableFields: [],
      recipientUnknown: true,
      draftFetchFailed: true,
    }
    const failed = {
      ...gmailDraftResponse("pending", failedPresentation),
      proposalId: recoveredId,
    }
    mocks.get.mockResolvedValue({ ok: failed, err: undefined })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(featuresQueryKey("u1"), {
      features: { [FLAG_GMAIL_SEND_DRAFT_REVIEW]: true },
    })
    hydrateChatCardStates(client, "u1", {
      [composioActionCardKey(recoveredId)]: {
        cardKey: composioActionCardKey(recoveredId),
        kind: "composio_action_proposal",
        cardId: recoveredId,
        status: "pending",
        updatedAt: "2026-12-09T00:00:00.000Z",
        composioAction: failed,
      },
    })
    const card = () => (
      <QueryClientProvider client={client}>
        <ComposioActionApprovalCard
          proposal={{
            ...draftEnvelope(),
            proposalId: recoveredId,
            spec: { ...draftEnvelope().spec, proposalId: recoveredId },
          }}
        />
      </QueryClientProvider>
    )

    render(card)
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1))
    await screen.findByText(/couldn't load this Gmail draft/i)
    cleanup()

    render(card)
    await screen.findByText(/couldn't load this Gmail draft/i)
    // The remounted card's proposal query is disabled for this revision, so
    // it cannot refetch on mount (an enabled one with staleTime 0 would).
    const proposalQuery = () =>
      client
        .getQueryCache()
        .findAll()
        .find(
          (q) =>
            q.getObserversCount() > 0 &&
            JSON.stringify(q.queryKey).includes(recoveredId)
        )
    await waitFor(() => expect(proposalQuery()?.isDisabled()).toBe(true))
    expect(mocks.get).toHaveBeenCalledTimes(1)

    // Check again is still the explicit retry.
    fireEvent.click(screen.getByRole("button", { name: /check again/i }))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
  })

  it("sends only the reviewed draft version and refetches when the draft changed", async () => {
    mocks.get.mockResolvedValueOnce({
      ok: gmailDraftResponse("pending", { draftVersion: "v-shown" }),
      err: undefined,
    })
    mocks.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(400, "changed", {
        payload: { status: 400, code: "approval_draft_changed" },
      }),
    })
    // What the draft holds now: an agent changed it after the card loaded.
    mocks.get.mockResolvedValue({
      ok: gmailDraftResponse("pending", {
        subject: "Changed by an agent",
        draftVersion: "v-changed",
      }),
      err: undefined,
    })

    mount(draftEnvelope(), true)
    await screen.findByRole("heading", { name: "Draft Subject" })
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    flush()

    await screen.findByText(
      "This draft changed since you opened it. Review it again before sending."
    )
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    expect(mocks.approve).toHaveBeenCalledWith(
      "u1",
      ID,
      expect.objectContaining({ edits: undefined, draftVersion: "v-shown" })
    )
    // The card now shows the new content for review; nothing was sent.
    await screen.findByRole("heading", { name: "Changed by an agent" })
    expect(screen.queryByText(/Sent from/)).toBeNull()
  })

  it("leaves GMAIL_SEND_EMAIL and GMAIL_REPLY_TO_THREAD cards unchanged", async () => {
    mocks.get.mockResolvedValue({
      ok: {
        ...gmailDraftResponse("pending", {
          draftId: undefined,
          editBeforeSend: false,
          toRequired: false,
          subject: "Direct subject",
          body: "Direct body",
        }),
        toolSlug: "GMAIL_SEND_EMAIL",
        actionName: "Send Email",
      },
      err: undefined,
    })
    mocks.approve.mockResolvedValue({
      ok: {
        ...gmailDraftResponse("approved", {
          draftId: undefined,
          editBeforeSend: false,
          editable: false,
          editableFields: [],
        }),
        toolSlug: "GMAIL_SEND_EMAIL",
        result: { id: "sent-direct-1" },
      },
      err: undefined,
    })

    const first = mount(gmailEnvelope("GMAIL_SEND_EMAIL"), true)
    await screen.findByRole("heading", { name: "Direct subject" })
    expect(
      first.container.querySelector("[data-email-draft-details]")
    ).toBeNull()
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Edited Direct" },
    })
    flush()
    expect(screen.queryByRole("button", { name: /save draft/i })).toBeNull()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    flush()
    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith("u1", ID, {
        shownMark: undefined,
        edits: { subject: "Edited Direct" },
        draftVersion: undefined,
      })
    )
    await screen.findByText(/Sent from sender@example\.com/)
    expect(mocks.editDraft).not.toHaveBeenCalled()
    first.unmount()

    const replyId = "9f10b724-39e2-4f93-8b6e-2937c6d45120"
    mocks.approve.mockReset()
    mocks.get.mockResolvedValue({
      ok: {
        ...gmailDraftResponse("pending", {
          draftId: undefined,
          editBeforeSend: false,
          hasSubject: false,
          isReply: true,
          reply: "thread",
          subject: "",
          body: "Reply body",
          editableFields: ["to", "cc", "bcc", "body"],
        }),
        proposalId: replyId,
        toolSlug: "GMAIL_REPLY_TO_THREAD",
        actionName: "Reply",
      },
      err: undefined,
    })
    const second = mount(gmailEnvelope("GMAIL_REPLY_TO_THREAD", replyId), true)
    await screen.findByText("Reply in the same conversation")
    expect(
      second.container.querySelector("[data-email-draft-details]")
    ).toBeNull()
    expect(screen.queryByRole("button", { name: /save draft/i })).toBeNull()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
  })

  it("saves no draft while the current action is not on the screen", async () => {
    mocks.get.mockResolvedValue({
      ok: { ...gmailDraftResponse(), noteCode: "tool_approval_tool_changed" },
      err: undefined,
    })
    mount(draftEnvelope(), true)
    await screen.findByText(/This tool has changed/)
    fireEvent.input(screen.getByLabelText("Subject"), {
      target: { value: "Edited" },
    })
    flush()
    expect(screen.getByRole("button", { name: /save draft/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
    expect(mocks.editDraft).not.toHaveBeenCalled()
  })
})
