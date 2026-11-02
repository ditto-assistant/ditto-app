import { describe, expect, it } from "vitest"
import type { Session } from "@/api/sessions"
import {
  connectorThreadBaseTitle,
  connectorThreadQualifiers,
  disambiguateConnectorTitles,
  withConnectorTitleQualifier,
} from "./connectorThreadTitles"

type ThreadFixture = {
  id: string
  title: string
  provider?: string
  connector?: string
  chat?: string
  threadKind?: string
  threadId?: string
}

const session = (fixture: ThreadFixture): Session => ({
  id: fixture.id,
  type: "external",
  title: fixture.title,
  status: "active",
  pinned: false,
  metadata: {
    provider: fixture.provider,
    connector: fixture.connector,
    chat: fixture.chat,
    threadKind: fixture.threadKind,
    threadId: fixture.threadId,
  },
  createdAt: "2026-04-30T09:00:00.000Z",
  updatedAt: "2026-04-30T09:00:00.000Z",
})

/** The real prod shape: two same-named Telegram conversations of different kinds. */
const dittoBoardGroup = session({
  id: "external:telegram-chat-5152192324-471157be",
  title: "Ditto Board",
  provider: "telegram",
  connector: "Telegram",
  threadKind: "group",
  threadId: "chat:5152192324",
})
const dittoBoardChannel = session({
  id: "external:telegram-channel-4449218883-5b44c433",
  title: "Ditto Board",
  provider: "telegram",
  connector: "Telegram",
  threadKind: "supergroup",
  threadId: "channel:4449218883",
})

/** The other real prod shape: unnamed DMs all falling back to one placeholder. */
const unnamedDMs = [
  "user:8057484319",
  "user:8673243716",
  "user:8782249237",
  "user:8937289822",
].map((threadId, index) =>
  session({
    id: `external:telegram-user-${index}`,
    title: "Telegram user",
    provider: "telegram",
    connector: "Telegram",
    threadKind: "dm",
    threadId,
  })
)

