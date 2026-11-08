import { beforeEach, describe, expect, it } from "vitest"
import {
  DEFAULT_TRAJECTORY_CONTROL,
  queuedTrajectoryControl,
  readTrajectoryControl,
  writeTrajectoryControl,
} from "./trajectoryControl"

beforeEach(() => localStorage.clear())

describe("trajectory opt-in boundaries", () => {
  it("refuses a queued opt-in in another workspace and preserves explicit opt-out", () => {
    expect(
      queuedTrajectoryControl(DEFAULT_TRAJECTORY_CONTROL, "source", "source")
    ).toEqual(DEFAULT_TRAJECTORY_CONTROL)
    expect(() =>
      queuedTrajectoryControl(DEFAULT_TRAJECTORY_CONTROL, "source", "other")
    ).toThrow(/no longer match/)
    expect(() =>
      queuedTrajectoryControl(DEFAULT_TRAJECTORY_CONTROL, undefined, "")
    ).toThrow(/no longer match/)
    expect(() =>
      queuedTrajectoryControl({ version: 9 }, "source", "source")
    ).toThrow(/no longer match/)
    expect(queuedTrajectoryControl(null, "source", "other")).toBeNull()
  })
  it("defaults off and isolates the account and workspace", () => {
    expect(readTrajectoryControl("one")).toBeUndefined()
    writeTrajectoryControl("one", "workspace-a", DEFAULT_TRAJECTORY_CONTROL)
    expect(readTrajectoryControl("one", "workspace-a")).toEqual(
      DEFAULT_TRAJECTORY_CONTROL
    )
    expect(readTrajectoryControl("two", "workspace-a")).toBeUndefined()
    expect(readTrajectoryControl("one", "workspace-b")).toBeUndefined()
    expect(readTrajectoryControl("one")).toBeUndefined()
  })

  it("turns off without changing another workspace", () => {
    writeTrajectoryControl("one", "", DEFAULT_TRAJECTORY_CONTROL)
    writeTrajectoryControl("one", "other", DEFAULT_TRAJECTORY_CONTROL)
    writeTrajectoryControl("one", "", undefined)
    expect(readTrajectoryControl("one")).toBeUndefined()
    expect(readTrajectoryControl("one", "other")).toBeDefined()
  })

  it("rejects corrupted, inflated or future controls", () => {
    for (const patch of [
      { version: 9 },
      { maxMainCheckpoints: 2 },
      { maxCostNanoUsd: "1000000000000" },
      { mode: "unknown" },
    ]) {
      localStorage.setItem(
        "ditto:trajectory:v1:one:main",
        JSON.stringify({ ...DEFAULT_TRAJECTORY_CONTROL, ...patch })
      )
      expect(readTrajectoryControl("one")).toBeUndefined()
    }
    localStorage.setItem("ditto:trajectory:v1:one:main", "invalid json")
    expect(readTrajectoryControl("one")).toBeUndefined()
  })
})
