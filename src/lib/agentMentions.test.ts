import { describe, expect, it } from "vitest"
import {
  addComposerMention,
  agentMentionToken,
  composerMentionDisplayToken,
  extractStructuredMentions,
  rehydrateDisplayMentions,
  removeComposerMentionBeforeCaret,
  serializeComposerMentions,
  userMentionToken,
} from "@/lib/contextMentions"
import {
  decorateContextMentionsForMarkdown,
  resolveContextMentionDisplay,
} from "@/lib/contextMentionPresentation"
import { mentionAllowedByPolicy } from "@/lib/mentionToolPolicy"
import { splitSerializedContextMentions } from "@/components/ContextMentionText"
import {
  findExactOwningCompanyId,
  toMentionablePerson,
} from "@/hooks/useMentionableParticipants"

describe("agent and user mentions", () => {
  it("builds canonical tokens matching backend format and serializes cleanly", () => {
    const token = agentMentionToken("Research Assistant", "agent-res-1")
    expect(token).toBe("@agent:research-assistant--agent-res-1")
    const userToken = userMentionToken("@alice", "uid-alice")
    expect(userToken).toBe("@user:alice--uid-alice")

    const mentions = addComposerMention([], {
      mention: { type: "agent", id: "agent-res-1", token },
      displayToken: composerMentionDisplayToken("Research Assistant"),
    })
    const serialized = serializeComposerMentions(
      "Ask @Research Assistant to look into X",
      mentions
    )
    expect(serialized).toBe(
      "Ask @agent:research-assistant--agent-res-1 to look into X"
    )
    expect(extractStructuredMentions(mentions.map((m) => m.mention))).toEqual([
      {
        type: "agent",
        id: "agent-res-1",
        token: "@agent:research-assistant--agent-res-1",
      },
    ])
  })

  it("removes a whole agent mention token on Backspace", () => {
    const token = agentMentionToken("Researcher", "agent-1")
    const mentions = [
      {
        mention: { type: "agent" as const, id: "agent-1", token },
        displayToken: "@Researcher",
      },
    ]
    const removed = removeComposerMentionBeforeCaret(
      "Hey @Researcher ",
      "Hey @Researcher ".length,
      mentions
    )
    expect(removed).toEqual({ message: "Hey ", caret: 4 })
  })

  it("rehydrates display mentions from a reloaded draft without prefix collisions", () => {
    const tokenShort = agentMentionToken("Research", "a-short")
    const tokenLong = agentMentionToken("Research Assistant", "a-long")
    const tokenAlice = userMentionToken("@alice", "u-alice")
    const found = rehydrateDisplayMentions(
      "Please ask @Research Assistant，then @Research. Ignore @alice-2 and @alice.smith!",
      [
        {
          displayToken: "@Research",
          mention: { type: "agent", id: "a-short", token: tokenShort },
        },
        {
          displayToken: "@Research Assistant",
          mention: { type: "agent", id: "a-long", token: tokenLong },
        },
        {
          displayToken: "@alice",
          mention: { type: "user", id: "u-alice", token: tokenAlice },
        },
      ]
    )
    expect(found.map((m) => m.mention.id)).toEqual(["a-long", "a-short"])

    // Agent and user mentions sharing an exact display token replace each other.
    const merged = addComposerMention(
      [
        {
          displayToken: "@Alex",
          mention: {
            type: "agent",
            id: "agent-alex",
            token: "@agent:alex--agent-alex",
          },
        },
      ],
      {
        displayToken: "@Alex",
        mention: {
          type: "user",
          id: "uid-alex",
          token: "@user:alex--uid-alex",
        },
      }
    )
    expect(merged).toHaveLength(1)
    expect(merged[0]?.mention.type).toBe("user")
  })

  it("serializes overlapping display mentions longest-first regardless of pick order", () => {
    const tokenShort = agentMentionToken("Research", "a-short")
    const tokenLong = agentMentionToken("Research Assistant", "a-long")
    const serialized = serializeComposerMentions(
      "Ask @Research and @Research Assistant",
      [
        {
          displayToken: "@Research",
          mention: { type: "agent", id: "a-short", token: tokenShort },
        },
        {
          displayToken: "@Research Assistant",
          mention: { type: "agent", id: "a-long", token: tokenLong },
        },
      ]
    )
    expect(serialized).toBe(`Ask ${tokenShort} and ${tokenLong}`)
  })

  it("splits and decorates serialized agent/user mentions for chips and markdown", () => {
    const text =
      "Ask @agent:research-assistant--agent-1 and @user:alice--uid-2 to review"
    const segments = splitSerializedContextMentions(text)
    const mentionKinds = segments
      .filter((s) => s.mention)
      .map((s) => ({ kind: s.mention?.kind, label: s.mention?.label }))
    expect(mentionKinds).toEqual([
      { kind: "agent", label: "@Research Assistant" },
      { kind: "user", label: "@alice" },
    ])

    const md = decorateContextMentionsForMarkdown(
      "Ask @agent:researcher--agent-1 and `@agent:ignored--id`"
    )
    expect(md).toContain(
      "[researcher--agent-1](ditto-context://agent/researcher--agent-1)"
    )
    expect(md).toContain("`@agent:ignored--id`")

    const display = resolveContextMentionDisplay("agent", "researcher--agent-1")
    expect(display.label).toBe("@Researcher")
    expect(display.accessibleLabel).toBe("Agent: Researcher")

    const withColons = splitSerializedContextMentions(
      "@agent:main-agent--main:app_123: check @agent:ns--org/team+ops. and @user:alice--u-42. plus @app:github:status"
    )
    const colonMentions = withColons
      .filter((s) => s.mention)
      .map((s) => ({ kind: s.mention?.kind, id: s.mention?.id }))
    expect(colonMentions).toEqual([
      { kind: "agent", id: "main-agent--main:app_123" },
      { kind: "agent", id: "ns--org/team+ops" },
      { kind: "user", id: "alice--u-42" },
      { kind: "app", id: "github" },
    ])
    expect(withColons.map((s) => s.text).join("")).toBe(
      "@agent:main-agent--main:app_123: check @agent:ns--org/team+ops. and @user:alice--u-42. plus @app:github:status"
    )
  })

  it("always allows agent and user mentions under restricted tool policies", () => {
    const restricted = {
      kind: "restricted" as const,
      connections: new Set<string>(),
    }
    expect(
      mentionAllowedByPolicy({ kind: "agent", id: "agent-1" }, restricted)
    ).toBe(true)
    expect(
      mentionAllowedByPolicy({ kind: "user", id: "uid-1" }, restricted)
    ).toBe(true)
  })

  it("only resolves company mention rosters by exact mainKgID match", () => {
    const companies = [{ id: "co-1", mainKgID: "kg-acme" }]
    expect(
      findExactOwningCompanyId({ kgID: "kg-acme", isMain: false }, companies)
    ).toBe("co-1")
    // Must not fall back to the user's sole company on an unrelated shared graph.
    expect(
      findExactOwningCompanyId(
        { kgID: "kg-other-shared", isMain: false },
        companies
      )
    ).toBe("")
    expect(
      findExactOwningCompanyId({ kgID: "kg-acme", isMain: true }, companies)
    ).toBe("")
  })

  it("keeps fallback user mention labels identical before and after sending", () => {
    const memberWithoutHandle = {
      userUid: "u-alice",
      handle: "",
      name: "Alice Smith",
      email: "alice@example.com",
      role: "member",
    }
    const person = toMentionablePerson(memberWithoutHandle, "u-self")
    expect(person).not.toBeNull()
    const displayToken = composerMentionDisplayToken(
      person!.handle.replace(/^@/, "")
    )
    const serializedToken = userMentionToken(person!.handle, person!.uid)
    const rendered = resolveContextMentionDisplay(
      "user",
      serializedToken.replace(/^@user:/, "")
    )
    expect(displayToken).toBe("@alice-smith")
    expect(rendered.label).toBe(displayToken)
    expect(toMentionablePerson(memberWithoutHandle, "u-alice")).toBeNull()
  })
})
