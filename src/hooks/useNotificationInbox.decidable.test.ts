import { describe, expect, it } from "vitest"
import { InboxRowSchema } from "@/api/notifications"
import type { ToolApproval } from "@/api/toolApprovals"
import { useT } from "@/i18n"
import { queryClient } from "@/lib/queryClient"
import {
  canDismissNotification,
  needsYou,
} from "@/components/notifications/notificationList"
import {
  closeListedApproval,
  decidableApprovalsKey,
  inboxEntries,
  isDecidableApproval,
} from "@/hooks/useNotificationInbox"

// When a notification row is still answerable.
//
// The bug: a durable notification is written ONCE, when the call parks, and
// nothing rewrites it when the approval is decided. So the pane kept offering
// Allow and "Don't run" on approvals that were already applied — after the
// decision, and again after a full reload — and on approvals a colleague had
// answered in the console. Clicking one produced a 409.
//
// Answerability is therefore the intersection of the inbox with the server's
// open queue (`GET /api/v5/tool-approvals`, which returns the pending rows the
// CALLER may decide). Every case here fails on the previous implementation,
// which set approvalId from `row.resourceType === "tool_approval"` alone.

type Row = Parameters<typeof isDecidableApproval>[0]

const approvalRow = (id: string): Row =>
  ({ resourceType: "tool_approval", resourceId: id }) as Row

describe("isDecidableApproval", () => {
  it("is answerable while the server still lists it as open", () => {
    expect(isDecidableApproval(approvalRow("a1"), new Set(["a1"]))).toBe(true)
  })

  it("is NOT answerable once decided here — the row outlives the decision", () => {
    expect(isDecidableApproval(approvalRow("a1"), new Set())).toBe(false)
  })

  it("is NOT answerable when someone else decided it elsewhere", () => {
    // The console or the CLI answered it; this client only learns by asking.
    expect(isDecidableApproval(approvalRow("a1"), new Set(["a2"]))).toBe(false)
  })

  it("is NOT answerable before the open set resolves", () => {
    // A button that appears and then 409s is worse than one that appears a
    // moment later.
    expect(isDecidableApproval(approvalRow("a1"), null)).toBe(false)
  })

  it("is NOT answerable when the caller may read but not decide", () => {
    // The server's queue is scoped to what the caller can answer, so a member
    // who merely triggered the call gets an empty set and no buttons — the same
    // refusal the API would give them, made visible before they click.
    expect(isDecidableApproval(approvalRow("a1"), new Set())).toBe(false)
  })

  it("ignores rows that are not approvals", () => {
    const turn = { resourceType: "agent_job", resourceId: "j1" } as Row
    expect(isDecidableApproval(turn, new Set(["j1"]))).toBe(false)
  })

  it("ignores an approval row with no id to answer", () => {
    const broken = { resourceType: "tool_approval", resourceId: "" } as Row
    expect(isDecidableApproval(broken, new Set([""]))).toBe(false)
  })
})

