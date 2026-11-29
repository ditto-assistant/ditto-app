import { describe, expect, it } from "vitest"
import { InstructionViewSchema } from "@/api/instructionExtensions"
import {
  lastRunText,
  nextCheckText,
  topicStatusText,
} from "./instructionLearning"

const at = "2026-11-28T09:00:00Z"
const local = new Date(at).toLocaleString()

describe("lastRunText", () => {
  it("names the learned sources of a completed run", () => {
    expect(
      lastRunText({
        state: "scheduled",
        lastRun: { at, outcome: "completed" },
        sources: 2,
      })
    ).toBe(`Last check (${local}): learned from 2 memories.`)
  })

  it("gives the concrete reason a run saved nothing", () => {
    const text = (reason: string) =>
      lastRunText({
        state: "scheduled",
        lastRun: { at, outcome: "abstained", reason },
        sources: 0,
      })
    expect(text("no_evidence")).toContain("Ditto found no direct preference")
    expect(text("conflicting")).toContain("disagreed")
    expect(text("personal_data_unavailable")).toContain(
      "encryption that background learning"
    )
    expect(text("shared_scope")).toContain("never a shared space")
    expect(text("user_override")).toContain("Your own instructions")
    // A code this client does not know falls back without guessing.
    expect(text("something_new")).toBe(`Last check (${local}): nothing saved.`)
  })

  it("says a failed run retries and kept earlier results", () => {
    expect(
      lastRunText({
        state: "scheduled",
        lastRun: { at, outcome: "error", reason: "temporary_failure" },
      })
    ).toContain("will try again soon and kept what it had already learned")
  })

  it("handles runs recorded before tracking, and no run yet", () => {
    expect(
      lastRunText({ state: "scheduled", lastRun: { outcome: "abstained" } })
    ).toBe("Last check: nothing saved.")
    expect(lastRunText({ state: "scheduled", lastRun: null })).toBe(
      "No check has run yet."
    )
  })
})

describe("nextCheckText", () => {
  it("shows no next date while paused, ineligible or running", () => {
    expect(nextCheckText({ state: "paused", nextCheckAt: null })).toContain(
      "Paused"
    )
    expect(nextCheckText({ state: "ineligible" })).toContain("Hero and Legend")
    expect(nextCheckText({ state: "running" })).toBe(
      "Checking your memories now."
    )
    expect(nextCheckText({ state: "scheduled", nextCheckAt: at })).toBe(
      `Next check: ${local}.`
    )
  })
})

describe("topicStatusText", () => {
  it("maps stored topic codes and treats unknown ones as pending", () => {
    expect(topicStatusText("unavailable")).toContain(
      "can't open these memories"
    )
    expect(topicStatusText("shared")).toContain("shared spaces")
    expect(topicStatusText(undefined)).toBe("Awaiting next check")
  })
})

describe("InstructionViewSchema", () => {
  it("accepts views from backends without the learning field", () => {
    const parsed = InstructionViewSchema.safeParse({
      scope: { userId: "u" },
      revision: 1,
      eligible: true,
      status: "abstained",
      nextSyncAt: at,
      effective: [],
      effectivePrompt: "",
      settings: {
        enabled: true,
        syncEnabled: true,
        cadence: "daily",
        extensions: [],
      },
    })
    expect(parsed.success).toBe(true)
  })
})