describe("disambiguateConnectorTitles", () => {
  it("leaves unique titles exactly as they are", () => {
    const sessions = [
      session({
        id: "a",
        title: "Aurora Launch Crew",
        provider: "telegram",
        threadKind: "group",
        threadId: "chat:1",
      }),
      session({
        id: "b",
        title: "Halcyon Capital",
        provider: "telegram",
        threadKind: "supergroup",
        threadId: "channel:2",
      }),
    ]
    const titles = disambiguateConnectorTitles(sessions)
    expect(titles.get("a")).toBe("Aurora Launch Crew")
    expect(titles.get("b")).toBe("Halcyon Capital")
    expect(connectorThreadQualifiers(sessions).size).toBe(0)
  })

  it("does not treat a case/whitespace variant as a distinct title", () => {
    const titles = disambiguateConnectorTitles([
      session({
        id: "a",
        title: "Design Sync",
        provider: "telegram",
        threadKind: "group",
        threadId: "chat:1",
      }),
      session({
        id: "b",
        title: "  design sync  ",
        provider: "telegram",
        threadKind: "channel",
        threadId: "channel:2",
      }),
    ])
    expect(titles.get("a")).toBe("Design Sync · Group")
    expect(titles.get("b")).toBe("design sync · Channel")
  })

  it("resolves a group-vs-channel collision with the thread kind", () => {
    const titles = disambiguateConnectorTitles([
      dittoBoardGroup,
      dittoBoardChannel,
    ])
    expect(titles.get(dittoBoardGroup.id)).toBe("Ditto Board · Group")
    expect(titles.get(dittoBoardChannel.id)).toBe("Ditto Board · Channel")
  })

  it("maps every known thread kind to a short human label", () => {
    const kinds: Array<[string, string]> = [
      ["group", "Group"],
      ["supergroup", "Channel"],
      ["channel", "Channel"],
      ["dm", "DM"],
      ["group-dm", "Group DM"],
    ]
    // supergroup and channel share a label, so pair each kind with a group
    // instead of listing them all at once.
    for (const [kind, label] of kinds) {
      if (kind === "group") continue
      const titles = disambiguateConnectorTitles([
        session({
          id: "base",
          title: "Shared",
          provider: "telegram",
          threadKind: "group",
          threadId: "chat:1",
        }),
        session({
          id: "other",
          title: "Shared",
          provider: "telegram",
          threadKind: kind,
          threadId: "chat:2",
        }),
      ])
      expect(titles.get("base")).toBe("Shared · Group")
      expect(titles.get("other")).toBe(`Shared · ${label}`)
    }
  })

  it("falls through to a stable id suffix when the kind cannot separate them", () => {
    const titles = disambiguateConnectorTitles(unnamedDMs)
    expect([...titles.values()]).toEqual([
      "Telegram user · 4319",
      "Telegram user · 3716",
      "Telegram user · 9237",
      "Telegram user · 9822",
    ])
    // Every row is distinguishable, which is the whole point.
    expect(new Set(titles.values()).size).toBe(4)
  })

  it("keeps id suffixes stable when the session list reorders", () => {
    const forward = disambiguateConnectorTitles(unnamedDMs)
    const reversed = disambiguateConnectorTitles([...unnamedDMs].reverse())
    const shuffled = disambiguateConnectorTitles([
      unnamedDMs[2],
      unnamedDMs[0],
      unnamedDMs[3],
      unnamedDMs[1],
    ])
    for (const thread of unnamedDMs) {
      expect(reversed.get(thread.id)).toBe(forward.get(thread.id))
      expect(shuffled.get(thread.id)).toBe(forward.get(thread.id))
    }
  })

  it("falls through to the id suffix for an unknown or missing kind", () => {
    const titles = disambiguateConnectorTitles([
      session({
        id: "a",
        title: "Ops",
        provider: "telegram",
        threadKind: "forum-topic",
        threadId: "topic:99881234",
      }),
      session({
        id: "b",
        title: "Ops",
        provider: "telegram",
        threadId: "chat:44225678",
      }),
    ])
    expect(titles.get("a")).toBe("Ops · 1234")
    expect(titles.get("b")).toBe("Ops · 5678")
  })

  it("mixes a resolving kind with an id suffix for the rest", () => {
    const titles = disambiguateConnectorTitles([
      dittoBoardGroup,
      dittoBoardChannel,
      session({
        id: "dm-1",
        title: "Ditto Board",
        provider: "telegram",
        threadKind: "dm",
        threadId: "user:1111",
      }),
      session({
        id: "dm-2",
        title: "Ditto Board",
        provider: "telegram",
        threadKind: "dm",
        threadId: "user:2222",
      }),
    ])
    expect(titles.get(dittoBoardGroup.id)).toBe("Ditto Board · Group")
    expect(titles.get(dittoBoardChannel.id)).toBe("Ditto Board · Channel")
    expect(titles.get("dm-1")).toBe("Ditto Board · 1111")
    expect(titles.get("dm-2")).toBe("Ditto Board · 2222")
  })

  it("widens the suffix when short tails would still collide", () => {
    const titles = disambiguateConnectorTitles([
      session({
        id: "a",
        title: "Team",
        provider: "telegram",
        threadKind: "dm",
        threadId: "user:11119999",
      }),
      session({
        id: "b",
        title: "Team",
        provider: "telegram",
        threadKind: "dm",
        threadId: "user:22229999",
      }),
    ])
    expect(titles.get("a")).toBe("Team · 11119999")
    expect(titles.get("b")).toBe("Team · 22229999")
  })

  it("scopes collisions per provider, so the same name in two folders is untouched", () => {
    const sessions = [
      session({
        id: "external:slack-d0b08kttems",
        title: "Ada Lovelace",
        provider: "slack",
        connector: "Slack",
        threadKind: "dm",
        threadId: "im:D0B08KTTEMS",
      }),
      session({
        id: "external:telegram-user-8657451945",
        title: "Ada Lovelace",
        provider: "telegram",
        connector: "Telegram",
        threadKind: "dm",
        threadId: "user:8657451945",
      }),
    ]
    const titles = disambiguateConnectorTitles(sessions)
    expect(titles.get("external:slack-d0b08kttems")).toBe("Ada Lovelace")
    expect(titles.get("external:telegram-user-8657451945")).toBe("Ada Lovelace")
    expect(connectorThreadQualifiers(sessions).size).toBe(0)
  })

  it("falls back to the connector name for a blank title", () => {
    const titles = disambiguateConnectorTitles([
      session({
        id: "a",
        title: "   ",
        provider: "telegram",
        connector: "Telegram",
        threadKind: "group",
        threadId: "chat:1",
      }),
    ])
    expect(titles.get("a")).toBe("Telegram")
  })

  it("disambiguates blank titles against each other too", () => {
    const titles = disambiguateConnectorTitles([
      session({
        id: "a",
        title: "",
        provider: "telegram",
        connector: "Telegram",
        threadKind: "dm",
        threadId: "user:1234",
      }),
      session({
        id: "b",
        title: "",
        provider: "telegram",
        connector: "Telegram",
        threadKind: "dm",
        threadId: "user:5678",
      }),
    ])
    expect(titles.get("a")).toBe("Telegram · 1234")
    expect(titles.get("b")).toBe("Telegram · 5678")
  })

  it("never returns an empty title", () => {
    const titles = disambiguateConnectorTitles([
      { ...session({ id: "a", title: "" }), metadata: null },
    ])
    expect(titles.get("a")).toBe("Untitled chat")
  })

  it("uses the session id when a colliding thread has no threadId", () => {
    const titles = disambiguateConnectorTitles([
      session({ id: "external:telegram-aaaa1111", title: "X", provider: "tg" }),
      session({ id: "external:telegram-bbbb2222", title: "X", provider: "tg" }),
    ])
    expect(titles.get("external:telegram-aaaa1111")).toBe("X · 1111")
    expect(titles.get("external:telegram-bbbb2222")).toBe("X · 2222")
  })
})

