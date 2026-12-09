import { describe, expect, it } from "vitest"

import {
  awaitedBotReply,
  BOT_REPLY_WAIT_MS,
  connectorReplyProgress,
  type ReplyProgressMessage,
} from "./connectorReplyProgress"

const T0 = Date.parse("2026-12-09T19:00:00Z")

function message(
  at: number,
  overrides: Partial<ReplyProgressMessage> = {}
): ReplyProgressMessage {
  return {
    senderId: "bot-1",
    senderName: "OpenClaw",
    sentAt: new Date(at).toISOString(),
    isFromSelf: false,
    ...overrides,
  }
}

const mine = (at: number) =>
  message(at, { senderId: "me", senderName: "Me", isFromSelf: true })

const bots = new Set(["bot-1"])

describe("awaitedBotReply", () => {
  it("waits on the bot after the user writes to it", () => {
    const messages = [message(T0), mine(T0 + 1_000)]
    expect(awaitedBotReply(messages, bots, T0 + 5_000)).toEqual({
      name: "OpenClaw",
      until: T0 + 1_000 + BOT_REPLY_WAIT_MS,
    })
  })

  it("stops once the bot answers", () => {
    const messages = [message(T0), mine(T0 + 1_000), message(T0 + 9_000)]
    expect(awaitedBotReply(messages, bots, T0 + 10_000)).toBeNull()
  })

  it("gives up after the wait window", () => {
    const messages = [message(T0), mine(T0 + 1_000)]
    expect(
      awaitedBotReply(messages, bots, T0 + 1_000 + BOT_REPLY_WAIT_MS)
    ).toBeNull()
  })

  it("never claims a person is working on a reply", () => {
    const messages = [
      message(T0),
      message(T0 + 500, { senderId: "alice", senderName: "Alice" }),
      mine(T0 + 1_000),
    ]
    expect(awaitedBotReply(messages, bots, T0 + 2_000)).toBeNull()
    expect(
      awaitedBotReply(
        [message(T0, { senderId: "alice" }), mine(T0 + 1_000)],
        bots,
        T0 + 2_000
      )
    ).toBeNull()
  })

  it("needs a known bot that has spoken", () => {
    expect(awaitedBotReply([mine(T0)], bots, T0 + 1_000)).toBeNull()
    expect(
      awaitedBotReply([message(T0), mine(T0 + 1)], new Set(), T0 + 2)
    ).toBeNull()
  })

  it("reads order from timestamps, not array position", () => {
    const messages = [mine(T0 + 1_000), message(T0)]
    expect(awaitedBotReply(messages, bots, T0 + 2_000)?.name).toBe("OpenClaw")
  })
})

describe("connectorReplyProgress", () => {
  const base = {
    typingLabel: "",
    dittoReplying: false,
    dittoRowVisible: false,
    messages: [] as ReplyProgressMessage[],
    botIds: bots,
    now: T0 + 2_000,
  }

  it("shows nothing when nothing is in flight", () => {
    expect(connectorReplyProgress(base)).toBeNull()
  })

  it("prefers the platform's live typing notice", () => {
    expect(
      connectorReplyProgress({
        ...base,
        typingLabel: "OpenClaw is typing…",
        dittoReplying: true,
        messages: [message(T0), mine(T0 + 1_000)],
      })
    ).toEqual({ kind: "typing", label: "OpenClaw is typing…" })
  })

  it("shows Ditto replying until its own row is drawn", () => {
    expect(connectorReplyProgress({ ...base, dittoReplying: true })).toEqual({
      kind: "ditto",
    })
    expect(
      connectorReplyProgress({
        ...base,
        dittoReplying: true,
        dittoRowVisible: true,
      })
    ).toBeNull()
  })

  it("falls back to waiting on a bot", () => {
    expect(
      connectorReplyProgress({
        ...base,
        messages: [message(T0), mine(T0 + 1_000)],
      })
    ).toMatchObject({ kind: "bot", name: "OpenClaw" })
  })
})
