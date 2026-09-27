import { describe, expect, it } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"
import { startupStepIndex } from "./JobStartupProgress"

function event(
  id: number,
  eventType: string,
  label: string,
  content: string
): AgentJobEvent {
  return {
    id,
    jobId: "job-1",
    eventType,
    payload: { label, content },
    createdAt: `2026-09-23T23:13:${String(id).padStart(2, "0")}Z`,
  }
}

describe("startupStepIndex", () => {
  it("does not invent container or workspace progress while Cloud Run is pending", () => {
    expect(startupStepIndex("PENDING", null, [])).toBe(1)
  })

  it("advances only on provider and runner signals", () => {
    expect(startupStepIndex("RUNNING", null, [])).toBe(2)
    expect(
      startupStepIndex("PENDING", null, [
        {
          ...event(4, "startup_phase", "", ""),
          payload: { phase: "preparing_workspace" },
        },
      ])
    ).toBe(3)
    expect(startupStepIndex("PENDING", "2026-09-24T22:44:48Z", [])).toBe(5)
  })
})