describe("connectorThreadQualifiers", () => {
  it("returns only the threads that need telling apart", () => {
    const qualifiers = connectorThreadQualifiers([
      dittoBoardGroup,
      dittoBoardChannel,
      session({
        id: "unique",
        title: "Halcyon Capital",
        provider: "telegram",
        threadKind: "group",
        threadId: "chat:7",
      }),
    ])
    expect(qualifiers.get(dittoBoardGroup.id)).toBe("Group")
    expect(qualifiers.get(dittoBoardChannel.id)).toBe("Channel")
    expect(qualifiers.has("unique")).toBe(false)
  })
})

describe("withConnectorTitleQualifier", () => {
  it("leaves a label alone without a qualifier", () => {
    expect(withConnectorTitleQualifier("#launch-week", undefined)).toBe(
      "#launch-week"
    )
  })

  it("appends the qualifier to a caller-derived label", () => {
    expect(withConnectorTitleQualifier("Ditto Board", "Channel")).toBe(
      "Ditto Board · Channel"
    )
  })
})

describe("connectorThreadBaseTitle", () => {
  it("prefers the title, then the connector, then the provider", () => {
    expect(connectorThreadBaseTitle(dittoBoardGroup)).toBe("Ditto Board")
    expect(
      connectorThreadBaseTitle(
        session({ id: "a", title: " ", provider: "telegram" })
      )
    ).toBe("Telegram")
    expect(
      connectorThreadBaseTitle(
        session({ id: "a", title: " ", provider: "tg", connector: "Telegram" })
      )
    ).toBe("Telegram")
  })
})
