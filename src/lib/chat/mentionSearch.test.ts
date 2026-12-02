import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import {
  detectComposerMentionTrigger,
  isMentionableDittoAgent,
  mentionMatchesQuery,
  mentionMatchScore,
  mergeMentionableDittoAgents,
  reconcileDismissedMentionAtPos,
} from "./mentionSearch"

function makeAgent(
  id: string,
  name: string,
  overrides: Partial<ChatAgent> = {}
): ChatAgent {
  return {
    id,
    kind: "chat",
    name,
    mainThreadId: id,
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
    ...overrides,
  }
}

describe("isMentionableDittoAgent & mergeMentionableDittoAgents", () => {
  it("keeps real Ditto agents and excludes connector chat threads, MCP containers, and router endpoints", () => {
    const main = makeAgent("main", "Main Agent", { kind: "main" })
    const subnet = makeAgent("agent-subnet", "subnet")
    const gmailOpp = makeAgent("agent-gmail", "Gmail Opportunities Collector")
    const smsThread = makeAgent("connector-sms-1", "(205) 582-8488", {
      kind: "connector",
    })
    const slackChannel = makeAgent("connector-slack-1", "#subnet", {
      kind: "connector",
      metadata: { provider: "slack" },
    })
    const legacyWhatsApp = makeAgent("wa-1", "Subnet Summer - τ", {
      kind: "chat",
      metadata: { provider: "whatsapp" },
    })
    const mcpContainer = makeAgent("external:claude-code-1", "Claude Code", {
      kind: "mcp",
    })
    const mcpAuto = makeAgent("auto-mcp", "Auto MCP", {
      kind: "chat",
      metadata: { mcpAutoCreated: true },
    })
    const routerEndpoint = makeAgent(
      "external:inference-abcdef012345",
      "Router",
      { kind: "chat" }
    )
    const archived = makeAgent("agent-old", "Old Agent", { status: "archived" })
    const keeper = makeAgent("ditto-instruction-sync", "Instructions")

    expect(isMentionableDittoAgent(main)).toBe(true)
    expect(isMentionableDittoAgent(subnet)).toBe(true)
    expect(isMentionableDittoAgent(gmailOpp)).toBe(true)

    expect(isMentionableDittoAgent(smsThread)).toBe(false)
    expect(isMentionableDittoAgent(slackChannel)).toBe(false)
    expect(isMentionableDittoAgent(legacyWhatsApp)).toBe(false)
    expect(isMentionableDittoAgent(mcpContainer)).toBe(false)
    expect(isMentionableDittoAgent(mcpAuto)).toBe(false)
    expect(isMentionableDittoAgent(routerEndpoint)).toBe(false)
    expect(isMentionableDittoAgent(archived)).toBe(false)
    expect(isMentionableDittoAgent(keeper)).toBe(false)
  })

  it("merges sidebar Ditto agents when primary list was filled with connector rows, deduplicating by ID and scoping by Space", () => {
    const primary = [
      makeAgent("main", "Main Agent", { kind: "main" }),
      makeAgent("connector-1", "(205) 582-8488", { kind: "connector" }),
      makeAgent("connector-2", "#subnet", { kind: "connector" }),
    ]
    const sidebar = [
      makeAgent("main", "Main Agent", { kind: "main" }),
      makeAgent("agent-subnet", "subnet"),
      makeAgent("agent-gmail", "Gmail Opportunities Collector"),
      makeAgent("other-space-agent", "Other Space Agent", {
        kgId: "app_other_u1",
      }),
    ]

    const merged = mergeMentionableDittoAgents(primary, sidebar, "")
    expect(merged.map((a) => a.id)).toEqual([
      "main",
      "agent-subnet",
      "agent-gmail",
    ])
  })

  it("merges sidebar live avatar metadata onto matching primary rows while preserving primary metadata when sidebar omits it", () => {
    const primary = [
      makeAgent("agent-search", "Search", { metadata: {} }),
      makeAgent("agent-alpha", "alpha research", {
        metadata: { avatar: { color: "amber", shape: "bean" } },
      }),
    ]
    const sidebar = [
      makeAgent("agent-search", "Search", {
        metadata: {
          avatar: { color: "violet", shape: "ears" },
          description: "Web search specialist",
        },
      }),
      makeAgent("agent-alpha", "alpha research", { metadata: {} }),
    ]

    const merged = mergeMentionableDittoAgents(primary, sidebar, "")
    expect(merged).toHaveLength(2)
    expect(merged[0]?.metadata).toEqual({
      avatar: { color: "violet", shape: "ears" },
      description: "Web search specialist",
    })
    expect(merged[1]?.metadata).toEqual({
      avatar: { color: "amber", shape: "bean" },
    })
  })
})

