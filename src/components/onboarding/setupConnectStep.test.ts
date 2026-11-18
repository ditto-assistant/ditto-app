import { describe, expect, it } from "vitest"
import {
  connectStepAnswer,
  connectStepOpen,
  connectStepRecord,
} from "./setupConnectStep"

describe("the setup chat's connect step (DITTO-2778)", () => {
  it("records each decision from what was connected", () => {
    expect(connectStepRecord([])).toEqual({
      apps: "skipped",
      inbox: "skipped",
      messaging: "skipped",
    })
    expect(connectStepRecord(["gmail"])).toEqual({
      apps: "completed",
      inbox: "completed",
      messaging: "skipped",
    })
    expect(connectStepRecord(["telegram"])).toEqual({
      apps: "completed",
      inbox: "skipped",
      messaging: "completed",
    })
    // A calendar is neither an inbox nor messaging.
    expect(connectStepRecord(["googlecalendar"])).toEqual({
      apps: "completed",
      inbox: "skipped",
      messaging: "skipped",
    })
  })

  it("reads the answer back from the record", () => {
    expect(connectStepAnswer({ terms: "completed" })).toBeNull()
    expect(connectStepAnswer({ apps: "completed" })).toBe("connected")
    expect(connectStepAnswer({ apps: "skipped" })).toBe("skipped")
    // Inbox and messaging alone (the stage's steps) do not answer it.
    expect(
      connectStepAnswer({ inbox: "completed", messaging: "skipped" })
    ).toBeNull()
  })

  it("is open while there are apps to offer and no answer", () => {
    expect(connectStepOpen(undefined, {})).toBe(true)
    expect(connectStepOpen([{}], {})).toBe(true)
    expect(connectStepOpen([], {})).toBe(false)
    expect(connectStepOpen([{}], { apps: "skipped" })).toBe(false)
  })
})
