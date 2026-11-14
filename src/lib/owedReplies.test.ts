import { beforeEach, describe, expect, it } from "vitest"
import { createRoot } from "solid-js"
import {
  OwedRepliesResponseSchema,
  type OwedReply,
  OwedReplyDraftSchema,
} from "@/api/owedReplies"
import { handleSimulatorRoutes } from "@/simulator/routes"
import {
  createOwedReplyMarks,
  initials,
  nextWeek,
  orderOwedReplies,
  owedAge,
  owedPeople,
  tomorrowMorning,
} from "./owedReplies"

const now = new Date("2026-11-13T12:00:00Z").getTime()
const item = (over: Partial<OwedReply>): OwedReply => ({
  id: "m",
  sessionId: "external:x",
  messageId: "p",
  provider: "slack",
  kind: "question",
  status: "unanswered",
  person: { name: "Elena Sosa", id: "U-elena" },
  quote: "When?",
  gist: "",
  importance: 2,
  sentAt: new Date(now - 3_600_000).toISOString(),
  ...over,
})

describe("owedAge", () => {
  it("uses the coarsest honest unit", () => {
    const ago = (ms: number) => new Date(now - ms).toISOString()
    expect(owedAge(ago(10 * 60_000), now)).toEqual({ unit: "now" })
    expect(owedAge(ago(5 * 3_600_000), now)).toEqual({
      unit: "hours",
      count: 5,
    })
    expect(owedAge(ago(9 * 86_400_000), now)).toEqual({
      unit: "days",
      count: 9,
    })
    expect(owedAge(ago(20 * 86_400_000), now)).toEqual({
      unit: "weeks",
      count: 2,
    })
    expect(owedAge("not a date", now)).toEqual({ unit: "now" })
  })
})

describe("ordering and people", () => {
  it("puts important first, then whoever waited longest", () => {
    const ordered = orderOwedReplies([
      item({ id: "new", sentAt: new Date(now - 1e6).toISOString() }),
      item({ id: "old", sentAt: new Date(now - 9e8).toISOString() }),
      item({ id: "urgent", importance: 3 }),
    ])
    expect(ordered.map((i) => i.id)).toEqual(["urgent", "old", "new"])
  })

  it("counts each person once", () => {
    const people = owedPeople([
      item({ id: "a" }),
      item({ id: "b" }),
      item({ id: "c", person: { name: "Leo Park" } }),
    ])
    expect(people.map((p) => p.name)).toEqual(["Elena Sosa", "Leo Park"])
    expect(initials("Elena Sosa")).toBe("ES")
    expect(initials("pixelfox")).toBe("P")
  })
})

describe("snooze times", () => {
  it("lands on a morning in the future", () => {
    const friday = new Date(2026, 10, 13, 15, 0)
    expect(new Date(tomorrowMorning(friday)).getDate()).toBe(14)
    const monday = new Date(nextWeek(friday))
    expect(monday.getDay()).toBe(1)
    expect(monday.getHours()).toBe(9)
    expect(monday.getTime()).toBeGreaterThan(friday.getTime())
  })
})

describe("marks", () => {
  beforeEach(() => localStorage.clear())

  it("hides done and snoozed items per account, and restores them", () => {
    let uid = "u1"
    // Marks are written from event handlers, never inside a computation.
    const { marks, dispose } = createRoot((dispose) => ({
      marks: createOwedReplyMarks(() => uid),
      dispose,
    }))
    const a = item({ id: "a" })
    const b = item({ id: "b" })
    marks.markDone("a")
    marks.snooze("b", Date.now() + 60_000)
    expect(marks.isHidden(a)).toBe(true)
    expect(marks.isHidden(b)).toBe(true)
    // A snooze that has run out shows the item again.
    expect(marks.isHidden(b, Date.now() + 120_000)).toBe(false)
    marks.restore("a")
    expect(marks.isHidden(a)).toBe(false)
    // Another account on the same device sees nothing of this one's.
    uid = "u2"
    expect(marks.isHidden(b)).toBe(false)
    dispose()
  })
})

describe("simulator contract", () => {
  it("serves a list and drafts that parse with the app's schemas", () => {
    const list = handleSimulatorRoutes("/api/v5/owed-replies", "GET", undefined)
    const parsed = OwedRepliesResponseSchema.parse(list?.body)
    expect(parsed.items.length).toBeGreaterThanOrEqual(4)
    expect(new Set(parsed.items.map((i) => i.provider))).toEqual(
      new Set(["slack", "telegram", "discord"])
    )
    for (const owed of parsed.items) {
      for (const tone of ["", "shorter", "warmer", "more_detail"]) {
        const res = handleSimulatorRoutes(
          "/api/v5/owed-replies/draft",
          "POST",
          JSON.stringify({ sessionId: owed.sessionId, id: owed.id, tone })
        )
        expect(res?.status).toBe(200)
        expect(
          OwedReplyDraftSchema.parse(res?.body).text.length
        ).toBeGreaterThan(5)
      }
    }
    const missing = handleSimulatorRoutes(
      "/api/v5/owed-replies/draft",
      "POST",
      JSON.stringify({ sessionId: "external:x", id: "nope" })
    )
    expect(missing?.status).toBe(404)
  })
})
