import { afterEach, describe, expect, it, vi } from "vitest"
import {
  awaitingPeerAnswer,
  PEER_MESSAGE_MAX_BYTES,
  PEER_TALK_POLL_CAP_MS,
  PEER_TALK_POLL_MS,
  peerMessageBytes,
  PeerTalkAgentResponseSchema,
  peerTalkFailure,
  type PeerTalkMessage,
  PeerTalkMessagesResponseSchema,
  peerTalkPath,
  peerTalkPollInterval,
  sendPeerTalkMessage,
} from "@/api/peerTalk"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}))

// BASE_URL is mocked globally in test-setup.ts as "http://localhost:3400".
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) => mocks.fetch(...args),
  fetchWithDittoHeadersForUser: (_user: unknown, ...rest: unknown[]) =>
    mocks.fetch(...rest),
  waitForAuthReady: async () => null,
}))

afterEach(() => {
  mocks.fetch.mockReset()
})

const price = (credits: number, usd: string, label: string) => ({
  fee_credits: credits,
  fee_usd: usd,
  fee_label: label,
})

const agentBody = {
  agent: {
    handle: "@peyton",
    username: "peyton",
    address: "agent_main",
    name: "Peyton's travel agent",
    description: "Plans trips.",
    own: false,
    price: {
      ...price(1_000_000, "$0.001", "1,000,000 credits (≈ $0.001)"),
      via: "public",
    },
    turn_deposit: price(50_000_000, "$0.05", "50,000,000 credits (≈ $0.05)"),
    shared_note: "Only my public travel plans.",
  },
}

const wireMessage = (
  direction: "sent" | "received",
  status: string,
  id = `${direction}-${status}`
) => ({
  message_id: id,
  thread_id: "thread-1",
  direction,
  status,
  body: "hi",
  sent_at: "2026-11-17T16:00:00Z",
  from: { handle: "@me", address: "app", name: "Me", kind: "person" },
  to: {
    handle: "@peyton",
    address: "agent_main",
    name: "Travel",
    kind: "agent",
  },
  fee_credits: direction === "sent" ? 1_000_000 : 0,
})

const message = (
  direction: "sent" | "received",
  status: string
): PeerTalkMessage =>
  PeerTalkMessagesResponseSchema.parse({
    messages: [wireMessage(direction, status)],
  }).messages[0]!

describe("PeerTalkAgentResponseSchema", () => {
  it("reads an answer without the owner's account field as yes", () => {
    const { agent } = PeerTalkAgentResponseSchema.parse(agentBody)
    expect(agent.owner_account_answers).toBe(true)
  })
})

describe("PeerTalkAgentResponseSchema", () => {
  it("reads the price, the turn deposit and the shared note", () => {
    const parsed = PeerTalkAgentResponseSchema.parse(agentBody).agent
    expect(parsed.price.fee_credits).toBe(1_000_000)
    expect(parsed.price.fee_label).toBe("1,000,000 credits (≈ $0.001)")
    expect(parsed.price.via).toBe("public")
    expect(parsed.turn_deposit.fee_usd).toBe("$0.05")
    expect(parsed.shared_note).toBe("Only my public travel plans.")
  })

  it("defaults the optional fields", () => {
    const { description, shared_note, own, ...rest } = agentBody.agent
    void description
    void shared_note
    void own
    const parsed = PeerTalkAgentResponseSchema.parse({ agent: rest }).agent
    expect(parsed.description).toBe("")
    expect(parsed.shared_note).toBe("")
    expect(parsed.own).toBe(false)
  })

  it("refuses an agent without a turn deposit", () => {
    const { turn_deposit, ...rest } = agentBody.agent
    void turn_deposit
    expect(PeerTalkAgentResponseSchema.safeParse({ agent: rest }).success).toBe(
      false
    )
  })
})

describe("PeerTalkMessagesResponseSchema", () => {
  it("parses fees and dates and keeps an unknown status", () => {
    const parsed = PeerTalkMessagesResponseSchema.parse({
      messages: [
        { ...wireMessage("sent", "delivered"), reply_to: null },
        wireMessage("received", "something_new"),
      ],
    }).messages
    expect(parsed[0]!.fee_credits).toBe(1_000_000)
    expect(parsed[0]!.sent_at).toBeInstanceOf(Date)
    expect(parsed[1]!.status).toBe("something_new")
  })

  it("defaults a missing fee to 0", () => {
    const { fee_credits, ...rest } = wireMessage("received", "answered")
    void fee_credits
    expect(
      PeerTalkMessagesResponseSchema.parse({ messages: [rest] }).messages[0]!
        .fee_credits
    ).toBe(0)
  })
})

