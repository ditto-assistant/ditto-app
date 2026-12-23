import { describe, expect, it } from "vitest"
import {
  filterMobileHomeResults,
  type MobileHomeSearchResult,
} from "./MobileHomeSearch"
import { isMobileHomePath } from "./Shell"

const agent = (
  name: string,
  detail: string,
  unread = 0
): MobileHomeSearchResult => ({
  kind: "agent",
  key: `agent:${name}`,
  agent: { id: name } as never,
  name,
  detail,
  unread,
})
const app = (name: string, unread = 0): MobileHomeSearchResult => ({
  kind: "app",
  key: `app:${name}`,
  provider: name.toLowerCase(),
  name,
  detail: "",
  unread,
})

const ROWS = [
  agent("Ditto", "Trip planning for Lisbon"),
  agent("Ops agent", "Nightly deploy report", 2),
  agent("Research", "Competitor pricing"),
  app("Telegram", 3),
  app("Slack"),
]
const names = (rows: MobileHomeSearchResult[]) => rows.map((row) => row.name)

describe("filterMobileHomeResults", () => {
  it("finds a connected chat by name without duplicating it on the empty search screen", () => {
    const chat: MobileHomeSearchResult = {
      kind: "app",
      key: "thread:1",
      threadId: "1",
      name: "#launch-week",
      provider: "slack",
      detail: "Slack",
      unread: 2,
    }
    const rows = [...ROWS, chat]
    expect(names(filterMobileHomeResults(rows, "", "unread"))).toEqual([
      "Ops agent",
      "Telegram",
      "#launch-week",
    ])
    expect(filterMobileHomeResults(rows, "", "all")).toEqual(ROWS)
    expect(filterMobileHomeResults(rows, "Launch", "apps")).toEqual([chat])
    expect(filterMobileHomeResults(rows, "Launch", "agents")).toEqual([])
  })

  it("lists everything for an empty term on All", () => {
    expect(names(filterMobileHomeResults(ROWS, "  ", "all"))).toEqual([
      "Ditto",
      "Ops agent",
      "Research",
      "Telegram",
      "Slack",
    ])
  })

  it("matches names and the newest message, ignoring case", () => {
    expect(names(filterMobileHomeResults(ROWS, "OPS", "all"))).toEqual([
      "Ops agent",
    ])
    expect(names(filterMobileHomeResults(ROWS, "lisbon", "all"))).toEqual([
      "Ditto",
    ])
  })

  it("narrows by chip", () => {
    expect(names(filterMobileHomeResults(ROWS, "", "unread"))).toEqual([
      "Ops agent",
      "Telegram",
    ])
    expect(names(filterMobileHomeResults(ROWS, "", "apps"))).toEqual([
      "Telegram",
      "Slack",
    ])
    expect(names(filterMobileHomeResults(ROWS, "re", "agents"))).toEqual([
      "Ops agent",
      "Research",
    ])
  })
})

describe("isMobileHomePath", () => {
  it("lands on home only at the app root and the bare chat paths", () => {
    expect(isMobileHomePath("/")).toBe(true)
    expect(isMobileHomePath("/chat")).toBe(true)
    expect(isMobileHomePath("/chat/")).toBe(true)
    expect(isMobileHomePath("/chats")).toBe(true)
    expect(isMobileHomePath("/chat/t-ops")).toBe(false)
    expect(isMobileHomePath("/settings")).toBe(false)
  })
})