describe("detectComposerMentionTrigger", () => {
  it("supports spaces inside @ search queries", () => {
    expect(detectComposerMentionTrigger("talk to @gmail op", 17)).toEqual({
      startPos: 8,
      query: "gmail op",
    })
    expect(detectComposerMentionTrigger("talk to @gmail ", 15)).toEqual({
      startPos: 8,
      query: "gmail ",
    })
    expect(detectComposerMentionTrigger("@Team Sync Planner", 18)).toEqual({
      startPos: 0,
      query: "Team Sync Planner",
    })
  })

  it("ignores emails, leading spaces right after @, raw structured tokens with spaces, and newlines", () => {
    expect(detectComposerMentionTrigger("alice@example.com", 17)).toBeNull()
    expect(detectComposerMentionTrigger("meet @ 5pm", 10)).toBeNull()
    expect(detectComposerMentionTrigger("Use @app:notion later", 21)).toBeNull()
    expect(detectComposerMentionTrigger("talk to @gmail\nop", 17)).toBeNull()
  })

  it("stays closed after Escape dismisses that @ position, and re-opens on a new @", () => {
    expect(
      detectComposerMentionTrigger("meet me @the office", 19, {
        dismissedAtPos: 8,
      })
    ).toBeNull()

    expect(
      detectComposerMentionTrigger("meet me @the office with @subnet", 32, {
        dismissedAtPos: 8,
      })
    ).toEqual({
      startPos: 25,
      query: "subnet",
    })
  })

  it("does not re-open while typing after an already-committed multi-word mention", () => {
    const committed = [
      {
        displayToken: "@Gmail Opportunities Collector",
        mention: {
          type: "agent" as const,
          id: "agent-gmail",
          token: "@agent:gmail-opportunities-collector--agent-gmail",
        },
      },
    ]
    const text = "talk to @Gmail Opportunities Collector check my inbox"
    expect(
      detectComposerMentionTrigger(text, text.length, {
        committedMentions: committed,
      })
    ).toBeNull()
    // Caret exactly at the end of the committed token stays suppressed.
    const tokenEnd =
      text.indexOf("@Gmail Opportunities Collector") +
      "@Gmail Opportunities Collector".length
    expect(
      detectComposerMentionTrigger(text, tokenEnd, {
        committedMentions: committed,
      })
    ).toBeNull()
    // Caret strictly inside the committed token stays suppressed.
    expect(
      detectComposerMentionTrigger(text, tokenEnd - 10, {
        committedMentions: committed,
      })
    ).toBeNull()
  })
})

describe("reconcileDismissedMentionAtPos", () => {
  it("keeps dismissal when continuing to type after the dismissed @", () => {
    expect(
      reconcileDismissedMentionAtPos(
        "talk to @google dr",
        "talk to @google drive tomorrow",
        30,
        8
      )
    ).toBe(8)
  })

  it("shifts dismissal right when inserting a new @ at the same offset so the new @ is not suppressed", () => {
    // User dismissed @old at index 6, placed caret at 6, and typed @foo.
    const shifted = reconcileDismissedMentionAtPos(
      "hello @old",
      "hello @foo@old",
      10,
      6
    )
    expect(shifted).toBe(10)
    expect(
      detectComposerMentionTrigger("hello @foo@old", 10, {
        dismissedAtPos: shifted,
      })
    ).toEqual({ startPos: 6, query: "foo" })
  })

  it("clears dismissal when replacing the dismissed mention with a different one", () => {
    expect(
      reconcileDismissedMentionAtPos("hello @old", "hello @foo", 10, 6)
    ).toBeNull()
  })

  it("clears dismissal when the dismissed @ is deleted", () => {
    expect(
      reconcileDismissedMentionAtPos("hello @old", "hello old", 6, 6)
    ).toBeNull()
  })

  it("preserves dismissal when an equal-length edit before the dismissed @ leaves it intact", () => {
    const kept = reconcileDismissedMentionAtPos(
      "hello @old",
      "howdy @old",
      5,
      6
    )
    expect(kept).toBe(6)
    expect(
      detectComposerMentionTrigger("howdy @old", 10, { dismissedAtPos: kept })
    ).toBeNull()
  })
})

describe("mentionMatchesQuery & mentionMatchScore", () => {
  const subnet = {
    label: "subnet",
    detail: "Ditto agent",
    token: "@agent:subnet--agent-subnet",
  }
  const subnetOther = {
    label: "alpha subnet helper",
    detail: "Ditto agent",
    token: "@agent:alpha-subnet-helper--agent-2",
  }
  const gmailOpp = {
    label: "Gmail Opportunities Collector",
    detail: "Ditto agent",
    token: "@agent:gmail-opportunities-collector--agent-gmail",
  }

  it("matches multi-word queries contiguously and by tokens", () => {
    expect(mentionMatchesQuery(gmailOpp, "gmail op")).toBe(true)
    expect(mentionMatchesQuery(gmailOpp, "gmail coll")).toBe(true)
    expect(mentionMatchesQuery(gmailOpp, "gmail zebra")).toBe(false)
  })

  it("ranks exact and prefix label matches above substring matches", () => {
    expect(mentionMatchScore(subnet, "subnet")).toBeLessThan(
      mentionMatchScore(subnetOther, "subnet")
    )
    expect(mentionMatchScore(gmailOpp, "gmail op")).toBe(1)
  })
})
