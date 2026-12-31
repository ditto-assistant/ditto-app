import { describe, expect, it } from "vitest"
import { jobErrorLabel } from "./jobErrorLabel"

describe("jobErrorLabel", () => {
  it("names a job the system killed", () => {
    expect(jobErrorLabel("AGENT_KILLED")).toBe("Runner stopped")
  })

  it.each(["HARNESS_EXIT_1", "HARNESS_EXIT_137"])("covers %s", (code) => {
    expect(jobErrorLabel(code)).toBe("Agent exited with an error")
  })

  it("never shows a code it does not know", () => {
    expect(jobErrorLabel("RESOURCE_LIMIT_REACHED")).toBe("Execution failed")
    expect(jobErrorLabel("SOMETHING_NEW")).toBe("Execution failed")
  })
})
