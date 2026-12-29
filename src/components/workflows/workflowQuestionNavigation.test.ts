import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { setNotificationScope } from "@/components/notifications/notificationList"
import { requestedThread, requestNewChat } from "@/hooks/useHomeScreen"
import {
  consumeChatThreadRequest,
  deferQuestionJump,
  requestApprovalCard,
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