describe("Needs you projection", () => {
  const t = useT()
  const question = InboxRowSchema.parse({
    id: "pending:run:step",
    type: "workflow_needs_you",
    resourceType: "recipe_run",
    resourceId: "run",
    actionable: true,
    read: true,
    stepRunId: "step",
    kgId: "user_memories_person",
    agentId: "origin",
    metadata: { recipeId: "recipe", pairId: "pair", href: "/chat/origin" },
  })

  it("uses only the verified route for the waiting step, even if already read", () => {
    const [current, deleted, history, next] = inboxEntries(
      [
        question,
        {
          ...question,
          id: "deleted",
          metadata: { recipeId: "recipe", href: "/chat/deleted" },
        },
        { ...question, id: "old", actionable: undefined },
        { ...question, id: "next", resourceId: "another", stepRunId: "step2" },
      ],
      "person",
      [],
      t
    )
    expect(current.thread).toEqual({ graphId: "", sessionId: "origin" })
    expect(current.workflowQuestion).toEqual({
      recipeId: "recipe",
      runId: "run",
      stepRunId: "step",
      pairId: "pair",
    })
    expect(needsYou(current)).toBe(true)
    expect(canDismissNotification(current)).toBe(false)
    expect(deleted.thread).toBeUndefined()
    expect(deleted.href).toBe("/ai/workflows?r=recipe&run=run")
    expect(deleted.workflowQuestion?.stepRunId).toBe("step")
    expect(history.thread).toBeUndefined()
    expect(history.workflowQuestion).toBeUndefined()
    expect(needsYou(history)).toBe(false)
    expect(next.workflowQuestion).toMatchObject({
      runId: "another",
      stepRunId: "step2",
    })
  })

  it("stops asking once a request is over, but not while that is unknown", () => {
    const row = InboxRowSchema.parse({
      id: "approval-alert",
      type: "tool_approval_requested",
      resourceType: "tool_approval",
      resourceId: "flag",
      title: "Approval needed: backroom: update feature flag",
      body: "backroom_update_feature_flag was called through one of your endpoints and can change or delete things, so it is waiting for you. It has not run.",
    })
    const pending = {
      id: "flag",
      status: "pending",
      toolName: "backroom_update_feature_flag",
    } as ToolApproval

    const [settled] = inboxEntries([row], "person", [], t)
    expect(settled).toMatchObject({
      title: "backroom: update feature flag",
      body: "This request was already decided or has expired.",
    })
    const described = { ...row, body: "Click New Note in Notes on MacBook" }
    expect(inboxEntries([described], "person", [], t)[0].body).toBe(
      described.body
    )
    for (const approvals of [undefined, [pending]]) {
      const [waiting] = inboxEntries([row], "person", approvals, t)
      expect(waiting).toMatchObject({ title: row.title, body: row.body })
    }
  })

  it("says why a call is open again, and has the mark of any other", () => {
    const row = InboxRowSchema.parse({
      id: "approval-alert",
      type: "tool_approval_requested",
      resourceType: "tool_approval",
      resourceId: "reopened",
      body: "Create note",
      kgId: "space",
      agentId: "agent",
      actionable: true,
    })
    const approval = {
      id: "reopened",
      status: "pending",
      surface: "chat",
      toolName: "notes__create_note",
      note: "server sentence",
      noteCode: "tool_approval_tool_address_changed",
      shownMark: "mark-2",
    } as ToolApproval
    const [reopened, plain, closed, elsewhere] = inboxEntries(
      [
        row,
        { ...row, id: "plain-alert", resourceId: "plain" },
        { ...row, id: "closed-alert", resourceId: "closed" },
        { ...row, id: "elsewhere-alert", resourceId: "elsewhere", kgId: "" },
      ],
      "person",
      [
        approval,
        { ...approval, id: "elsewhere", surface: "inference_endpoint" },
        { ...approval, id: "plain", note: "", noteCode: "", shownMark: "mark" },
      ],
      useT()
    )
    expect(reopened.body).toBe(
      "This tool now runs at another address. Nothing was run. Please check it again."
    )
    // It is approved on its card, so there is no mark to send from here.
    expect(reopened).toMatchObject({
      approvalId: "reopened",
      approvedOnCardOnly: true,
      approvalChat: { graphId: "space", sessionId: "agent" },
    })
    expect(reopened.approvalMark).toBeUndefined()
    expect(plain).toMatchObject({ body: "Create note", approvalMark: "mark" })
    expect(plain.approvedOnCardOnly).toBeUndefined()
    expect(closed.approvalId).toBeUndefined()
    // Not in a chat, and a space that isn't named is not Main.
    expect(reopened.approvalInChat).toBe(true)
    expect(elsewhere.approvalInChat).toBe(false)
    expect(elsewhere.approvalChat).toBeUndefined()
  })

  const alert = (resourceId: string, more: object = {}) =>
    InboxRowSchema.parse({
      id: `alert-${resourceId}`,
      type: "tool_approval_requested",
      resourceType: "tool_approval",
      resourceId,
      body: "Create note",
      ...more,
    })
  const open = (id: string) =>
    ({ id, status: "pending", toolName: "create_note" }) as ToolApproval

  it("keeps saying why a request closed, to that person", () => {
    const listed = [...decidableApprovalsKey, "person"]
    queryClient.setQueryData(listed, [open("closed-1"), open("closed-2")])
    closeListedApproval(
      "closed-1",
      "tool_approval_tool_keeps_changing",
      "person"
    )
    // Its buttons don't come back before the list is read again.
    expect(queryClient.getQueryData(listed)).toEqual([open("closed-2")])
    queryClient.removeQueries({ queryKey: listed })

    const read = (uid: string, approvals: ToolApproval[]) =>
      inboxEntries(
        [alert("closed-1"), alert("closed-2")],
        uid,
        approvals,
        useT()
      )
    const [closed, other] = read("person", [])
    expect(closed.body).toMatch(/^This tool keeps changing/)
    expect(closed.approvalId).toBeUndefined()
    expect(other.body).toBe("Create note")
    expect(read("somebody-else", [])[0].body).toBe("Create note")
    // The server's word counts: listed as open, it can be decided.
    expect(read("person", [open("closed-1")])[0]).toMatchObject({
      approvalId: "closed-1",
      body: "Create note",
    })
  })

  it("says why a request closed only on its own alert", () => {
    closeListedApproval(
      "same-id",
      "tool_approval_tool_keeps_changing",
      "person"
    )
    const [other] = inboxEntries(
      [alert("same-id", { resourceType: "agent_job", type: "job_done" })],
      "person",
      [],
      useT()
    )
    expect(other.body).toBe("Create note")
  })

  it("leads to the chat the list names when the alert doesn't", () => {
    const chat = { graphId: "", sessionId: "chat-1" }
    const [plain, guessed] = inboxEntries(
      [alert("a"), alert("b", { kgId: "space" })],
      "person",
      [
        {
          ...open("a"),
          chat: { graphId: "user_memories_person", sessionId: "chat-1" },
        },
        { ...open("b"), chat: { graphId: "space", sessionId: "chat-2" } },
      ],
      useT()
    )
    expect(plain.approvalChat).toEqual(chat)
    // Also when the alert knows only the Space and guesses the chat.
    expect(guessed.approvalChat).toEqual({
      graphId: "space",
      sessionId: "chat-2",
    })
  })

  it("takes the person's own Main for Main, and no one else's", () => {
    const [own, other] = inboxEntries(
      [
        alert("own", { kgId: "user_memories_person", agentId: "chat-1" }),
        alert("other", { kgId: "user_memories_else", agentId: "" }),
      ],
      "person",
      [open("own"), open("other")],
      useT()
    )
    expect(own.approvalChat).toEqual({ graphId: "", sessionId: "chat-1" })
    expect(other.approvalChat).toEqual({
      graphId: "user_memories_else",
      sessionId: "main",
    })
  })

  it("exposes one decision per held call, retaining passkey and grant restrictions beyond the history page", () => {
    const row = InboxRowSchema.parse({
      id: "approval-alert",
      type: "tool_approval_requested",
      resourceType: "tool_approval",
      resourceId: "a",
      actionable: true,
    })
    const approval = {
      id: "a",
      status: "pending",
      toolName: "calendar.edit",
      requiresPasskey: true,
    } as ToolApproval
    const entries = inboxEntries(
      [
        row,
        { ...row, id: "duplicate" },
        { ...row, id: "not-decidable", resourceId: "b" },
        { ...row, id: "secondary", resourceId: "c" },
      ],
      "person",
      [
        approval,
        { ...approval, id: "c", status: "awaiting_confirmation" },
        {
          ...approval,
          id: "d",
          canGrantScoped: true,
          computerTargetApp: "Calendar",
        },
      ],
      t
    )
    expect(entries.filter(needsYou).map((entry) => entry.approvalId)).toEqual([
      "a",
      "d",
    ])
    expect(entries.at(-1)).toMatchObject({
      approvalRequiresPasskey: true,
      approvalTargetApp: "Calendar",
      approvalCanGrantScoped: true,
      read: true,
    })
    expect(
      inboxEntries([row], "person", undefined, t).filter(needsYou)
    ).toHaveLength(0)
    expect(inboxEntries([row], "person", [], t).filter(needsYou)).toHaveLength(
      0
    )
  })

  it("keeps routine activity and resolved requests in All", () => {
    const request = InboxRowSchema.parse({
      id: "friend",
      type: "friend_request",
    })
    const rows = inboxEntries(
      [
        request,
        { ...request, id: "live", actionable: true, read: true },
        { ...request, id: "finished", type: "workflow_run_finished" },
        { ...request, id: "draft", type: "workflow_draft_ready" },
      ],
      "person",
      [],
      t
    )
    expect(rows.filter(needsYou).map((entry) => entry.serverId)).toEqual([
      "live",
    ])
    expect(rows).toHaveLength(4)
  })
})

it("replaces old completion chat links with the exact run", () => {
  const rows = ["recipeId", "automationId"].map((key) =>
    InboxRowSchema.parse({
      id: key,
      type: "workflow_run_finished",
      resourceType: "recipe_run",
      resourceId: "run/9",
      agentId: "main",
      metadata: { [key]: "a+b", href: "/chat/main" },
    })
  )
  const entries = inboxEntries(rows, "person", [], useT())
  expect(entries.map((entry) => entry.href)).toEqual([
    "/settings/workflows?r=a%2Bb&run=run%2F9",
    "/settings/workflows?a=a%2Bb&run=run%2F9",
  ])
})
