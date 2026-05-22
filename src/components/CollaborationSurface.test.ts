import { describe, expect, it } from "vitest"
import { type AgentChatEvent, AgentChatEventSchema } from "@/api/agentChat"
import { upsertAgentChatEvent } from "./CollaborationSurface"

describe("upsertAgentChatEvent", () => {
  it("cancels linked waiting messages when permissions are denied", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-1",
        messageID: "message-1",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-1",
        clientMessageID: "client-1",
        status: "waiting_permission",
        content: "Only continue if approval passes.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "permission_decision",
        permissionID: "permission-1",
        messageID: "message-1",
        status: "denied",
      })
    )

    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-1"
      )?.status
    ).toBe("canceled")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-1")?.status
    ).toBe("denied")
  })

  it("resumes linked waiting messages when permissions are approved", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-2",
        messageID: "message-2",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-2",
        clientMessageID: "client-2",
        status: "waiting_permission",
        content: "Continue after approval.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "permission_decision",
        permissionID: "permission-2",
        messageID: "message-2",
        status: "approved",
      })
    )

    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-2"
      )?.status
    ).toBe("running")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-2")?.status
    ).toBe("approved")
  })
})
