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
    ).toBe(
      `Last check (${local}): finished. Learned preferences in use come from 2 memories.`
    )
  })

  it("never reports learning when nothing learned is in use any more", () => {
    const text = lastRunText({
      state: "scheduled",
      lastRun: { at, outcome: "completed" },
      sources: 0,
    })
    expect(text).toBe(
      `Last check (${local}): finished. No learned preferences are in use right now.`
    )
    expect(text).not.toContain("learned from")
  })

  it("gives the concrete reason a run saved nothing", () => {
    const text = (reason: string) =>
      lastRunText({
        state: "scheduled",
        lastRun: { at, outcome: "abstained", reason },
        sources: 0,
      })
    expect(text("no_evidence")).toContain("Ditto found no direct preference")
    // The run clears earlier inferred excerpts on a conflict, so the copy
    // must not claim the previous value survived.
    expect(text("conflicting")).toContain("left this preference blank")
    expect(text("conflicting")).not.toContain("unchanged")
    expect(text("personal_data_unavailable")).toContain(
      "encryption that background learning"
    )
    expect(text("shared_scope")).toContain("never a shared space")
    expect(text("user_override")).toContain("Your own instructions")
    // Evidence was found; the list had no room. Never "no preference found".
    expect(text("instruction_limit")).toBe(
      `Last check (${local}): nothing saved. Ditto found a preference, but your instruction list is full. Remove an instruction to make room.`
    )
    expect(text("instruction_limit")).not.toContain("no direct preference")
    // A code this client does not know falls back without guessing.
    expect(text("something_new")).toBe(`Last check (${local}): nothing saved.`)
  })

  it("stays neutral when a completed run carries no source count", () => {
    expect(
      lastRunText({ state: "scheduled", lastRun: { at, outcome: "completed" } })
    ).toBe(`Last check (${local}): finished.`)
  })

  it("never says nothing saved for an outcome this client does not know", () => {
    const text = lastRunText({
      state: "scheduled",
      lastRun: { at, outcome: "partially_applied", reason: "no_evidence" },
      sources: 0,
    })
    expect(text).toBe(`Last check (${local}): finished.`)
    expect(text).not.toContain("nothing saved")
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
    expect(nextCheckText({ state: "paused", nextCheckAt: null })).toBe(
      "Paused."
    )
    expect(nextCheckText({ state: "ineligible" })).toContain("Hero and Legend")
    expect(nextCheckText({ state: "running" })).toBe(
      "Checking your memories now."
    )
    const inactive = nextCheckText({ state: "inactive", nextCheckAt: null })
    expect(inactive).toBe(
      "This agent is inactive. Checks only run for active agents."
    )
    expect(inactive).not.toContain("Hero and Legend")
    expect(inactive).not.toContain("Next check")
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

describe("paused copy", () => {
  const paused = (pausedBy: string) =>
    nextCheckText({ state: "paused", nextCheckAt: null, pausedBy })
  it("names the switch that is actually off", () => {
    expect(paused("learning_off")).toContain(
      "Turn on Learn preferences from memories"
    )
    expect(paused("instructions_off")).toContain("Use custom instructions")
    // An agent whose own switches are on, paused by the account: the copy
    // must not ask for the agent's switch, which is already on.
    expect(paused("account_learning_off")).toContain("Paused by Your account")
    expect(paused("account_learning_off")).not.toContain(
      "Turn on Learn preferences from memories"
    )
    expect(paused("account_instructions_off")).toContain(
      "custom instructions are off there"
    )
    expect(paused("future_code")).toBe("Paused.")
  })
})
