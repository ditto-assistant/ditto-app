import { describe, expect, it } from "vitest"
import {
  awaitingPeerAnswer,
  PeerTalkMessagesResponseSchema,
  peerTalkPath,
  type PeerTalkMessage,
} from "@/api/peerTalk"

const message = (
  direction: "sent" | "received",
  status: string
): PeerTalkMessage =>
  PeerTalkMessagesResponseSchema.parse({
    messages: [
      {
        message_id: `${direction}-${status}`,
        thread_id: "t",
        direction,
        status,
        body: "hi",
        sent_at: "2026-11-03T16:00:00Z",
        from: { handle: "app", address: "app", name: "Me", kind: "app" },
        to: {
          handle: "@host/agent_main",
          address: "agent_main",
          name: "Host",
          kind: "agent",
        },
      },
    ],
  }).messages[0]

describe("awaitingPeerAnswer", () => {
  it("waits while the latest message is the viewer's and still open", () => {
    expect(awaitingPeerAnswer([message("sent", "agent_answering")])).toBe(true)
    expect(awaitingPeerAnswer([message("sent", "answered")])).toBe(true)
  })

  it("stops once the agent answered, failed or held the message", () => {
    expect(
      awaitingPeerAnswer([
        message("sent", "answered"),
        message("received", "delivered"),
      ])
    ).toBe(false)
    expect(awaitingPeerAnswer([message("sent", "failed")])).toBe(false)
    expect(awaitingPeerAnswer([message("sent", "held")])).toBe(false)
    expect(awaitingPeerAnswer([])).toBe(false)
  })
})

describe("peerTalkPath", () => {
  it("drops the @ and escapes both segments", () => {
    expect(peerTalkPath("@peyton", "agent_main")).toBe(
      "/api/v5/peer/agents/peyton/agent_main"
    )
    expect(peerTalkPath("a b", "agent_x/y")).toBe(
      "/api/v5/peer/agents/a%20b/agent_x%2Fy"
    )
  })
})
