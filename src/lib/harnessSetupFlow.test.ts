import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  beginHarnessSetup,
  clearHarnessSetup,
  completeHarnessSetup,
  harnessSetupRequest,
  rememberHarnessForJob,
  selectedHarnessForJob,
} from "./harnessSetupFlow"

describe("harness setup handoff", () => {
  afterEach(clearHarnessSetup)

  it.each([
    ["claude-code", "claude"],
    ["codex", "openai"],
    ["cursor", "cursor"],
  ] as const)(
    "keeps %s on the same job until its %s key is ready",
    (harness, provider) => {
      beginHarnessSetup({
        userId: "u1",
        kgID: "graph-1",
        jobId: `job-${harness}`,
        harness,
        provider,
      })
      flush()
      expect(
        selectedHarnessForJob("u1", "graph-1", `job-${harness}`, "ditto-code")
      ).toBe(harness)
      expect(completeHarnessSetup("u2", "graph-1", provider)).toBe(false)
      expect(completeHarnessSetup("u1", "graph-2", provider)).toBe(false)
      expect(completeHarnessSetup("u1", "graph-1", "other")).toBe(false)
      expect(harnessSetupRequest()?.jobId).toBe(`job-${harness}`)
      expect(completeHarnessSetup("u1", "graph-1", provider)).toBe(true)
      flush()
      expect(harnessSetupRequest()).toBeNull()
    }
  )

  it("does not apply another job's selection", () => {
    rememberHarnessForJob("u1", "graph-1", "job-a", "codex")
    expect(selectedHarnessForJob("u1", "graph-1", "job-b", "ditto-code")).toBe(
      "ditto-code"
    )
  })
})