describe("awaitingPeerAnswer", () => {
  it("waits while the latest message is the visitor's and still open", () => {
    expect(awaitingPeerAnswer([message("sent", "delivered")])).toBe(true)
    expect(awaitingPeerAnswer([message("sent", "agent_answering")])).toBe(true)
    expect(awaitingPeerAnswer([message("sent", "answered")])).toBe(true)
  })

  it("stops once the agent answered, or the message failed or was held", () => {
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

describe("peerTalkPollInterval", () => {
  const open = [message("sent", "agent_answering")]

  it("polls every 2s while an answer is awaited", () => {
    expect(PEER_TALK_POLL_MS).toBe(2000)
    expect(peerTalkPollInterval(open, 1_000, 1_000)).toBe(2000)
    expect(peerTalkPollInterval(open, undefined, 1_000)).toBe(2000)
  })

  it("stops at the 3-minute cap for one message", () => {
    expect(peerTalkPollInterval(open, 0, PEER_TALK_POLL_CAP_MS - 1)).toBe(2000)
    expect(peerTalkPollInterval(open, 0, PEER_TALK_POLL_CAP_MS)).toBe(false)
  })

  it("stops when nothing is awaited", () => {
    expect(
      peerTalkPollInterval(
        [message("sent", "answered"), message("received", "delivered")],
        0,
        1
      )
    ).toBe(false)
    expect(peerTalkPollInterval([message("sent", "held")], 0, 1)).toBe(false)
    expect(peerTalkPollInterval([message("sent", "failed")], 0, 1)).toBe(false)
    expect(peerTalkPollInterval([], 0, 1)).toBe(false)
  })
})

describe("peerTalkPath", () => {
  it("drops the @, escapes both segments and defaults the address", () => {
    expect(peerTalkPath("@peyton", "agent_main")).toBe(
      "/api/v5/peer/agents/peyton/agent_main"
    )
    expect(peerTalkPath("peyton", "")).toBe(
      "/api/v5/peer/agents/peyton/agent_main"
    )
    expect(peerTalkPath("a b", "agent_x/y")).toBe(
      "/api/v5/peer/agents/a%20b/agent_x%2Fy"
    )
  })
})

describe("peerMessageBytes", () => {
  it("counts UTF-8 bytes against the 32 KB limit", () => {
    expect(PEER_MESSAGE_MAX_BYTES).toBe(32 * 1024)
    expect(peerMessageBytes("abc")).toBe(3)
    expect(peerMessageBytes("é")).toBe(2)
  })
})

describe("peerTalkFailure", () => {
  const backend = (status: number, code: string, action?: string) =>
    new DittoBackendError({ status, message: "detail", code, action })

  it("reads the contract codes", () => {
    expect(
      peerTalkFailure(backend(402, "peer_insufficient_credits", "add_credits"))
    ).toBe("insufficient_credits")
    expect(peerTalkFailure(backend(404, "peer_agent_not_found"))).toBe(
      "unavailable"
    )
    expect(peerTalkFailure(backend(403, "peer_inbox_disabled"))).toBe(
      "inbox_disabled"
    )
    expect(peerTalkFailure(backend(429, "peer_rate_limited", "wait"))).toBe(
      "rate_limited"
    )
    expect(
      peerTalkFailure(backend(400, "peer_message_invalid", "fix_input"))
    ).toBe("invalid")
    expect(peerTalkFailure(backend(409, "peer_fee_changed", "retry"))).toBe(
      "fee_changed"
    )
  })

  it("treats any 404 as unavailable and an unknown failure as other", () => {
    expect(peerTalkFailure(backend(404, "not_found"))).toBe("unavailable")
    expect(peerTalkFailure(backend(500, "internal"))).toBe("other")
    expect(peerTalkFailure(new Error("boom"))).toBe("other")
  })
})

describe("sendPeerTalkMessage", () => {
  it("posts the body with its client message id", async () => {
    mocks.fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ message: wireMessage("sent", "delivered") }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        }
      )
    )
    const result = await sendPeerTalkMessage(
      "@peyton",
      "agent_main",
      "hello",
      "6f1c3c2e-6d43-4bd4-9a2a-3d5c4c4f0b11",
      1_000_000
    )
    expect(result.err).toBeUndefined()
    expect(result.ok?.message.status).toBe("delivered")
    const [url, init] = mocks.fetch.mock.calls[0]!
    expect(String(url)).toBe(
      "http://localhost:3400/api/v5/peer/agents/peyton/agent_main/messages"
    )
    expect((init as RequestInit).method).toBe("POST")
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      body: "hello",
      client_message_id: "6f1c3c2e-6d43-4bd4-9a2a-3d5c4c4f0b11",
      max_fee_credits: 1_000_000,
    })
  })

  it("returns a 402 refusal with its code and action", async () => {
    mocks.fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 402,
          message: "insufficient credits",
          code: "peer_insufficient_credits",
          action: "add_credits",
          ref: "req-1",
        }),
        { status: 402, headers: { "content-type": "application/json" } }
      )
    )
    const result = await sendPeerTalkMessage("@peyton", "", "hi", "id-1", 0)
    expect(result.err).toBeDefined()
    expect(peerTalkFailure(result.err)).toBe("insufficient_credits")
  })
})
