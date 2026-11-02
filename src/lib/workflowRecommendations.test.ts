import { beforeEach, describe, expect, it } from "vitest"
import type { WorkflowRecommendation } from "@/api/workflowRecommendations"
import {
  cadenceLine,
  dismissedStarterIds,
  dismissStarter,
  evidenceLine,
  markRecommendationsSeen,
  readStarterRecord,
  seenRecommendationIds,
  STARTER_WINDOW_MS,
  starterDecision,
  starterLabel,
  strongestRecommendation,
  unseenRecommendationCount,
  writeStarterRecord,
} from "./workflowRecommendations"

const t = (key: string, params?: Record<string, string | number>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name]))

const rec = (
  id: string,
  confidence: number,
  extra: Partial<WorkflowRecommendation> = {}
): WorkflowRecommendation => ({
  id,
  title: `Title ${id}`,
  summary: "",
  why: "",
  confidence,
  cadence: { kind: "irregular", note: "" },
  suggestedSchedule: undefined,
  occurrences: [],
  status: "open",
  ...extra,
})

beforeEach(() => window.localStorage.clear())

describe("evidenceLine", () => {
  const now = new Date("2026-09-30T12:00:00Z")
  const at = (iso: string) => ({
    pairId: "p",
    sessionId: "s",
    title: "",
    at: iso,
    sourceKind: "chat" as const,
  })

  it("counts the times, since the oldest", () => {
    expect(
      evidenceLine(
        [
          at("2026-09-28T12:00:00Z"),
          at("2026-09-21T12:00:00Z"),
          at("2026-09-14T12:00:00Z"),
          at("2026-09-02T12:00:00Z"),
        ],
        t,
        now
      )
    ).toBe("You asked for this 4 times since Sep 2")
  })

  it("says once plainly, and nothing without evidence", () => {
    expect(evidenceLine([at("2026-09-02T12:00:00Z")], t, now)).toBe(
      "You asked for this on Sep 2"
    )
    expect(evidenceLine([], t, now)).toBe("")
  })

  it("names the year outside the current one", () => {
    expect(
      evidenceLine(
        [at("2026-01-05T12:00:00Z"), at("2025-12-29T12:00:00Z")],
        t,
        now
      )
    ).toBe("You asked for this 2 times since Dec 29, 2025")
  })
})

describe("cadenceLine", () => {
  it("names a regular rhythm with the server's detail", () => {
    expect(
      cadenceLine(
        rec("a", 1, { cadence: { kind: "weekly", note: "Mondays" } }),
        t
      )
    ).toBe("Looks weekly · Mondays")
  })

  it("does not repeat the rhythm", () => {
    expect(
      cadenceLine(
        rec("a", 1, { cadence: { kind: "weekly", note: "Every week" } }),
        t
      )
    ).toBe("Looks weekly")
    expect(
      cadenceLine(rec("a", 1, { cadence: { kind: "daily", note: "" } }), t)
    ).toBe("Looks daily")
  })

  it("claims no rhythm for an irregular one", () => {
    expect(cadenceLine(rec("a", 1), t)).toBe("")
    expect(
      cadenceLine(
        rec("a", 1, {
          suggestedSchedule: {
            runMode: "recurring",
            cron: "0 9 * * 1",
            timezone: "",
            note: "Mondays at 9:00",
          },
        }),
        t
      )
    ).toBe("Mondays at 9:00")
  })
})

describe("starterLabel", () => {
  it("reads as a sentence, keeping acronyms and names", () => {
    expect(starterLabel("Weekly PR digest", t)).toBe(
      "Turn your weekly PR digest into a workflow"
    )
    expect(starterLabel("PR digest", t)).toBe(
      "Turn your PR digest into a workflow"
    )
    expect(starterLabel("GitHub triage", t)).toBe(
      "Turn your GitHub triage into a workflow"
    )
  })
})

describe("seen suggestions (the nav count)", () => {
  it("counts the unseen ones per user until marked seen", () => {
    const list = [rec("a", 0.9), rec("b", 0.5)]
    expect(unseenRecommendationCount("u1", list)).toBe(2)
    markRecommendationsSeen("u1", ["a", "b"])
    expect(unseenRecommendationCount("u1", list)).toBe(0)
    // Another account on this device has seen nothing.
    expect(unseenRecommendationCount("u2", list)).toBe(2)
    // A new suggestion counts again.
    expect(unseenRecommendationCount("u1", [...list, rec("c", 0.9)])).toBe(1)
    expect([...seenRecommendationIds("u1")]).toEqual(["a", "b"])
  })

  it("is zero when signed out", () => {
    expect(unseenRecommendationCount("", [rec("a", 1)])).toBe(0)
  })
})

describe("the weekly starter", () => {
  const now = Date.parse("2026-09-30T12:00:00Z")

  it("offers only the strongest suggestion sure enough", () => {
    expect(
      strongestRecommendation([rec("a", 0.8), rec("b", 0.9), rec("c", 0.86)])
        ?.id
    ).toBe("b")
    expect(strongestRecommendation([rec("a", 0.84)])).toBeUndefined()
  })

  it("starts a week when there is no record", () => {
    expect(starterDecision([rec("a", 0.9)], undefined, now)).toEqual({
      show: expect.objectContaining({ id: "a" }),
      start: { id: "a", at: now },
    })
  })

  it("keeps the same one through its week, and no other", () => {
    const record = { id: "a", at: now - 3 * 24 * 60 * 60 * 1000 }
    expect(
      starterDecision([rec("b", 0.99), rec("a", 0.9)], record, now).show?.id
    ).toBe("a")
    // A new, stronger one waits for next week.
    expect(starterDecision([rec("b", 0.99)], record, now)).toEqual({})
  })

  it("offers nothing more that week once used", () => {
    expect(
      starterDecision(
        [rec("a", 0.9)],
        { id: "a", at: now - 1000, used: true },
        now
      )
    ).toEqual({})
  })

  it("starts a new week after seven days", () => {
    const record = { id: "a", at: now - STARTER_WINDOW_MS, used: true }
    expect(starterDecision([rec("b", 0.9)], record, now)).toEqual({
      show: expect.objectContaining({ id: "b" }),
      start: { id: "b", at: now },
    })
  })

  it("remembers the week per user", () => {
    writeStarterRecord("u1", { id: "a", at: now })
    expect(readStarterRecord("u1")).toEqual({ id: "a", at: now })
    expect(readStarterRecord("u2")).toBeUndefined()
  })

  it("never offers a starter that was closed, this week or any other", () => {
    const record = { id: "a", at: now - 1000 }
    const closed = new Set(["a"])
    // This week's offer was closed: nothing takes its place.
    expect(
      starterDecision([rec("a", 0.9), rec("b", 0.95)], record, now, closed)
    ).toEqual({})
    // Next week the closed one is skipped for the next strongest.
    const old = { id: "a", at: now - STARTER_WINDOW_MS }
    expect(
      starterDecision([rec("a", 0.99), rec("b", 0.9)], old, now, closed)
    ).toEqual({
      show: expect.objectContaining({ id: "b" }),
      start: { id: "b", at: now },
    })
    expect(starterDecision([rec("a", 0.99)], old, now, closed)).toEqual({})
  })

  it("remembers closed starters per user and per suggestion", () => {
    expect(dismissedStarterIds("u1").size).toBe(0)
    dismissStarter("u1", "a")
    dismissStarter("u1", "a")
    dismissStarter("u1", "b")
    expect([...dismissedStarterIds("u1")]).toEqual(["a", "b"])
    expect(dismissedStarterIds("u2").size).toBe(0)
  })
})
