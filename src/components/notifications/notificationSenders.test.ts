import { describe, expect, it } from "vitest"
import type { Notification } from "./notificationList"
import { groupBySender, isHandledApproval } from "./notificationSenders"

const t = ((text: string) => text) as never
let clock = 100
const entry = (id: string, more: Partial<Notification> = {}): Notification => ({
  id: `srv:${id}`,
  serverId: id,
  kind: "system",
  title: id,
  body: "",
  timestamp: clock--,
  ...more,
})
const reply = (id: string, sessionId: string) =>
  entry(id, {
    kind: "agent_job",
    serverKind: "turn_completed",
    title: "Ditto replied",
    thread: { graphId: "", sessionId },
  })
const rows = (entries: Notification[], names = new Map<string, string>()) =>
  groupBySender(entries, names, t).map(({ name, entries }) => [
    name,
    ...entries.map((item) => item.serverId),
  ])

describe("groupBySender", () => {
  it("gives each agent, workflow and family of alerts one row", () => {
    expect(
      rows(
        [
          reply("r1", "a"),
          entry("w1", { groupKey: "workflow:1", title: "PR digest" }),
          reply("r2", "b"),
          reply("r3", "a"),
          entry("w2", { groupKey: "workflow:1", title: "PR digest" }),
          entry("f1", { kind: "friend" }),
        ],
        new Map([["a", "Research"]])
      )
    ).toEqual([
      ["Research", "r1", "r3"],
      ["PR digest", "w1", "w2"],
      ["Ditto", "r2"],
      ["Friends", "f1"],
    ])
  })

  it("never folds a row that still offers something to do", () => {
    const groups = rows([
      entry("a", { keyCredit: {} }),
      entry("b"),
      entry("c", { actionable: true }),
      entry("d", { kind: "tool_approval", outcomeUnknown: true, done: true }),
      entry("e"),
    ])
    expect(groups).toEqual([
      ["a", "a"],
      ["Ditto", "b", "e"],
      ["c", "c"],
      ["d", "d"],
    ])
  })
})

describe("isHandledApproval", () => {
  const approval = (more: Partial<Notification>) =>
    isHandledApproval(entry("x", { kind: "tool_approval", ...more }))

  it("folds only answered approvals that ran or were declined", () => {
    expect(approval({ done: true })).toBe(true)
    expect(approval({ actionable: false })).toBe(true)
    expect(approval({})).toBe(false)
    expect(approval({ approvalId: "a" })).toBe(false)
    expect(approval({ done: true, outcomeUnknown: true })).toBe(false)
    expect(approval({ done: true, approvalNotice: "Not run" })).toBe(false)
  })
})
