import { describe, expect, it } from "vitest"
import {
  addComposerMention,
  agentForMention,
  agentMentionToken,
  composerMentionDisplayToken,
  extractStructuredMentions,
  legacyMainAgentMentions,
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

  it.each(["main", "main:app_123"])(
    "still routes an older draft that calls %s by its old default name",
    (id) => {
      const main = {
        displayToken: "@Ditto",
        mention: { type: "agent" as const, id, token: `@agent:ditto--${id}` },
      }
      const named = {
        displayToken: "@Main Agent",
        mention: { type: "agent" as const, id: "a1", token: "@agent:x--a1" },
      }
      for (const text of ["@Main Agent hi", "@Main Ditto hi"])
        expect(
          rehydrateDisplayMentions(text, [
            main,
            ...legacyMainAgentMentions([main]),
          ]).map((found) => found.mention.id)
        ).toEqual([id])
      // An agent the user really named that keeps its mention.
      expect(
        rehydrateDisplayMentions("@Main Agent hi", [
          main,
          named,
          ...legacyMainAgentMentions([main, named]),
        ]).map((found) => found.mention.id)
      ).toEqual(["a1"])
    }
  )

  it("leaves mentions that were already picked alone", () => {
    const agent = (name: string, id: string) => ({
      displayToken: `@${name}`,
      mention: {
        type: "agent" as const,
        id,
        token: agentMentionToken(name, id),
      },
    })
    const first = agent("Bot", "a1")
    const second = agent("Bot", "a2")
    const find = (
      text: string,
      candidates: Parameters<typeof rehydrateDisplayMentions>[1],
      committed: Parameters<typeof rehydrateDisplayMentions>[2]
    ) =>
      rehydrateDisplayMentions(text, candidates, committed).map(
        (found) => found.mention.id
      )
    // The second of two agents with one name was picked: it stays picked.
    expect(find("@Bot hi, @Bot", [first, second], [second])).toEqual([])
    // An agent's name inside a picked workflow's name is not that agent.
    const workflow = {
      displayToken: "@Bot report",
      mention: {
        type: "workflow" as const,
        id: "w1",
        token: "@workflow:bot-report-w1",
      },
    }
    expect(find("@Bot report and @Bot report", [first], [workflow])).toEqual([])
    expect(find("@Bot report and @Bot", [first], [workflow])).toEqual(["a1"])
    // A longer name still wins over a shorter one picked in another chat.
    expect(
      find("@Bot Computer go", [first, agent("Bot Computer", "a3")], [first])
    ).toEqual(["a3"])
  })

  it("finds the agent a sent mention stands for, renamed or not", () => {
    const agents = [
      { id: "main", name: "Ditto" },
      { id: "agent-1", name: "QA test 0101 chat" },
    ]
    const sent = agentMentionToken("QA test 0101 chat", "agent-1")
    expect(agentForMention(sent, agents)).toBe(agents[1])
    expect(agentForMention("old--name--agent-1", agents)).toBe(agents[1])
    expect(agentForMention("gone--agent-2", agents)).toBeUndefined()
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

  it("decorates serialized agent/user mentions for markdown", () => {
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

    expect(
      decorateContextMentionsForMarkdown(
        "@agent:main-agent--main:app_123: check @agent:ns--org/team+ops. and @user:alice--u-42. plus @app:github:status"
      )
    ).toBe(
      "[main-agent--main:app_123](ditto-context://agent/main-agent--main:app_123): check [ns--org/team+ops](ditto-context://agent/ns--org/team+ops). and [alice--u-42](ditto-context://user/alice--u-42). plus [github](ditto-context://app/github):status"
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
