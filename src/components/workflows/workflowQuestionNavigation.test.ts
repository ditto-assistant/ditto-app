import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { setNotificationScope } from "@/components/notifications/notificationList"
import { requestedThread, requestNewChat } from "@/hooks/useHomeScreen"
import {
  approvalJumpTarget,
  consumeChatThreadRequest,
  deferQuestionJump,
  mayFindNearer,
  requestApprovalCard,
  requestChatMessage,
  requestWorkflowQuestion,
} from "./workflowQuestionNavigation"

beforeEach(() => setNotificationScope("me"))

const thread = { graphId: "space", sessionId: "author" }
const target = {
  ...thread,
  question: { uid: "me", runId: "run", stepRunId: "step", pairId: "pair" },
}

afterEach(() => {
  consumeChatThreadRequest("space", "me")
  requestNewChat()
  setNotificationScope("")
  flush()
})

describe("opening a workflow question", () => {
  it("holds the request until both the graph and account have resolved", () => {
    requestWorkflowQuestion(thread, "run", "step", "pair")
    flush()
    expect(consumeChatThreadRequest("space", undefined)).toBeNull()
    expect(consumeChatThreadRequest("other", "me")).toBeNull()
    expect(requestedThread()).toEqual(target)
    expect(consumeChatThreadRequest("space", "me")).toEqual(target)
    expect(consumeChatThreadRequest("space", "me")).toBeNull()
  })

  it("opens a chat at one of its messages, for the same account only", () => {
    const message = { ...thread, message: { uid: "me", pairId: "pair" } }
    requestChatMessage(thread, "pair")
    flush()
    expect(consumeChatThreadRequest("space", undefined)).toBeNull()
    expect(consumeChatThreadRequest("space", "me")).toEqual(message)
    const jump = deferQuestionJump(message, "me:space:previous")
    expect(jump?.pairId).toBe("pair")
    expect(jump?.question).toBeUndefined()
    expect(jump?.action("me:space:author", true)).toBe("jump")

    requestChatMessage(thread, "pair")
    flush()
    expect(consumeChatThreadRequest("space", "someone-else")).toBeNull()
  })

  it("names the question card to open in the message", () => {
    requestChatMessage(thread, "pair", "card")
    flush()
    const request = consumeChatThreadRequest("space", "me")
    expect(request?.message).toEqual({
      uid: "me",
      pairId: "pair",
      cardUI: "card",
    })
    expect(deferQuestionJump(request!, "")?.cardUI).toBe("card")
  })

  it("discards a request for the previous account", () => {
    requestWorkflowQuestion(thread, "run", "step", "pair")
    flush()
    expect(consumeChatThreadRequest("space", "someone-else")).toBeNull()
    expect(consumeChatThreadRequest("space", "me")).toBeNull()
  })

  it("never follows an incomplete or unauthenticated question", () => {
    requestWorkflowQuestion(thread, "run", "")
    requestWorkflowQuestion(thread, "", "step")
    setNotificationScope("")
    requestWorkflowQuestion(thread, "run", "step")
    flush()
    expect(requestedThread()).toBeNull()
  })

  it("opens a known conversation without trying to page to a missing pair", () => {
    requestWorkflowQuestion(thread, "run", "step")
    flush()
    expect(consumeChatThreadRequest("space", "me")).toEqual(thread)
    expect(deferQuestionJump(thread, "me:space:previous")).toBeNull()
  })

  it("opens the chat at the card of an approval", () => {
    requestApprovalCard(thread, "approval", "")
    flush()
    expect(requestedThread()).toBeNull()
    requestApprovalCard(thread, "approval", "pair")
    flush()
    const request = consumeChatThreadRequest("space", "me")!
    expect(request.question).toEqual({
      uid: "me",
      approvalId: "approval",
      pairId: "pair",
    })
    const jump = deferQuestionJump(request, "me:space:previous")!
    expect(jump.action("me:space:author", true)).toBe("jump")
  })

  it("waits through a thread change until the authoring feed is ready", () => {
    const jump = deferQuestionJump(target, "me:space:previous")!
    expect(jump.action("me:space:previous", true)).toBe("wait")
    expect(jump.action("me:space:author", false)).toBe("wait")
    expect(jump.action("me:space:author", true)).toBe("jump")
  })

  it("abandons a loading jump when the reader goes back, even before readiness", () => {
    const jump = deferQuestionJump(target, "me:space:previous")!
    expect(jump.action("me:space:author", false)).toBe("wait")
    expect(jump.action("me:space:previous", false)).toBe("cancel")
    const pending = deferQuestionJump(target, "me:space:previous")!
    expect(pending.action("me:other:author", false)).toBe("cancel")
  })
})

describe("jumping to an approval in its turn", () => {
  const turn = (html: string) => {
    const pair = document.createElement("div")
    pair.className = "message-pair"
    pair.innerHTML = html
    return pair
  }
  const settled = '<i data-tool-approval="old" data-tool-approval-settled></i>'
  const reason = '<b data-tool-approval-reason id="why"></b>'

  it.each([
    ["its card is still loading", settled, "message-pair", true],
    [
      "its reason is still loading",
      '<i data-tool-approval="a"></i>',
      "a",
      true,
    ],
    [
      "the reason is there",
      `${settled}<i data-tool-approval="a">${reason}</i>`,
      "why",
      false,
    ],
    [
      "it was decided",
      '<i data-tool-approval="a"><b data-tool-approval-settled></b></i>',
      "a",
      false,
    ],
    [
      "it was decided and is collapsed",
      '<i data-tool-approval="a" data-tool-approval-settled></i>',
      "a",
      false,
    ],
    [
      "only another card has a reason",
      `<i data-tool-approval="b">${reason}</i>`,
      "message-pair",
      true,
    ],
  ])("when %s", (_, html, lands, waits) => {
    const found = approvalJumpTarget(turn(html), "a")
    expect(found.dataset.toolApproval ?? (found.id || found.className)).toBe(
      lands
    )
    expect(mayFindNearer(found, "a")).toBe(waits)
  })

  it("waits for a workflow's form only while it has just the turn", () => {
    expect(mayFindNearer(turn(""), undefined)).toBe(true)
    expect(mayFindNearer(document.createElement("i"), undefined)).toBe(false)
    expect(mayFindNearer(null, "a")).toBe(false)
  })
})
