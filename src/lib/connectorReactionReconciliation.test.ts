import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectorMessage, ConnectorReaction } from "@/api/connectors"
import {
  beginConnectorReactionIntent,
  CONNECTOR_REACTION_INTENT_TTL_MS,
  expireConnectorReactionIntent,
  failConnectorReactionIntent,
  reconcileConnectorReactionMessage,
  resetConnectorReactionReconciliationForTests,
} from "./connectorReactionReconciliation"

const scope = {
  uid: "self-uid",
  sessionID: "external:telegram:chat-1",
  messageID: "37117",
}

const message = (reactions: ConnectorReaction[]): ConnectorMessage => ({
  id: "row-1",
  messageId: scope.messageID,
  clientActionId: "",
  senderId: "sender-1",
  senderName: "Jared",
  senderAvatarUrl: "",
  text: "fixture content",
  sentAt: "2026-09-11T13:35:48Z",
  editedAt: "",
  replyToMessageId: "",
  reactions,
  isFromSelf: false,
  attachments: [],
})

const mine = (emoji: string): ConnectorReaction[] => [
  { emoji, customEmojiId: "", count: 1, byMe: true },
]

describe("connector reaction reconciliation", () => {
  beforeEach(() => {
    resetConnectorReactionReconciliationForTests()
    vi.spyOn(console, "debug").mockImplementation(() => {})
  })

  it("keeps the optimistic reaction through a stale HTTP response and reconnect refetch", () => {
    const pending = beginConnectorReactionIntent(
      scope,
      message([]),
      "👍",
      "request-add",
      1_000
    )

    expect(pending.message.reactions).toEqual(mine("👍"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "http",
        pending.sequence,
        1_100
      )?.reactions
    ).toEqual(mine("👍"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "refetch",
        undefined,
        1_200
      )?.reactions
    ).toEqual(mine("👍"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message(mine("👍")),
        "socket",
        undefined,
        1_300
      )?.reactions
    ).toEqual(mine("👍"))
  })

  it("lets the latest rapid add, remove, or replacement win out of order", () => {
    const add = beginConnectorReactionIntent(
      scope,
      message([]),
      "👍",
      "request-add",
      1_000
    )
    const remove = beginConnectorReactionIntent(
      scope,
      add.message,
      "",
      "request-remove",
      1_010
    )
    const replace = beginConnectorReactionIntent(
      scope,
      remove.message,
      "❤️",
      "request-replace",
      1_020
    )

    expect(
      reconcileConnectorReactionMessage(
        scope,
        message(mine("👍")),
        "http",
        add.sequence,
        1_030
      )
    ).toBeNull()
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "http",
        remove.sequence,
        1_040
      )
    ).toBeNull()
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "socket",
        undefined,
        1_050
      )?.reactions
    ).toEqual(mine("❤️"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message(mine("❤️")),
        "http",
        replace.sequence,
        1_060
      )?.reactions
    ).toEqual(mine("❤️"))
  })

  it("ignores a duplicate stale event after acknowledgement", () => {
    const pending = beginConnectorReactionIntent(
      scope,
      message([]),
      "🔥",
      "request-fire",
      1_000
    )
    reconcileConnectorReactionMessage(
      scope,
      message(mine("🔥")),
      "socket",
      undefined,
      1_100
    )

    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "socket",
        undefined,
        1_200
      )?.reactions
    ).toEqual(mine("🔥"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "http",
        pending.sequence,
        1_300
      )?.reactions
    ).toEqual(mine("🔥"))
  })

  it("rolls back only the latest failed intent", () => {
    const original = mine("👍")
    const pending = beginConnectorReactionIntent(
      scope,
      message(original),
      "🎉",
      "request-party",
      1_000
    )

    expect(failConnectorReactionIntent(scope, pending.sequence, 1_100)).toEqual(
      {
        acknowledged: false,
        rollback: original,
      }
    )
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message(original),
        "refetch",
        undefined,
        1_200
      )?.reactions
    ).toEqual(original)
  })

  it("keeps a socket-acknowledged reaction through HTTP failure and stale projections until expiry", () => {
    const pending = beginConnectorReactionIntent(
      scope,
      message([]),
      "👍",
      "request-add",
      1_000
    )
    reconcileConnectorReactionMessage(
      scope,
      message(mine("👍")),
      "socket",
      undefined,
      1_100
    )

    expect(failConnectorReactionIntent(scope, pending.sequence, 1_200)).toEqual(
      {
        acknowledged: true,
        rollback: null,
      }
    )
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "refetch",
        undefined,
        1_300
      )?.reactions
    ).toEqual(mine("👍"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "socket",
        undefined,
        1_400
      )?.reactions
    ).toEqual(mine("👍"))
    expect(
      expireConnectorReactionIntent(
        scope,
        pending.sequence,
        1_000 + CONNECTOR_REACTION_INTENT_TTL_MS
      )
    ).toBe(true)
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "refetch",
        undefined,
        1_000 + CONNECTOR_REACTION_INTENT_TTL_MS + 1
      )?.reactions
    ).toEqual([])
  })

  it("stops masking an authoritative removal after the bounded TTL", () => {
    const pending = beginConnectorReactionIntent(
      scope,
      message([]),
      "👍",
      "request-add",
      1_000
    )
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "refetch",
        undefined,
        1_000 + CONNECTOR_REACTION_INTENT_TTL_MS - 1
      )?.reactions
    ).toEqual(mine("👍"))
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "refetch",
        undefined,
        1_000 + CONNECTOR_REACTION_INTENT_TTL_MS
      )?.reactions
    ).toEqual([])
    expect(
      expireConnectorReactionIntent(
        scope,
        pending.sequence,
        1_000 + CONNECTOR_REACTION_INTENT_TTL_MS
      )
    ).toBe(false)
  })

  it("rejects the original stale HTTP response after expiry and waits for a fresh read", () => {
    const pending = beginConnectorReactionIntent(
      scope,
      message([]),
      "👍",
      "request-add",
      1_000
    )
    expect(
      expireConnectorReactionIntent(
        scope,
        pending.sequence,
        1_000 + CONNECTOR_REACTION_INTENT_TTL_MS
      )
    ).toBe(true)
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "http",
        pending.sequence,
        20_000
      )
    ).toBeNull()
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([]),
        "refetch",
        undefined,
        20_001
      )?.reactions
    ).toEqual([])
  })
})
