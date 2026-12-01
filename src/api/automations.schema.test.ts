import { describe, expect, it } from "vitest"
import { AutomationSchema, ProposedActionSchema } from "./automations"

const action = {
  id: "action-1",
  runId: "run-1",
  automationId: "automation-1",
  userId: "automation-user",
  toolName: "googledrive__download_file",
  createdAt: "2026-09-27T14:03:57Z",
}

describe("ProposedActionSchema", () => {
  // The backend stores 'failed' for an auto-applied call that errored (and,
  // with backend#2954, for an approved call the app refused) and 'applying'
  // while an Apply is in flight. Without them the whole run detail was rejected.
  it("accepts every status automation_proposed_actions can hold", () => {
    for (const status of [
      "pending",
      "applying",
      "applied",
      "rejected",
      "expired",
      "failed",
    ]) {
      expect(
        ProposedActionSchema.safeParse({ ...action, status }).success
      ).toBe(true)
    }
  })
})

describe("AutomationSchema bounded run budget", () => {
  const baseAutomation = {
    id: "auto-1",
    userId: "user-1",
    name: "Morning brief",
    enabled: false,
    status: "completed_by_limit",
    triggerType: "cron",
    cronExpr: "0 8 * * 1-5",
    timezone: "UTC",
    executionMode: "agentic",
    allowedTools: [],
    autoApproveTools: [],
    maxRuns: 5,
    runCount: 5,
    runsCompleted: 5,
    runsReserved: 5,
    runsRemaining: 0,
    runBudget: {
      maxRuns: 5,
      runsCompleted: 5,
      runsRemaining: 0,
    },
    completionReason: "max_runs_reached",
    completedAt: "2026-12-05T08:00:05Z",
    finalRunId: "run-5",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-05T08:00:05Z",
  }

  it("parses completed_by_limit and run budget fields", () => {
    const parsed = AutomationSchema.parse(baseAutomation)
    expect(parsed.status).toBe("completed_by_limit")
    expect(parsed.runsRemaining).toBe(0)
    expect(parsed.completionReason).toBe("max_runs_reached")
    expect(parsed.finalRunId).toBe("run-5")
    expect(parsed.runBudget?.maxRuns).toBe(5)
  })
})
