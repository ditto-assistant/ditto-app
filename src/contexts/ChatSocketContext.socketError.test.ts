import { describe, expect, it } from "vitest"
import { threadTopic, userTopic } from "@/api/chatSocket"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { shouldSurfaceChatSocketError } from "./ChatSocketContext"

const errorFrame = (fields: Partial<ChatSocketEvent>) =>
  ({ type: "error", ...fields }) as ChatSocketEvent

describe("shouldSurfaceChatSocketError", () => {
  // DITTO-3828: a link to a missing chat already says "Couldn't open that
  // chat"; the refused subscription to its topic must not add a second,
  // generic "chat connection" notice.
  it("stays quiet when a chat's topic is refused", () => {
    expect(
      shouldSurfaceChatSocketError(
        errorFrame({
          code: "topic_forbidden",
          topic: threadTopic("user-1", "qa-nonexistent-thread"),
        })
      )
    ).toBe(false)
  })

  it("still reports other socket errors", () => {
    expect(
      shouldSurfaceChatSocketError(errorFrame({ code: "thread_not_found" }))
    ).toBe(true)
    expect(
      shouldSurfaceChatSocketError(
        errorFrame({ code: "topic_forbidden", topic: userTopic("user-1") })
      )
    ).toBe(true)
    expect(shouldSurfaceChatSocketError(errorFrame({ code: "" }))).toBe(true)
  })
})
