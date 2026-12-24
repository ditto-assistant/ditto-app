import { describe, expect, it } from "vitest"
import { threadTopic, userTopic } from "@/api/chatSocket"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  isThreadTopicRefusal,
  shouldSurfaceChatSocketError,
} from "./ChatSocketContext"

const errorFrame = (fields: Partial<ChatSocketEvent>) =>
  ({ type: "error", ...fields }) as ChatSocketEvent

const refused = (threadID: string) =>
  errorFrame({
    code: "topic_forbidden",
    topic: threadTopic("user-1", threadID),
  })

describe("shouldSurfaceChatSocketError", () => {
  // DITTO-3828: a link to a missing chat already says "Couldn't open that
  // chat"; the refused subscription to its topic must not add a second,
  // generic "chat connection" notice.
  it("stays quiet when the refused chat was already reported", () => {
    const reported = (id: string) => id === "qa-nonexistent-thread"
    expect(
      shouldSurfaceChatSocketError(refused("qa-nonexistent-thread"), reported)
    ).toBe(false)
  })

  // A refusal nobody reported (a group chat whose access was revoked while
  // it is open) must still reach the person.
  it("reports a refused chat that nothing else reported", () => {
    const reported = (id: string) => id === "qa-nonexistent-thread"
    expect(
      shouldSurfaceChatSocketError(refused("group-chat-1"), reported)
    ).toBe(true)
    expect(shouldSurfaceChatSocketError(refused("group-chat-1"))).toBe(true)
  })

  it("still reports other socket errors", () => {
    const reported = () => true
    expect(
      shouldSurfaceChatSocketError(
        errorFrame({ code: "thread_not_found" }),
        reported
      )
    ).toBe(true)
    expect(
      shouldSurfaceChatSocketError(
        errorFrame({ code: "topic_forbidden", topic: userTopic("user-1") }),
        reported
      )
    ).toBe(true)
    expect(
      shouldSurfaceChatSocketError(errorFrame({ code: "" }), reported)
    ).toBe(true)
  })
})

describe("isThreadTopicRefusal", () => {
  it("is true only for a refused chat topic", () => {
    expect(isThreadTopicRefusal(refused("t1"))).toBe(true)
    expect(
      isThreadTopicRefusal(
        errorFrame({ code: "topic_forbidden", topic: userTopic("user-1") })
      )
    ).toBe(false)
    expect(
      isThreadTopicRefusal(
        errorFrame({ code: "thread_not_found", topic: threadTopic("u", "t") })
      )
    ).toBe(false)
  })
})
