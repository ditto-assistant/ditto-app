import { describe, expect, it } from "vitest"
import type { ChatTimelineEntry } from "@/lib/chatTimeline"
import type { Memory } from "@/types/memory"
import {
  agentActivityGroups,
  agentActivityGroupSummary,
  agentActivityMemberHidden,
} from "./agentActivityGroups"

// A row is a note when its id starts with "note:"; its sender is the rest.
const memory = (id: string): ChatTimelineEntry => ({
  key: `memory:${id}`,
  kind: "memory",
  message: { id } as Memory,
})
const day = (id: string): ChatTimelineEntry =>
  ({ key: `day:${id}`, kind: "day", at: new Date() }) as ChatTimelineEntry

const options = (pinned: string[] = []) => ({
  isNote: (m: Memory) => m.id.startsWith("note:"),
  senderOf: (m: Memory) => m.id.split(":")[1] ?? "",
  isPinned: (m: Memory) => pinned.includes(m.id),
})

describe("agentActivityGroups", () => {
  it("collapses a run of notes between real messages", () => {
    const timeline = [
      memory("human-1"),
      memory("note:Claude:1"),
      memory("note:Gmail Desk:2"),
      memory("note:Claude:3"),
      memory("human-2"),
    ]
    const groups = agentActivityGroups(timeline, options())
    const group = groups.get("memory:note:Claude:1")?.group
    expect(group).toBeDefined()
    expect(group!.memberKeys).toEqual([
      "memory:note:Claude:1",
      "memory:note:Gmail Desk:2",
      "memory:note:Claude:3",
    ])
    expect(group!.senders).toEqual(["Claude", "Gmail Desk"])
    expect(group!.messages).toBe(3)
    expect(groups.get("memory:note:Claude:3")).toEqual({ group, index: 2 })
    expect(groups.has("memory:human-1")).toBe(false)
    expect(groups.has("memory:human-2")).toBe(false)
  })

  it("never groups a lone note", () => {
    const groups = agentActivityGroups(
      [memory("human-1"), memory("note:Claude:1"), memory("human-2")],
      options()
    )
    expect(groups.size).toBe(0)
  })

  it("keeps the latest and live turns out of a run, splitting it there", () => {
    const groups = agentActivityGroups(
      [
        memory("note:A:1"),
        memory("note:B:2"),
        memory("note:C:live"),
        memory("note:D:3"),
        memory("note:E:4"),
      ],
      options(["note:C:live"])
    )
    expect(groups.has("memory:note:C:live")).toBe(false)
    expect(groups.get("memory:note:A:1")!.group.memberKeys).toEqual([
      "memory:note:A:1",
      "memory:note:B:2",
    ])
    expect(groups.get("memory:note:D:3")!.group.memberKeys).toEqual([
      "memory:note:D:3",
      "memory:note:E:4",
    ])
  })

  it("lets a day divider or any other row end a run", () => {
    const groups = agentActivityGroups(
      [
        memory("note:A:1"),
        memory("note:B:2"),
        day("d"),
        memory("note:C:3"),
        memory("note:D:4"),
      ],
      options()
    )
    expect(groups.get("memory:note:A:1")!.group.messages).toBe(2)
    expect(groups.get("memory:note:C:3")!.group.id).toBe("memory:note:C:3")
    expect(groups.has("day:d")).toBe(false)
  })

  it("counts unnamed senders without inventing a name", () => {
    const groups = agentActivityGroups(
      [memory("note::1"), memory("note::2")],
      options()
    )
    const group = groups.get("memory:note::1")!.group
    expect(group.senders).toEqual([])
    expect(group.messages).toBe(2)
  })
})

describe("runs of Discord events", () => {
  const discord = {
    ...options(),
    // "note:Discord:<where>:<n>"; anything else is not a Discord event.
    discordSourceOf: (m: Memory) =>
      m.id.startsWith("note:Discord:") ? (m.id.split(":")[2] ?? "") : null,
  }

  it("names each distinct channel once, in first-seen order", () => {
    const groups = agentActivityGroups(
      [
        memory("note:Discord:SN118 #118:1"),
        memory("note:Discord:SN118 #118:2"),
        memory("note:Discord:SN64 #64:3"),
        memory("note:Discord::4"),
      ],
      discord
    )
    const group = groups.get("memory:note:Discord:SN118 #118:1")!.group
    expect(group.discordSources).toEqual(["SN118 #118", "SN64 #64"])
    expect(agentActivityGroupSummary(group)).toEqual({
      names: "SN118 #118, SN64 #64",
      more: 0,
    })
  })

  it("stays an ordinary run when other agent traffic is in it", () => {
    const groups = agentActivityGroups(
      [memory("note:Discord:SN118 #118:1"), memory("note:Claude:2")],
      discord
    )
    const group = groups.get("memory:note:Claude:2")!.group
    expect(group.discordSources).toBeUndefined()
    expect(agentActivityGroupSummary(group).names).toBe("Discord, Claude")
  })
})

describe("agentActivityGroupSummary", () => {
  it("names two senders and counts the rest", () => {
    const group = {
      id: "g",
      memberKeys: [],
      senders: ["Claude", "Gmail Desk", "Codex", "Cursor", "Grok Bot"],
      messages: 12,
    }
    expect(agentActivityGroupSummary(group)).toEqual({
      names: "Claude, Gmail Desk",
      more: 3,
    })
    expect(
      agentActivityGroupSummary({ ...group, senders: ["Claude"] })
    ).toEqual({ names: "Claude", more: 0 })
  })
})

describe("agentActivityMemberHidden", () => {
  const position = {
    group: {
      id: "memory:note:a",
      memberKeys: ["memory:note:a", "memory:note:b"],
      senders: [],
      messages: 2,
    },
    index: 1,
  }

  it("shows an entry outside any group, and members of an open group", () => {
    expect(agentActivityMemberHidden(undefined, false, "memory:x", null)).toBe(
      false
    )
    expect(
      agentActivityMemberHidden(position, true, "memory:note:b", null)
    ).toBe(false)
  })

  it("folds members of a closed group away", () => {
    expect(
      agentActivityMemberHidden(position, false, "memory:note:b", null)
    ).toBe(true)
    expect(
      agentActivityMemberHidden(position, false, "memory:note:b", "memory:z")
    ).toBe(true)
  })

  it("keeps only the audited member of a closed group on the page", () => {
    expect(
      agentActivityMemberHidden(
        position,
        false,
        "memory:note:b",
        "memory:note:b"
      )
    ).toBe(false)
    expect(
      agentActivityMemberHidden(
        position,
        false,
        "memory:note:a",
        "memory:note:b"
      )
    ).toBe(true)
  })
})
