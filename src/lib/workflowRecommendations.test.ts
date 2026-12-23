import { beforeEach, describe, expect, it } from "vitest"
import type { WorkflowRecommendation } from "@/api/workflowRecommendations"
import {
  cadenceLine,
  evidenceLine,
  markRecommendationsSeen,
  seenRecommendationIds,
  unseenRecommendationCount,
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
