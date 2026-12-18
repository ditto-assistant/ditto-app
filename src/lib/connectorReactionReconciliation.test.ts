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

  it("keeps custom buckets distinct and acknowledges their typed identity through transport failure", () => {
    const beer = {
      emoji: "",
      customEmojiId: "groupme:emoji:1:52",
      count: 2,
      byMe: false,
    }
    const other = {
      emoji: "",
      customEmojiId: "groupme:emoji:1:53",
      count: 3,
      byMe: false,
    }
    const pending = beginConnectorReactionIntent(
      scope,
      message([beer, other]),
      beer.customEmojiId,
      "custom-add",
      1000
    )
    const expected = [{ ...beer, count: 3, byMe: true }, other]
    expect(pending.message.reactions).toEqual(expected)
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message(expected),
        "socket",
        undefined,
        1100
      )?.reactions
    ).toEqual(expected)
    expect(failConnectorReactionIntent(scope, pending.sequence, 1200)).toEqual({
      acknowledged: true,
      rollback: null,
    })
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([beer, other]),
        "refetch",
        undefined,
        1300
      )?.reactions
    ).toEqual(expected)
    expect(
      reconcileConnectorReactionMessage(
        scope,
        message([beer, other]),
        "socket",
        undefined,
        1400
      )?.reactions
    ).toEqual(expected)
    const replaced = beginConnectorReactionIntent(
      scope,
      message(expected),
      other.customEmojiId,
      "custom-replace",
      1500
    )
    expect(replaced.message.reactions).toEqual([
      beer,
      { ...other, count: 4, byMe: true },
    ])
    const removed = beginConnectorReactionIntent(
      scope,
      replaced.message,
      "",
      "custom-remove",
      1600
    )
    expect(removed.message.reactions).toEqual([beer, other])
    const added = beginConnectorReactionIntent(
      scope,
      message([]),
      beer.customEmojiId,
      "custom-new",
      1700
    )
    expect(added.message.reactions).toEqual([{ ...beer, count: 1, byMe: true }])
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

  describe("confirmation (DITTO-3893)", () => {
    it("does not let an earlier request's row confirm a repeated choice", () => {
      const add = beginConnectorReactionIntent(
        scope,
        message([]),
        "👍",
        "request-add",
        1_000
      )
      const clear = beginConnectorReactionIntent(
        scope,
        add.message,
        "",
        "request-clear",
        1_010
      )
      const again = beginConnectorReactionIntent(
        scope,
        clear.message,
        "👍",
        "request-again",
        1_020
      )
      // A frame from the first add shows the choice but proves nothing.
      expect(
        reconcileConnectorReactionMessage(
          scope,
          message(mine("👍")),
          "socket",
          undefined,
          1_030
        )?.reactions
      ).toEqual(mine("👍"))
      expect(failConnectorReactionIntent(scope, again.sequence, 1_040)).toEqual(
        { acknowledged: false, rollback: [] }
      )
    })

    it("does not let the row from before the tap confirm it", () => {
      const pending = beginConnectorReactionIntent(
        scope,
        message(mine("👍")),
        "👍",
        "request-same",
        1_000
      )
      reconcileConnectorReactionMessage(
        scope,
        message(mine("👍")),
        "refetch",
        undefined,
        1_100
      )
      expect(
        failConnectorReactionIntent(scope, pending.sequence, 1_200)
      ).toEqual({ acknowledged: false, rollback: mine("👍") })
    })

    it("lets the tap's own response confirm a repeated choice", () => {
      const add = beginConnectorReactionIntent(
        scope,
        message([]),
        "👍",
        "request-add",
        1_000
      )
      const clear = beginConnectorReactionIntent(
        scope,
        add.message,
        "",
        "request-clear",
        1_010
      )
      const again = beginConnectorReactionIntent(
        scope,
        clear.message,
        "👍",
        "request-again",
        1_020
      )
      reconcileConnectorReactionMessage(
        scope,
        message(mine("👍")),
        "http",
        again.sequence,
        1_030
      )
      // Confirmed: a stale refetch keeps the choice.
      expect(
        reconcileConnectorReactionMessage(
          scope,
          message([]),
          "refetch",
          undefined,
          1_040
        )?.reactions
      ).toEqual(mine("👍"))
    })

    it("lets a row confirm a choice nothing else asked for", () => {
      const pending = beginConnectorReactionIntent(
        scope,
        message(mine("👍")),
        "❤️",
        "request-heart",
        1_000
      )
      reconcileConnectorReactionMessage(
        scope,
        message(mine("❤️")),
        "socket",
        undefined,
        1_100
      )
      expect(
        failConnectorReactionIntent(scope, pending.sequence, 1_200)
      ).toEqual({ acknowledged: true, rollback: null })
    })
  })

  describe("toggle mode (Discord: a tap toggles one of several, DITTO-3892)", () => {
    const discord = { ...scope, sessionID: "external:discord-desktop:chan-1" }
    const thumbs = { emoji: "👍", customEmojiId: "", count: 1, byMe: true }
    const heart = { emoji: "❤️", customEmojiId: "", count: 1, byMe: true }
    const party = {
      emoji: ":party:",
      customEmojiId: "discord:party:123456789012345678",
      count: 1,
      byMe: true,
    }

    it("removes a tapped own reaction and keeps it removed through a stale refetch", () => {
      const pending = beginConnectorReactionIntent(
        discord,
        message([thumbs, heart]),
        "👍",
        "request-remove",
        1_000,
        "toggle"
      )
      expect(pending.message.reactions).toEqual([heart])
      // A refetch read before the provider applied the tap.
      expect(
        reconcileConnectorReactionMessage(
          discord,
          message([thumbs, heart]),
          "refetch",
          undefined,
          1_100
        )?.reactions
      ).toEqual([heart])
      // The provider's answer confirms the tap.
      expect(
        reconcileConnectorReactionMessage(
          discord,
          message([heart]),
          "http",
          pending.sequence,
          1_200
        )?.reactions
      ).toEqual([heart])
      expect(
        failConnectorReactionIntent(discord, pending.sequence, 1_300)
      ).toEqual({ acknowledged: true, rollback: null })
    })

    it("adds beside the user's other reactions and stores a custom key as custom", () => {
      const pending = beginConnectorReactionIntent(
        discord,
        message([thumbs]),
        party.customEmojiId,
        "request-add",
        1_000,
        "toggle"
      )
      expect(pending.message.reactions).toEqual([thumbs, party])
      // A row that shows only the older reaction is drawn with the tap applied.
      expect(
        reconcileConnectorReactionMessage(
          discord,
          message([thumbs]),
          "socket",
          undefined,
          1_100
        )?.reactions
      ).toEqual([thumbs, party])
      // A row holding a different set does not confirm the tap.
      expect(
        reconcileConnectorReactionMessage(
          discord,
          message([party]),
          "socket",
          undefined,
          1_200
        )?.reactions
      ).toEqual([party, thumbs])
      expect(
        failConnectorReactionIntent(discord, pending.sequence, 1_300)
      ).toEqual({ acknowledged: false, rollback: [thumbs] })
    })

    it("removes the first reaction the user holds for an empty key", () => {
      const pending = beginConnectorReactionIntent(
        discord,
        message([{ ...thumbs, count: 3 }, heart]),
        "",
        "request-clear",
        1_000,
        "toggle"
      )
      expect(pending.message.reactions).toEqual([
        { ...thumbs, count: 2, byMe: false },
        heart,
      ])
    })

    it("leaves replace mode drawing one reaction per person", () => {
      const pending = beginConnectorReactionIntent(
        scope,
        message([thumbs]),
        "❤️",
        "request-replace",
        1_000
      )
      expect(pending.message.reactions).toEqual([heart])
    })

    it("does not roll back an expired intent on late HTTP failure", () => {
      const pending = beginConnectorReactionIntent(
        scope,
        message([thumbs]),
        "❤️",
        "request-late-fail",
        1_000
      )
      const afterExpiry = 1_000 + CONNECTOR_REACTION_INTENT_TTL_MS
      expect(
        failConnectorReactionIntent(scope, pending.sequence, afterExpiry)
      ).toBeNull()
      // Expiry timer still observes the expired intent and requests a fresh read.
      expect(
        expireConnectorReactionIntent(scope, pending.sequence, afterExpiry)
      ).toBe(true)
    })

    it("preserves acknowledged status on late HTTP failure after expiry", () => {
      const pending = beginConnectorReactionIntent(
        scope,
        message([thumbs]),
        "❤️",
        "request-ack-late-fail",
        1_000
      )
      expect(
        reconcileConnectorReactionMessage(
          scope,
          message([heart]),
          "socket",
          undefined,
          1_500
        )?.reactions
      ).toEqual([heart])
      const afterExpiry = 1_000 + CONNECTOR_REACTION_INTENT_TTL_MS
      expect(
        failConnectorReactionIntent(scope, pending.sequence, afterExpiry)
      ).toEqual({ acknowledged: true, rollback: null })
    })
  })
})
