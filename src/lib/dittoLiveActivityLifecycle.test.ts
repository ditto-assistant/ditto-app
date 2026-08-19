import { describe, expect, it } from "vitest"
import {
  announceDittoJobStart,
  listenForDittoJobStarts,
  shouldPresentDittoJobStart,
} from "./dittoLiveActivityLifecycle"

describe("shouldPresentDittoJobStart", () => {
  it("does not present old active jobs during initial hydration", () => {
    expect(shouldPresentDittoJobStart(undefined, "pending", false)).toBe(false)
    expect(shouldPresentDittoJobStart(undefined, "running", false)).toBe(false)
  })

  it("presents a newly observed job after hydration", () => {
    expect(shouldPresentDittoJobStart(undefined, "pending", true)).toBe(true)
    expect(shouldPresentDittoJobStart(undefined, "running", true)).toBe(true)
  })

  it("presents an explicitly started job even before initial hydration", () => {
    expect(shouldPresentDittoJobStart(undefined, "pending", false, true)).toBe(
      true
    )
    expect(shouldPresentDittoJobStart(undefined, "running", false, true)).toBe(
      true
    )
    expect(
      shouldPresentDittoJobStart(undefined, "awaiting_approval", false, true)
    ).toBe(false)
  })

  it("presents an approved or restarted job when execution begins", () => {
    expect(
      shouldPresentDittoJobStart("awaiting_approval", "pending", true)
    ).toBe(true)
    expect(shouldPresentDittoJobStart("failed", "running", true)).toBe(true)
  })

  it("does not present twice as an executing job advances", () => {
    expect(shouldPresentDittoJobStart("pending", "running", true)).toBe(false)
    expect(shouldPresentDittoJobStart("running", "running", true)).toBe(false)
  })

  it("does not present approval or terminal states", () => {
    expect(
      shouldPresentDittoJobStart(undefined, "awaiting_approval", true)
    ).toBe(false)
    expect(shouldPresentDittoJobStart("running", "completed", true)).toBe(false)
  })
})

describe("Ditto job-start announcements", () => {
  it("delivers successful starts until the listener is removed", () => {
    const jobIDs: string[] = []
    const remove = listenForDittoJobStarts((start) => jobIDs.push(start.jobID))

    announceDittoJobStart("job-1")
    remove()
    announceDittoJobStart("job-2")

    expect(jobIDs).toEqual(["job-1"])
  })
})
