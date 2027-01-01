import { beforeEach, describe, expect, it } from "vitest"
import { type ConnectorMessage, ConnectorMessageSchema } from "@/api/connectors"
import {
  connectorThreadMessages,
  readSeenReplyThreads,
  splitConnectorReplyThreads,
  unseenReplyThreads,
  withSeenReplyThread,
  writeSeenReplyThreads,
} from "./connectorReplyThreads"

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 9, minute))
const message = (
  id: string,
  minute: number,
  extra: Partial<ConnectorMessage> = {}
) =>
  ConnectorMessageSchema.parse({
    id,
    messageId: id,
    sentAt: at(minute).toISOString(),
    text: id,
    ...extra,
  })
const ids = (messages: readonly ConnectorMessage[]) => messages.map((m) => m.id)

describe("splitConnectorReplyThreads", () => {
  it("keeps replies out of the conversation and counts them on their root", () => {
    const { conversation, threads } = splitConnectorReplyThreads([
      message("root", 0),
      message("r1", 1, { replyToMessageId: "root" }),
      message("next", 2),
      message("r2", 3, { replyToMessageId: "root" }),
    ])
    expect(ids(conversation)).toEqual(["root", "next"])
    expect(ids(threads.get("root")!.replies)).toEqual(["r1", "r2"])
    expect(threads.get("root")!.complete).toBe(true)
  })

  it("keeps the newest reply as the way in while the root is not loaded", () => {
    const { conversation, threads } = splitConnectorReplyThreads([
      message("r1", 1, { replyToMessageId: "old" }),
      message("next", 2),
      message("r2", 3, { replyToMessageId: "old" }),
    ])
    expect(ids(conversation)).toEqual(["next", "r2"])
    expect(threads.get("old")!.complete).toBe(false)
  })

  it("shows a reply that was also sent to the channel in both places", () => {
    const all = [
      message("root", 0),
      message("r1", 1, { replyToMessageId: "root", alsoInConversation: true }),
    ]
    expect(ids(splitConnectorReplyThreads(all).conversation)).toEqual([
      "root",
      "r1",
    ])
    expect(ids(connectorThreadMessages(all, "root"))).toEqual(["root", "r1"])
  })
})

describe("unseen reply threads", () => {
  beforeEach(() => localStorage.clear())

  it("reports other people's new replies until the thread was shown", () => {
    const { threads } = splitConnectorReplyThreads([
      message("a", 0),
      message("b", 1),
      message("c", 2),
      message("a1", 10, { replyToMessageId: "a" }),
      message("b1", 20, { replyToMessageId: "b" }),
      message("c1", 30, { replyToMessageId: "c", isFromSelf: true }),
    ])
    const seen = readSeenReplyThreads("u", "s", at(5).getTime())
    const unseen = () =>
      unseenReplyThreads(
        threads.values(),
        readSeenReplyThreads("u", "s", at(40).getTime())
      ).map((thread) => thread.rootId)
    expect(unseen()).toEqual(["b", "a"])
    writeSeenReplyThreads(
      "u",
      "s",
      withSeenReplyThread(seen, threads.get("b")!)
    )
    expect(unseen()).toEqual(["a"])
  })

  it("treats replies from before the first visit as history", () => {
    const { threads } = splitConnectorReplyThreads([
      message("a", 0),
      message("a1", 1, { replyToMessageId: "a" }),
    ])
    expect(
      unseenReplyThreads(
        threads.values(),
        readSeenReplyThreads("u", "s", at(5).getTime())
      )
    ).toEqual([])
  })
})
